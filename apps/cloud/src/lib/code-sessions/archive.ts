// Cold storage for old transcripts (migration 141).
//
// A session inactive for archiveTurnsAfterDays() can have its code_session_turns moved into one gzip JSONL object in
// the private Storage bucket `session-archives`. Everything else about the session stays in Postgres: the session row
// (title, summary, files_touched, usage), its memories (with their quotes) and its code-graph inputs, which are copied
// into code_session_archives.graph_turns so a nightly rebuild keeps the session's edges.
//
// Order per session, each step able to stop the rest:
//   1. read every turn; 2. encode, upload, download again and check sha256 + turn count;
//   3. re-check the session's memories against the turns one last time and store the verdict (verify.ts serves that
//      stored verdict once the turns are gone, instead of re-checking against nothing);
//   4. archive_code_session_turns(): record the archive and delete the turns in one transaction, only if the turn
//      count still matches what was uploaded.
// Nothing runs unless MEMBRAL_ARCHIVE_TURNS=1, and never in local mode (no Storage there).
//
// Readers: loadArchivedTurns() serves an archived session's turns to the session page, get_code_session and
// session_summary. A re-import of an archived session brings it back to Postgres (migration 141's
// import_code_session_turns), and /known reports an archived session as known so a parser bump doesn't re-send it.
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Db } from "@/lib/db/types";
import { archiveTurnsAfterDays, archiveTurnsEnabled } from "@/lib/env";
import { isLocalMode } from "@/lib/local/mode";
import { log } from "@/lib/log";
import { verifyRecords } from "@/lib/memory/verify";
import { selectAllRows } from "@/lib/util/pagination";

export const ARCHIVE_BUCKET = "session-archives";
export const ARCHIVE_FORMAT_VERSION = 1;
/** Sessions archived per cron run at most; the backlog drains over a few nights instead of one long burst of IO. */
export const ARCHIVE_SESSIONS_PER_RUN = 300;

/** One stored turn, exactly the code_session_turns columns a reader can ask for. */
export interface ArchivedTurn {
  idx: number;
  role: string | null;
  kind: string | null;
  text: string | null;
  tool_name: string | null;
  file_path: string | null;
  ts: string | null;
  props: Record<string, unknown> | null;
}

/** code-graph.ts's ToolUseTurnRow fields, minus session_id (the archive row carries it). */
export interface ArchivedGraphTurn {
  tool_name: string | null;
  file_path: string | null;
  props: Record<string, unknown>;
}

interface ArchiveHeader {
  membral_archive: number;
  session_id: string;
  turn_count: number;
}

export function archiveStoragePath(userId: string, sessionId: string): string {
  return `${userId}/${sessionId}.jsonl.gz`;
}

/** Header line, then one JSON turn per line, gzip'd. */
export function encodeArchive(
  sessionId: string,
  turns: readonly ArchivedTurn[],
): { body: Buffer; sha256: string; bytes: number } {
  const header: ArchiveHeader = {
    membral_archive: ARCHIVE_FORMAT_VERSION,
    session_id: sessionId,
    turn_count: turns.length,
  };
  const lines = [JSON.stringify(header)];
  for (const t of turns) {
    lines.push(
      JSON.stringify({
        idx: t.idx,
        role: t.role,
        kind: t.kind,
        text: t.text,
        tool_name: t.tool_name,
        file_path: t.file_path,
        ts: t.ts,
        props: t.props ?? {},
      }),
    );
  }
  const body = gzipSync(Buffer.from(`${lines.join("\n")}\n`, "utf8"), { level: 9 });
  return { body, sha256: sha256Hex(body), bytes: body.length };
}

/** Inverse of encodeArchive; throws on a wrong format, session or turn count rather than serve a partial transcript. */
export function decodeArchive(body: Buffer, sessionId: string): ArchivedTurn[] {
  const lines = gunzipSync(body)
    .toString("utf8")
    .split("\n")
    .filter((l) => l.length > 0);
  if (lines.length === 0) throw new Error("archive: empty object");
  const header = JSON.parse(lines[0]) as Partial<ArchiveHeader>;
  if (header.membral_archive !== ARCHIVE_FORMAT_VERSION) {
    throw new Error(`archive: unsupported format ${String(header.membral_archive)}`);
  }
  if (header.session_id !== sessionId) throw new Error("archive: object belongs to another session");
  const turns = lines.slice(1).map((l) => JSON.parse(l) as ArchivedTurn);
  if (turns.length !== header.turn_count) {
    throw new Error(`archive: header says ${String(header.turn_count)} turns, object holds ${turns.length}`);
  }
  return turns.sort((a, b) => a.idx - b.idx);
}

