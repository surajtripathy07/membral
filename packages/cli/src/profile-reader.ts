// Local reader for `membral profile`: turns the coding-agent logs on this
// machine into SessionSummary counters (@membral/core's profile/stats.ts).
//
// Counts only. Claude Code transcripts are streamed through core's
// ClaudeCodeTranscriptCounter, which counts what `membral sessions`' parser
// would; opencode sessions are parsed with that parser. Either way each is
// reduced at once to numbers (prompts, turns, tool calls, token buckets,
// file-extension counts, a model tier) and dropped. Message text, file paths,
// project and repo names, branches and titles never leave this module, and
// nothing here writes a file or opens a socket.
//
// Deliberately imports nothing that signs in or uploads (credentials,
// code-session-upload, the api client): the profile command must run with no
// account and no network. A test walks this module's import graph to keep it so.
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import {
  ClaudeCodeTranscriptCounter,
  type CostEstimate,
  claudeCodeParser,
  isMembralHeadlessRunDir,
  isTopTierModel,
  type ModelTier,
  NO_COST,
  opencodeParser,
  parseSubAgentFile,
  type RawCodeSession,
  type RawUsage,
  type SessionRef,
  type SessionSummary,
  subAgentSessionId,
  type TranscriptCounts,
  usageCost,
} from "@membral/core";
import { forEachLine } from "./line-reader.js";
import { discoverOpencodeSessions, OPENCODE_NODE_NEEDED } from "./opencode-export.js";
import { listSubAgentFiles, type SubAgentFileRef } from "./subagents.js";

export const DEFAULT_CLAUDE_ROOT = (): string => join(homedir(), ".claude", "projects");
export const DEFAULT_OPENCODE_ROOT = (): string => join(homedir(), ".local", "share", "opencode");

export interface ReadSummariesOptions {
  /** Claude Code projects dir; default ~/.claude/projects. */
  claudeRoot?: string;
  /** opencode data dir; null skips opencode. Default ~/.local/share/opencode. */
  opencodeRoot?: string | null;
  /** Reports a skipped file or store, by count or reason, never by content. */
  warn?: (message: string) => void;
  /**
   * Leaves out Claude Code transcripts last written before this instant (epoch ms) without reading
   * them: a file's events are all written by its modification time, so every session in it started
   * earlier still. The caller passes a bound safely before its window opens.
   */
  writtenSinceMs?: number;
  /** Hears how the read is going, for a progress line. Counts only, never names or paths. */
  progress?: ReadProgress;
  /** How many Claude Code transcripts are read at once. */
  concurrency?: number;
}

export interface ReadProgress {
  /** The Claude Code transcripts about to be read, sub-agent files included in `bytes`, and how many were left out by date. */
  claudeFound?(info: { sessions: number; bytes: number; leftOutByDate: number }): void;
  /** Running totals while Claude Code transcripts are read. */
  claudeRead?(info: { sessions: number; bytes: number }): void;
  /** opencode sessions read so far; opencode gives no total up front. */
  opencodeRead?(info: { sessions: number }): void;
  /** A harness finished: the sessions and sub-agents it added. */
  done?(info: { harness: "claude-code" | "opencode"; topLevel: number; subAgents: number }): void;
}

const DEFAULT_CONCURRENCY = 4;

export interface ReadSummariesResult {
  sessions: SessionSummary[];
  /** Transcripts that could not be read or parsed. */
  skipped: number;
  /** Harnesses with at least one session read. */
  sources: string[];
}

/** A model id → its tier. Only the tier is kept, never the full id. */
export function modelTierOf(model: string | undefined): ModelTier {
  const m = (model ?? "").toLowerCase();
  if (m.includes("fable")) return "fable";
  if (m.includes("opus")) return "opus";
  if (m.includes("sonnet")) return "sonnet";
  if (m.includes("haiku")) return "haiku";
  return "other";
}

/** "src/app/models/user.rb" → "rb"; no extension → undefined. */
export function extensionOf(path: string): string | undefined {
  const ext = extname(path).slice(1).toLowerCase();
  return ext && /^[a-z0-9+]{1,10}$/.test(ext) ? ext : undefined;
}

/** The numbers a SessionSummary is made from, whichever way they were counted. */
interface SessionCounts {
  id: string;
  source: string;
  startedAt: string;
  endedAt: string;
  model?: string;
  userPrompts: number;
  assistantTurns: number;
  toolCalls: number;
  filesTouched: readonly string[];
  usage?: RawUsage;
  apiCost: CostEstimate;
}

type SummaryLink = { isSubAgent: boolean; parentId?: string; subAgentCount: number };

