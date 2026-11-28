// The read side of session archives (archive.ts writes them): format, checksum and loadArchivedTurns().
//
// Kept free of node: imports on purpose. queries.ts is reachable from client components through
// session-titles.ts, so anything it imports lands in a webpack client graph, where node:zlib / node:crypto fail the
// build. Gunzip and sha256 here use the Web APIs (DecompressionStream, crypto.subtle), which Node 18+ ships as globals.
import type { Db } from "@/lib/db/types";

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

export interface ArchiveHeader {
  membral_archive: number;
  session_id: string;
  turn_count: number;
}

export function archiveStoragePath(userId: string, sessionId: string): string {
  return `${userId}/${sessionId}.jsonl.gz`;
}

/** Inverse of encodeArchive; throws on a wrong format, session or turn count rather than serve a partial transcript. */
export async function decodeArchive(body: Uint8Array, sessionId: string): Promise<ArchivedTurn[]> {
  const lines = (await gunzipText(body)).split("\n").filter((l) => l.length > 0);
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

async function gunzipText(body: Uint8Array): Promise<string> {
  const stream = new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

/** Hex sha256 of the stored object; matches archive.ts's node:crypto digest byte for byte. */
export async function sha256Hex(body: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", body as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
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
  const body = await downloadArchiveObject(supabase, row.storage_path);
  if ((await sha256Hex(body)) !== row.sha256)
    throw new Error(`loadArchivedTurns: checksum mismatch for session ${sessionId}`);
  return decodeArchive(body, sessionId);
}

export async function downloadArchiveObject(supabase: Db, path: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(ARCHIVE_BUCKET).download(path);
  if (error || !data) throw new Error(`archive download failed for ${path}: ${error?.message ?? "no data"}`);
  return new Uint8Array(await data.arrayBuffer());
}