export function sha256Hex(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

/** The tool_use rows the code graph folds, reduced to the props it reads (code-graph.ts, "fold tool_use turns"). */
export function graphTurnsFrom(turns: readonly ArchivedTurn[]): ArchivedGraphTurn[] {
  const out: ArchivedGraphTurn[] = [];
  for (const t of turns) {
    if (t.kind !== "tool_use") continue;
    const p = t.props ?? {};
    const props: Record<string, unknown> = {};
    if (typeof p.mcpServer === "string") props.mcpServer = p.mcpServer;
    if (typeof p.mcpTool === "string") props.mcpTool = p.mcpTool;
    if (typeof p.editHunks === "number") props.editHunks = p.editHunks;
    if (typeof p.resultType === "string") props.resultType = p.resultType;
    out.push({ tool_name: t.tool_name, file_path: t.file_path, props });
  }
  return out;
}

interface ArchiveRow {
  session_id: string;
  storage_path: string;
  sha256: string;
  turn_count: number;
}

/**
 * An archived session's turns from Storage, oldest first, or null when the session is not archived (its turns, if
 * any, are in code_session_turns). Throws when the object is missing or fails its checksum.
 */
export async function loadArchivedTurns(
  supabase: Db,
  userId: string,
  sessionId: string,
): Promise<ArchivedTurn[] | null> {
  const { data, error } = await supabase
    .from("code_session_archives")
    .select("session_id, storage_path, sha256, turn_count")
    .eq("user_id", userId)
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`loadArchivedTurns: ${error.message}`);
  const row = data as ArchiveRow | null;
  if (!row) return null;
  const body = await downloadObject(supabase, row.storage_path);
  if (sha256Hex(body) !== row.sha256) throw new Error(`loadArchivedTurns: checksum mismatch for session ${sessionId}`);
  return decodeArchive(body, sessionId);
}

async function downloadObject(supabase: Db, path: string): Promise<Buffer> {
  const { data, error } = await supabase.storage.from(ARCHIVE_BUCKET).download(path);
  if (error || !data) throw new Error(`archive download failed for ${path}: ${error?.message ?? "no data"}`);
  return Buffer.from(await data.arrayBuffer());
}

async function readAllTurns(supabase: Db, userId: string, sessionId: string): Promise<ArchivedTurn[]> {
  return selectAllRows<ArchivedTurn>((from, to) =>
    supabase
      .from("code_session_turns")
      .select("idx, role, kind, text, tool_name, file_path, ts, props")
      .eq("user_id", userId)
      .eq("session_id", sessionId)
      .order("idx", { ascending: true })
      .range(from, to),
  );
}

interface MemoryVerdictRow {
  id: string;
  code_session_id: string;
  turn_idx: number;
  turn_role: string | null;
  kind: string;
  text: string;
  quote: string | null;
  ref: string | null;
  verified: boolean;
  extraction_pass: string | null;
}

/** Step 3: store each memory's verdict against the turns while they still exist. Returns how many rows changed. */
async function storeMemoryVerdicts(supabase: Db, userId: string, sessionId: string): Promise<number> {
  const rows = await selectAllRows<MemoryVerdictRow>((from, to) =>
    supabase
      .from("session_memories")
      .select("id, code_session_id, turn_idx, turn_role, kind, text, quote, ref, verified, extraction_pass")
      .eq("user_id", userId)
      .eq("code_session_id", sessionId)
      .order("id")
      .range(from, to),
  );
  if (rows.length === 0) return 0;
  const outcomes = await verifyRecords(
    supabase,
    rows.map((r) => ({
      id: r.id,
      code_session_id: r.code_session_id,
      turn_idx: r.turn_idx,
      kind: r.kind as never,
      text: r.text,
      quote: r.quote,
      ref: r.ref,
      extraction_pass: r.extraction_pass,
    })),
  );
  let changed = 0;
  for (const r of rows) {
    const o = outcomes.get(r.id);
    if (!o) continue;
    const update: Record<string, unknown> = {};
    if (o.verified !== r.verified) update.verified = o.verified;
    if (o.verified && o.turn_idx !== r.turn_idx) update.turn_idx = o.turn_idx;
    if (o.verified && o.turn_role && o.turn_role !== r.turn_role) update.turn_role = o.turn_role;
    if (o.verified && o.quote !== undefined && o.quote !== r.quote) update.quote = o.quote;
    if (Object.keys(update).length === 0) continue;
    const { error } = await supabase.from("session_memories").update(update).eq("id", r.id).eq("user_id", userId);
    if (error) throw new Error(`storeMemoryVerdicts: ${error.message}`);
    changed++;
  }
  return changed;
}