function summaryFromCounts(c: SessionCounts, link: SummaryLink): SessionSummary {
  const extensions: Record<string, number> = {};
  for (const path of c.filesTouched) {
    const ext = extensionOf(path);
    if (ext) extensions[ext] = (extensions[ext] ?? 0) + 1;
  }
  const u = c.usage;
  return {
    id: c.id,
    source: c.source,
    startedAt: c.startedAt,
    endedAt: c.endedAt || undefined,
    modelTier: modelTierOf(c.model),
    topTier: isTopTierModel(c.model),
    isSubAgent: link.isSubAgent,
    parentId: link.parentId,
    userPrompts: c.userPrompts,
    assistantTurns: c.assistantTurns,
    toolCalls: c.toolCalls,
    extensions,
    tokens: {
      input: u?.inputTokens ?? 0,
      output: u?.outputTokens ?? 0,
      cacheRead: u?.cacheReadInputTokens ?? 0,
      cacheCreation: u?.cacheCreationInputTokens ?? 0,
    },
    apiCost: c.apiCost,
    subAgentCount: link.subAgentCount,
  };
}

/** Reduces one parsed session to counters. The RawCodeSession can be dropped right after. */
export function summarizeSession(session: RawCodeSession, link: SummaryLink): SessionSummary {
  let userPrompts = 0;
  let assistantTurns = 0;
  for (const turn of session.turns) {
    if (turn.role === "assistant") assistantTurns++;
    else if (turn.kind === "prose" && turn.nonOwner === undefined) userPrompts++;
  }
  return summaryFromCounts(
    {
      id: session.sourceSessionId,
      source: session.source,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      model: session.model,
      userPrompts,
      assistantTurns,
      toolCalls: Object.values(session.toolCounts).reduce((a, b) => a + b, 0),
      filesTouched: session.filesTouched,
      usage: session.usage,
      // Only session totals here (opencode), so the whole session is priced on its model.
      apiCost: session.usage ? usageCost(session.model, session.usage, { summed: true }) : NO_COST,
    },
    link,
  );
}

/**
 * Summarizes one Claude Code transcript counted by ClaudeCodeTranscriptCounter: the same summary parse +
 * summarizeSession give, except that `apiCost` prices each request on its own model rather than the session's last.
 */
export function summarizeClaudeCodeCounts(
  id: string,
  c: TranscriptCounts,
  link: SummaryLink,
  apiCost: CostEstimate,
): SessionSummary {
  return summaryFromCounts({ ...c, id, source: "claude-code", apiCost }, link);
}

/** A session worth counting: it has a start time and is not one of Membral's own headless runs. */
function countable(session: RawCodeSession): boolean {
  return Boolean(session.startedAt) && session.turns.length > 0 && !isMembralHeadlessRunDir(session.repo.path);
}

interface TranscriptPlan {
  ref: SessionRef;
  subAgents: SubAgentFileRef[];
  /** Sub-agent transcripts with no metadata file, reported only if the parent is counted. */
  unpaired: number;
  /** The parent transcript and its sub-agent transcripts, as sized before reading. */
  bytes: number;
}

type TranscriptResult =
  | { kind: "skipped" }
  | { kind: "not-countable" }
  | { kind: "counted"; top: SessionSummary; children: SessionSummary[]; childrenFailed: boolean; unpaired: number };

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep the items' order. */
async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let stopped = false;
  const worker = async () => {
    try {
      // Each worker claims the next unclaimed index; `next++` runs between awaits, so no two workers share one.
      for (let i = next++; i < items.length && !stopped; i = next++) results[i] = await fn(items[i]);
    } catch (err) {
      // Promise.all rejects on the first failure; the other workers stop instead of reading on behind it.
      stopped = true;
      throw err;
    }
  };
  const workers = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, worker));
  return results;
}

/** Stats every transcript, drops those last written before `writtenSinceMs`, and lists the rest's sub-agents. */
async function planClaudeCode(
  refs: readonly SessionRef[],
  writtenSinceMs: number | undefined,
  concurrency: number,
): Promise<{ plans: TranscriptPlan[]; leftOutByDate: number }> {
  let leftOutByDate = 0;
  const planned = await mapPool(refs, concurrency * 4, async (ref): Promise<TranscriptPlan | undefined> => {
    let size = 0;
    try {
      const st = await stat(ref.path);
      // A zero mtime is a reset one (a restore or sync tool), not a write time, so it says nothing about the content.
      if (writtenSinceMs !== undefined && st.mtimeMs > 0 && st.mtimeMs < writtenSinceMs) {
        leftOutByDate++;
        return undefined;
      }
      size = st.size;
    } catch {
      // Unreadable: reading it fails the same way and counts it as skipped.
    }
    let unpaired = 0;
    const subAgents = ref.subAgentsDir
      ? await listSubAgentFiles(ref.subAgentsDir, (n) => {
          unpaired += n;
        })
      : [];
    for (const sub of subAgents) size += await sizeOf(sub.transcriptPath);
    return { ref, subAgents, unpaired, bytes: size };
  });
  return { plans: planned.filter((p): p is TranscriptPlan => p !== undefined), leftOutByDate };
}

