// Local reader for `membral profile`: turns the coding-agent logs on this
// machine into SessionSummary counters (@membral/core's profile/stats.ts).
//
// Counts only. Each transcript is parsed with the same parser `membral
// sessions` uses, reduced at once to numbers (prompts, turns, tool calls,
// token buckets, file-extension counts, a model tier) and dropped. Message
// text, file paths, project and repo names, branches and titles never leave
// this module, and nothing here writes a file or opens a socket.
//
// Deliberately imports nothing that signs in or uploads (credentials,
// code-session-upload, the api client): the profile command must run with no
// account and no network. A test walks this module's import graph to keep it so.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import {
  claudeCodeParser,
  isMembralHeadlessRunDir,
  type ModelTier,
  opencodeParser,
  type ParseExtras,
  type RawCodeSession,
  type SessionRef,
  type SessionSummary,
} from "@membral/core";
import { discoverOpencodeSessions, OPENCODE_NODE_NEEDED } from "./opencode-export.js";
import { readSubAgentFiles } from "./subagents.js";

export const DEFAULT_CLAUDE_ROOT = (): string => join(homedir(), ".claude", "projects");
export const DEFAULT_OPENCODE_ROOT = (): string => join(homedir(), ".local", "share", "opencode");

export interface ReadSummariesOptions {
  /** Claude Code projects dir; default ~/.claude/projects. */
  claudeRoot?: string;
  /** opencode data dir; null skips opencode. Default ~/.local/share/opencode. */
  opencodeRoot?: string | null;
  /** Reports a skipped file or store, by count or reason, never by content. */
  warn?: (message: string) => void;
}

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

/** Reduces one parsed session to counters. The RawCodeSession can be dropped right after. */
export function summarizeSession(
  session: RawCodeSession,
  link: { isSubAgent: boolean; parentId?: string; subAgentCount: number },
): SessionSummary {
  let userPrompts = 0;
  let assistantTurns = 0;
  for (const turn of session.turns) {
    if (turn.role === "assistant") assistantTurns++;
    else if (turn.kind === "prose" && turn.nonOwner === undefined) userPrompts++;
  }
  const extensions: Record<string, number> = {};
  for (const path of session.filesTouched) {
    const ext = extensionOf(path);
    if (ext) extensions[ext] = (extensions[ext] ?? 0) + 1;
  }
  const u = session.usage;
  return {
    id: session.sourceSessionId,
    source: session.source,
    startedAt: session.startedAt,
    endedAt: session.endedAt || undefined,
    modelTier: modelTierOf(session.model),
    isSubAgent: link.isSubAgent,
    parentId: link.parentId,
    userPrompts,
    assistantTurns,
    toolCalls: Object.values(session.toolCounts).reduce((a, b) => a + b, 0),
    extensions,
    tokens: {
      input: u?.inputTokens ?? 0,
      output: u?.outputTokens ?? 0,
      cacheRead: u?.cacheReadInputTokens ?? 0,
      cacheCreation: u?.cacheCreationInputTokens ?? 0,
    },
    subAgentCount: link.subAgentCount,
  };
}

/** A session worth counting: it has a start time and is not one of Membral's own headless runs. */
function countable(session: RawCodeSession): boolean {
  return Boolean(session.startedAt) && session.turns.length > 0 && !isMembralHeadlessRunDir(session.repo.path);
}

/**
 * A parent's subAgentCount counts only the sub-agent rows pushed after it, so it never counts one the stats can't see.
 * Fork sidecars (`isFork`) inherit the parent's context and are not sub-agents, as in core and the cloud's stats.
 */
async function readClaudeCode(root: string, warn: (m: string) => void, out: ReadSummariesResult): Promise<void> {
  let refs: SessionRef[];
  try {
    refs = await claudeCodeParser.detect(root);
  } catch {
    return;
  }
  let unpaired = 0;
  for (const ref of refs) {
    let parent: RawCodeSession;
    let extras: ParseExtras | undefined;
    let parentUnpaired = 0;
    try {
      const raw = await readFile(ref.path, "utf8");
      const subAgents = ref.subAgentsDir
        ? await readSubAgentFiles(ref.subAgentsDir, (n) => {
            parentUnpaired += n;
          })
        : [];
      extras = subAgents.length > 0 ? { subAgents } : undefined;
      parent = claudeCodeParser.parse(ref, raw, extras);
    } catch {
      out.skipped++;
      continue;
    }
    if (!countable(parent)) continue;
    unpaired += parentUnpaired;
    const top = summarizeSession(parent, { isSubAgent: false, subAgentCount: 0 });
    out.sessions.push(top);
    let children: RawCodeSession[] = [];
    try {
      children = claudeCodeParser.parseSubAgentSessions?.(parent, extras) ?? [];
    } catch {
      out.skipped++;
    }
    for (const child of children) {
      if (!child.startedAt || child.subAgent?.isFork === true) continue;
      top.subAgentCount++;
      out.sessions.push(
        summarizeSession(child, { isSubAgent: true, parentId: parent.sourceSessionId, subAgentCount: 0 }),
      );
    }
  }
  if (out.skipped > 0) warn(`skipped ${out.skipped} Claude Code transcript(s) that could not be read`);
  if (unpaired > 0) warn(`skipped ${unpaired} Claude Code sub-agent transcript(s) with no metadata file`);
}

/**
 * discoverOpencodeSessions never throws, and yields each child right after its parent. A child (a
 * nested spawn too) counts under the top-level summary it descends from, and only under one kept.
 */
async function readOpencode(root: string, warn: (m: string) => void, out: ReadSummariesResult): Promise<void> {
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
  for await (const { ref, raw } of handle.sessions) {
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
}

/** Reads every Claude Code and opencode session on this machine as counters. Never throws for a missing harness. */
export async function readSessionSummaries(opts: ReadSummariesOptions = {}): Promise<ReadSummariesResult> {
  const warn = opts.warn ?? (() => {});
  const out: ReadSummariesResult = { sessions: [], skipped: 0, sources: [] };
  await readClaudeCode(opts.claudeRoot ?? DEFAULT_CLAUDE_ROOT(), warn, out);
  const opencodeRoot = opts.opencodeRoot === undefined ? DEFAULT_OPENCODE_ROOT() : opts.opencodeRoot;
  if (opencodeRoot !== null) await readOpencode(opencodeRoot, warn, out);
  out.sources = [...new Set(out.sessions.map((s) => s.source))];
  return out;
}