export interface ArchiveSessionResult {
  sessionId: string;
  turns: number;
  bytes: number;
  memoriesUpdated: number;
}

/** Steps 1-4 for one session. Throws (leaving the turns in place) on any failure before the final transaction. */
export async function archiveSession(supabase: Db, userId: string, sessionId: string): Promise<ArchiveSessionResult> {
  const turns = await readAllTurns(supabase, userId, sessionId);
  const path = archiveStoragePath(userId, sessionId);
  const { body, sha256, bytes } = encodeArchive(sessionId, turns);

  const up = await supabase.storage
    .from(ARCHIVE_BUCKET)
    .upload(path, body, { contentType: "application/gzip", upsert: true });
  if (up.error) throw new Error(`archive upload failed for ${path}: ${up.error.message}`);

  const back = await downloadObject(supabase, path);
  if (sha256Hex(back) !== sha256) throw new Error(`archive read-back checksum mismatch for ${path}`);
  if (decodeArchive(back, sessionId).length !== turns.length)
    throw new Error(`archive read-back turn count mismatch for ${path}`);

  const memoriesUpdated = await storeMemoryVerdicts(supabase, userId, sessionId);

  const { error } = await supabase.rpc("archive_code_session_turns", {
    p_user_id: userId,
    p_session_id: sessionId,
    p_storage_path: path,
    p_turn_count: turns.length,
    p_bytes: bytes,
    p_sha256: sha256,
    p_graph_turns: graphTurnsFrom(turns),
  });
  if (error) throw new Error(`archive_code_session_turns failed: ${error.message}`);
  return { sessionId, turns: turns.length, bytes, memoriesUpdated };
}

interface CandidateRow {
  id: string;
  user_id: string;
  started_at: string | null;
  ended_at: string | null;
  open_upload: unknown;
}

/**
 * Sessions to archive, oldest activity first: last activity (ended_at, else started_at) before `cutoffIso`, not
 * archived, fully imported (content_hash is not the pending sentinel), not stamped open, holding turns, and already
 * summarized unless a sub-agent (summarize.ts writes a fallback summary from the turns, so it must run first; it never
 * summarizes sub-agents).
 */
export async function archiveCandidates(supabase: Db, cutoffIso: string, limit: number): Promise<CandidateRow[]> {
  const { data, error } = await supabase
    .from("code_sessions")
    .select("id, user_id, started_at, ended_at, open_upload:props->open_upload")
    .is("archived_at", null)
    .neq("content_hash", "")
    .gt("turn_count", 0)
    .lt("started_at", cutoffIso)
    .or("summary.not.is.null,parent_source_session_id.not.is.null")
    .order("ended_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) throw new Error(`archiveCandidates: ${error.message}`);
  const cutoff = Date.parse(cutoffIso);
  return ((data ?? []) as CandidateRow[]).filter((r) => {
    if (r.open_upload === true) return false;
    const last = Date.parse(r.ended_at ?? r.started_at ?? "");
    return Number.isFinite(last) && last < cutoff;
  });
}

export interface ArchiveNightlySummary {
  enabled: boolean;
  archived: number;
  failed: number;
  turns: number;
  bytes: number;
  memoriesUpdated: number;
  skippedTimeBudget: number;
}

/** The cron step. A no-op (enabled:false) unless MEMBRAL_ARCHIVE_TURNS=1 on a hosted deploy. */
export async function archiveOldSessionsNightly(
  supabase: Db,
  opts: { deadlineMs: number; now?: number; limit?: number },
): Promise<ArchiveNightlySummary> {
  const summary: ArchiveNightlySummary = {
    enabled: false,
    archived: 0,
    failed: 0,
    turns: 0,
    bytes: 0,
    memoriesUpdated: 0,
    skippedTimeBudget: 0,
  };
  if (!archiveTurnsEnabled() || isLocalMode()) return summary;
  summary.enabled = true;

  const now = opts.now ?? Date.now();
  const cutoffIso = new Date(now - archiveTurnsAfterDays() * 86_400_000).toISOString();
  const candidates = await archiveCandidates(supabase, cutoffIso, opts.limit ?? ARCHIVE_SESSIONS_PER_RUN);
  for (let i = 0; i < candidates.length; i++) {
    if (Date.now() > opts.deadlineMs) {
      summary.skippedTimeBudget = candidates.length - i;
      break;
    }
    const c = candidates[i];
    try {
      const r = await archiveSession(supabase, c.user_id, c.id);
      summary.archived++;
      summary.turns += r.turns;
      summary.bytes += r.bytes;
      summary.memoriesUpdated += r.memoriesUpdated;
    } catch (err) {
      summary.failed++;
      log.warn("archive: session left in Postgres", {
        session_id: c.id,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return summary;
}