/**
 * Counts one session the way `parse` + `parseSubAgentSessions` + summarizeSession would, file by file:
 * - the parent fails to read or parse: skipped
 * - a sub-agent transcript has a `null` line: parse() would throw for the parent too, so skipped
 * - any other sub-agent failure: the parent is kept with no sub-agents, as when parseSubAgentSessions throws
 * A parent that is not countable is dropped without reading its sub-agents.
 */
async function countPlannedSession(plan: TranscriptPlan, onBytes: (n: number) => void): Promise<TranscriptResult> {
  const id = plan.ref.sourceSessionId;
  const parentCounter = new ClaudeCodeTranscriptCounter({ keepSidechain: false });
  try {
    await forEachLine(plan.ref.path, (line) => parentCounter.line(line), onBytes);
  } catch {
    return { kind: "skipped" };
  }
  const parent = parentCounter.finish();
  if (!parent.startedAt || parent.turns === 0 || isMembralHeadlessRunDir(parent.cwd)) return { kind: "not-countable" };

  const children: SessionSummary[] = [];
  let childrenFailed = false;
  for (const sub of plan.subAgents) {
    const meta = parseSubAgentFile({ agentId: sub.agentId, meta: sub.meta });
    const counter = new ClaudeCodeTranscriptCounter({ keepSidechain: true });
    let failed = false;
    let sawNull = false;
    try {
      await forEachLine(
        sub.transcriptPath,
        (line) => {
          if (!failed) {
            try {
              counter.line(line);
            } catch {
              failed = true;
              sawNull = counter.sawNullEvent;
            }
          } else if (line.trim() === "null") {
            // parse() reads every line of a sub-agent transcript for its model and usage, so a null line after the
            // first failure still throws for the parent.
            sawNull = true;
          }
        },
        onBytes,
      );
    } catch {
      // No transcript on disk, or one that can't be read: readSubAgentFiles would hand the spawn over with no
      // transcript, and it is passed over. (Parse errors never get here: the line callback catches them.)
      continue;
    }
    if (sawNull) return { kind: "skipped" };
    if (failed) {
      childrenFailed = true;
      continue;
    }
    const child = counter.finish();
    if (!child.startedAt || meta.isFork) continue;
    children.push(
      summarizeClaudeCodeCounts(
        subAgentSessionId(id, meta.agentId ?? sub.agentId),
        child,
        { isSubAgent: true, parentId: id, subAgentCount: 0 },
        counter.cost(),
      ),
    );
  }
  const kept = childrenFailed ? [] : children;
  const top = summarizeClaudeCodeCounts(
    id,
    parent,
    { isSubAgent: false, subAgentCount: kept.length },
    parentCounter.cost(),
  );
  return { kind: "counted", top, children: kept, childrenFailed, unpaired: plan.unpaired };
}

/**
 * A parent's subAgentCount counts only the sub-agent rows pushed after it, so it never counts one the stats can't see.
 * Fork sidecars (`isFork`) inherit the parent's context and are not sub-agents, as in core and the cloud's stats.
 *
 * Each transcript is streamed through ClaudeCodeTranscriptCounter rather than read whole and parsed into turns, so a
 * large history is read once, in chunks. The summaries match the whole-file parse with three intended differences:
 * a file over V8's string limit (about 512 MB) is counted rather than skipped, as long as no single line is over it;
 * the sub-agents of a parent that is not countable are not read, so they never add to `skipped`; and transcripts left
 * out by `writtenSinceMs` add nothing to `skipped` or the unpaired warning.
 */
async function readClaudeCode(
  root: string,
  opts: ReadSummariesOptions,
  warn: (m: string) => void,
  out: ReadSummariesResult,
): Promise<void> {
  let refs: SessionRef[];
  try {
    refs = await claudeCodeParser.detect(root);
  } catch {
    return;
  }
  const concurrency = opts.concurrency ?? DEFAULT_CONCURRENCY;
  const { plans, leftOutByDate } = await planClaudeCode(refs, opts.writtenSinceMs, concurrency);
  const totalBytes = plans.reduce((sum, p) => sum + p.bytes, 0);
  opts.progress?.claudeFound?.({ sessions: plans.length, bytes: totalBytes, leftOutByDate });

  let doneBytes = 0;
  let doneSessions = 0;
  const report = () => {
    try {
      opts.progress?.claudeRead?.({ sessions: doneSessions, bytes: Math.min(doneBytes, totalBytes) });
    } catch {
      // Progress is display only; a failing sink must not turn into skipped transcripts or a failed read.
    }
  };
  const results = await mapPool(plans, concurrency, async (plan) => {
    let read = 0;
    const result = await countPlannedSession(plan, (n) => {
      read += n;
      doneBytes += n;
      report();
    });
    // Planned bytes this session never read (a skipped parent's sub-agents, or a file that shrank) still count as
    // done, so the total is reached. Bytes past the plan (a file still being written) are capped in `report`.
    if (read < plan.bytes) doneBytes += plan.bytes - read;
    doneSessions++;
    report();
    return result;
  });

  let skipped = 0;
  let unpaired = 0;
  let subAgents = 0;
  const before = out.sessions.length;
  for (const r of results) {
    if (r.kind === "skipped") {
      skipped++;
      continue;
    }
    if (r.kind === "not-countable") continue;
    unpaired += r.unpaired;
    if (r.childrenFailed) skipped++;
    out.sessions.push(r.top, ...r.children);
    subAgents += r.children.length;
  }
  out.skipped += skipped;
  if (out.skipped > 0) warn(`skipped ${out.skipped} Claude Code transcript(s) that could not be read`);
  if (unpaired > 0) warn(`skipped ${unpaired} Claude Code sub-agent transcript(s) with no metadata file`);
  opts.progress?.done?.({ harness: "claude-code", topLevel: out.sessions.length - before - subAgents, subAgents });
}

/**
 * discoverOpencodeSessions never throws, and yields each child right after its parent. A child (a
 * nested spawn too) counts under the top-level summary it descends from, and only under one kept.
 */
async function readOpencode(
  root: string,
  warn: (m: string) => void,
  out: ReadSummariesResult,
  progress?: ReadProgress,
): Promise<void> {
  let problems = 0;
  const handle = await discoverOpencodeSessions(root, () => {
    problems++;
  });
  if (handle.sqliteUnavailable) {
    warn(`skipped opencode: reading its sessions needs Node ${OPENCODE_NODE_NEEDED}`);
    return;
  }
  if (handle.unreadable) {
    warn("skipped opencode: its database could not be read");
    return;
  }
  const topOf = new Map<string, SessionSummary>();
  let skipped = 0;
  let read = 0;
  let subAgents = 0;
  const before = out.sessions.length;
  for await (const { ref, raw } of handle.sessions) {
    progress?.opencodeRead?.({ sessions: ++read });
    let session: RawCodeSession;
    try {
      session = opencodeParser.parse(ref, raw);
    } catch {
      skipped++;
      continue;
    }
    if (session.parentSessionId) {
      const top = topOf.get(session.parentSessionId);
      if (!top || !session.startedAt) continue;
      top.subAgentCount++;
      subAgents++;
      topOf.set(session.sourceSessionId, top);
      out.sessions.push(summarizeSession(session, { isSubAgent: true, parentId: top.id, subAgentCount: 0 }));
      continue;
    }
    if (!countable(session)) continue;
    const summary = summarizeSession(session, { isSubAgent: false, subAgentCount: 0 });
    topOf.set(summary.id, summary);
    out.sessions.push(summary);
  }
  out.skipped += skipped;
  if (skipped > 0) warn(`skipped ${skipped} opencode session(s) that could not be read`);
  if (problems > 0) warn(`opencode gave ${problems} warning(s) reading its store; some sessions may be missing`);
  if (read > 0)
    progress?.done?.({ harness: "opencode", topLevel: out.sessions.length - before - subAgents, subAgents });
}

/** Reads every Claude Code and opencode session on this machine as counters. Never throws for a missing harness. */
export async function readSessionSummaries(opts: ReadSummariesOptions = {}): Promise<ReadSummariesResult> {
  const warn = opts.warn ?? (() => {});
  const out: ReadSummariesResult = { sessions: [], skipped: 0, sources: [] };
  await readClaudeCode(opts.claudeRoot ?? DEFAULT_CLAUDE_ROOT(), opts, warn, out);
  const opencodeRoot = opts.opencodeRoot === undefined ? DEFAULT_OPENCODE_ROOT() : opts.opencodeRoot;
  if (opencodeRoot !== null) await readOpencode(opencodeRoot, warn, out, opts.progress);
  out.sources = [...new Set(out.sessions.map((s) => s.source))];
  return out;
}
