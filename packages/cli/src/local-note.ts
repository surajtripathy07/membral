// Finds the last few sessions in this repo, whichever agent ran them, and builds the start note from
// them (core's start-note.ts). Used by `membral note` and by the SessionStart hook when no server is
// set up.
//
// It runs while a person waits for a session to open, so it never scans every transcript: it picks
// candidates by directory name and modification time, checks each one's working directory in the
// first few kilobytes, parses newest first and stops at three. Imports nothing that signs in,
// uploads or opens a socket; a test walks the import graph to keep it so.
import { type FileHandle, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  buildStartNote,
  CODEX_SESSIONS_DIR,
  CODEX_SOURCE,
  COPILOT_CLI_SOURCE,
  COPILOT_EVENTS_FILE,
  type CodeSessionParser,
  claudeCodeParser,
  codexParser,
  codexThreadIdFromFileName,
  copilotCliParser,
  hasStartNoteContent,
  isMembralHeadlessRunDir,
  MAX_START_NOTE_SESSIONS,
  opencodeParser,
  type RawCodeSession,
  type SessionRef,
} from "@membral/core";
import { defaultCodexHome, defaultCopilotHome } from "./detect.js";
import { resolveGitRepoInfo } from "./git-remote.js";
import type { HarnessId } from "./harness-scan.js";
import { discoverOpencodeSessions } from "./opencode-export.js";
import { DEFAULT_CLAUDE_ROOT, DEFAULT_OPENCODE_ROOT } from "./profile-reader.js";
import { isProjectEnabled, loadSyncAllowlist } from "./sync-allowlist.js";

export const NOTE_WINDOW_DAYS = 14;
/** Someone choosing a session may want an older one than the automatic note should bring up. */
export const PICK_WINDOW_DAYS = 30;
const MAX_LISTED_SESSIONS = 10;
const DAY_MS = 86_400_000;
/** Checked between files, so one large transcript can overrun it; MAX_WHOLE_FILE_BYTES bounds that. */
const DEFAULT_BUDGET_MS = 1_500;
const HEAD_BYTES = 64 * 1024;
const MAX_WHOLE_FILE_BYTES = 24 * 1024 * 1024;
const TAIL_BYTES = 8 * 1024 * 1024;
const STAT_BATCH = 64;

const CWD_FIELD = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/;
const OPENCODE_DIRECTORY = /"directory"\s*:\s*("(?:[^"\\]|\\.)*")/;
// `codex exec` runs and Codex's own sub-agents: nobody sat in them.
const CODEX_UNATTENDED = /"originator"\s*:\s*"codex_exec"|"source"\s*:\s*(?:"exec"|\{\s*"subagent")/;

export interface LocalNoteOptions {
  cwd: string;
  /** The session asking, left out of its own note. */
  currentSessionId?: string;
  now?: Date;
  budgetMs?: number;
  /** Log locations, for tests; the agents' own defaults otherwise. */
  roots?: Partial<NoteRoots>;
}

export interface NoteRoots {
  claude: string;
  codexHome: string;
  copilotHome: string;
  opencode: string;
}

export interface LocalNote {
  text: string;
  sessions: RawCodeSession[];
}

interface Candidate {
  parser: CodeSessionParser;
  ref: SessionRef;
  mtimeMs: number;
  size: number;
}

interface Search {
  now: Date;
  windowDays: number;
  limit: number;
  wanted(sessionId: string): boolean;
  /** Skip projects the user excluded from Membral (sync.json). Picking a session by hand overrides that. */
  skipExcluded?: boolean;
}

interface Place {
  isRepo: boolean;
  /** Every checkout of the repo: the main one and its worktrees, as written and with symlinks resolved. */
  roots: string[];
  contains(cwd: string): Promise<boolean>;
}

const names = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
const real = (path: string): Promise<string> => realpath(path).catch(() => path);

async function worktreePaths(commonDir: string): Promise<string[]> {
  const base = join(commonDir, "worktrees");
  const found = await Promise.all(
    (await names(base)).map((name) => readFile(join(base, name, "gitdir"), "utf8").catch(() => "")),
  );
  return found.map((s) => s.trim()).flatMap((gitFile) => (gitFile ? [dirname(resolve(base, gitFile))] : []));
}

async function resolvePlace(cwd: string): Promise<Place> {
  const repo = await resolveGitRepoInfo(cwd);
  if (!repo) {
    const here = await real(cwd);
    return { isRepo: false, roots: [...new Set([cwd, here])], contains: async (dir) => (await real(dir)) === here };
  }
  const commonDir = await real(repo.commonDir);
  const main = basename(repo.commonDir) === ".git" ? [dirname(repo.commonDir)] : [];
  const roots = [...main, ...(await worktreePaths(repo.commonDir)), cwd];
  const seen = new Map<string, boolean>();
  return {
    isRepo: true,
    roots: [...new Set([...roots, ...(await Promise.all(roots.map(real)))])],
    async contains(dir) {
      const known = seen.get(dir);
      if (known !== undefined) return known;
      const other = await resolveGitRepoInfo(dir);
      const same =
        other !== undefined &&
        ((await real(other.commonDir)) === commonDir ||
          (repo.originUrl !== undefined && other.originUrl === repo.originUrl));
      seen.set(dir, same);
      return same;
    },
  };
}

/** Claude Code names a project's folder after its path, with everything but letters and digits as "-". */
const claudeSlug = (path: string): string => path.replace(/[^a-zA-Z0-9]/g, "-");

async function claudeFiles(root: string, place: Place): Promise<Array<{ path: string; id: string }>> {
  const slugs = place.roots.map(claudeSlug);
  // A prefix also catches sessions started in a subfolder or a deleted worktree inside the repo. It
  // catches unrelated siblings too; the working-directory check drops those.
  const dirs = (await names(root)).filter((name) =>
    slugs.some((slug) => name === slug || (place.isRepo && name.startsWith(`${slug}-`))),
  );
  const files = await Promise.all(
    dirs.map(async (dir) =>
      (await names(join(root, dir)))
        .filter((name) => name.endsWith(".jsonl") && !name.startsWith("agent-"))
        .map((name) => ({ path: join(root, dir, name), id: name.slice(0, -".jsonl".length) })),
    ),
  );
  return files.flat();
}

/** Codex files a session under the day it started: sessions/YYYY/MM/DD/rollout-….jsonl. */
async function codexFiles(home: string, now: Date, windowDays: number): Promise<Array<{ path: string; id: string }>> {
  // One extra day each side: the folder is a local date and `now` may be in another zone's day.
  const days = Array.from({ length: windowDays + 2 }, (_, i) =>
    new Date(now.getTime() - (i - 1) * DAY_MS).toISOString().slice(0, 10).split("-"),
  );
  const files = await Promise.all(
    days.map(async (day) => {
      const dir = join(home, CODEX_SESSIONS_DIR, ...day);
      return (await names(dir)).flatMap((name) => {
        const id = name.endsWith(".jsonl") ? codexThreadIdFromFileName(name) : undefined;
        return id ? [{ path: join(dir, name), id }] : [];
      });
    }),
  );
  return files.flat();
}

async function copilotFiles(home: string): Promise<Array<{ path: string; id: string }>> {
  const base = join(home, "session-state");
  return (await names(base)).map((id) => ({ path: join(base, id, COPILOT_EVENTS_FILE), id }));
}

async function recentCandidates(place: Place, roots: NoteRoots, search: Search): Promise<Candidate[]> {
  const { now, windowDays, wanted } = search;
  const [claude, codex, copilot] = await Promise.all([
    claudeFiles(roots.claude, place),
    codexFiles(roots.codexHome, now, windowDays),
    copilotFiles(roots.copilotHome),
  ]);
  const all = [
    ...claude.map((f) => ({ ...f, parser: claudeCodeParser, source: claudeCodeParser.source })),
    ...codex.map((f) => ({ ...f, parser: codexParser, source: CODEX_SOURCE })),
    ...copilot.map((f) => ({ ...f, parser: copilotCliParser, source: COPILOT_CLI_SOURCE })),
  ].filter((f) => wanted(f.id));

  const oldest = now.getTime() - windowDays * DAY_MS;
  const out: Candidate[] = [];
  for (let i = 0; i < all.length; i += STAT_BATCH) {
    await Promise.all(
      all.slice(i, i + STAT_BATCH).map(async ({ parser, source, path, id }) => {
        const st = await stat(path).catch(() => undefined);
        if (!st?.isFile() || st.mtimeMs < oldest) return;
        out.push({ parser, ref: { source, sourceSessionId: id, path }, mtimeMs: st.mtimeMs, size: st.size });
      }),
    );
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function readRange(file: FileHandle, start: number, length: number): Promise<string> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, start);
  return buffer.toString("utf8", 0, bytesRead);
}

function jsonStringField(text: string, field: RegExp): string | undefined {
  const m = field.exec(text);
  if (!m) return undefined;
  try {
    return JSON.parse(m[1]) as string;
  } catch {
    return undefined;
  }
}

async function readCandidate(c: Candidate, place: Place): Promise<RawCodeSession | undefined> {
  const file = await open(c.ref.path, "r");
  try {
    const head = await readRange(file, 0, Math.min(c.size, HEAD_BYTES));
    const cwd = jsonStringField(head, CWD_FIELD);
    if (!cwd || isMembralHeadlessRunDir(cwd) || !(await place.contains(cwd))) return undefined;
    if (c.ref.source === CODEX_SOURCE && CODEX_UNATTENDED.test(head)) return undefined;
    // A very large transcript is read as its first lines (the request) and its last 8 MB (how it
    // ended). The lines cut at the two edges are dropped by the parser as malformed.
    const raw =
      c.size <= MAX_WHOLE_FILE_BYTES
        ? await file.readFile("utf8")
        : `${head}\n${await readRange(file, c.size - TAIL_BYTES, TAIL_BYTES)}`;
    return c.parser.parse(c.ref, raw);
  } finally {
    await file.close();
  }
}

/** Newest first. */
async function findSessions(
  opts: LocalNoteOptions,
  search: Search,
): Promise<{ sessions: RawCodeSession[]; isRepo: boolean }> {
  const { now, windowDays, limit, wanted } = search;
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const roots: NoteRoots = {
    claude: opts.roots?.claude ?? DEFAULT_CLAUDE_ROOT(),
    codexHome: opts.roots?.codexHome ?? defaultCodexHome(),
    copilotHome: opts.roots?.copilotHome ?? defaultCopilotHome(),
    opencode: opts.roots?.opencode ?? DEFAULT_OPENCODE_ROOT(),
  };
  const place = await resolvePlace(opts.cwd);
  const found: RawCodeSession[] = [];
  const allowlist = search.skipExcluded ? loadSyncAllowlist() : null;
  const keep = (session: RawCodeSession | undefined) => {
    if (!session || !wanted(session.sourceSessionId) || !hasStartNoteContent(session)) return;
    if (isProjectEnabled(allowlist, session.source as HarnessId, session.repo.path ?? opts.cwd)) found.push(session);
  };

  for (const candidate of await recentCandidates(place, roots, search)) {
    if (found.length >= limit || Date.now() > deadline) break;
    // One unreadable transcript must not cost the note.
    keep(await readCandidate(candidate, place).catch(() => undefined));
  }

  const opencode = await discoverOpencodeSessions(roots.opencode, undefined, {
    updatedSinceMs: now.getTime() - windowDays * DAY_MS,
  });
  for await (const { ref, raw } of opencode.sessions) {
    if (Date.now() > deadline) break;
    const cwd = jsonStringField(raw, OPENCODE_DIRECTORY);
    if (!cwd || !(await place.contains(cwd))) continue;
    try {
      keep(opencodeParser.parse(ref, raw));
    } catch {
      // Same as above: skip the one that does not parse.
    }
  }

  const sessions = found.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt)).slice(0, limit);
  return { sessions, isRepo: place.isRepo };
}

/** The note for a session starting in `cwd`, or null when no recent session there has anything to say. */
export async function readLocalNote(opts: LocalNoteOptions): Promise<LocalNote | null> {
  const now = opts.now ?? new Date();
  const { sessions, isRepo } = await findSessions(opts, {
    now,
    windowDays: NOTE_WINDOW_DAYS,
    limit: MAX_START_NOTE_SESSIONS,
    wanted: (id) => id !== opts.currentSessionId,
    skipExcluded: true,
  });
  const text = buildStartNote(sessions, { now, isRepo });
  return text === null ? null : { text, sessions };
}

/** The sessions a person can choose from, newest first. */
export async function listSessions(opts: LocalNoteOptions): Promise<RawCodeSession[]> {
  const { sessions } = await findSessions(opts, {
    now: opts.now ?? new Date(),
    windowDays: PICK_WINDOW_DAYS,
    limit: MAX_LISTED_SESSIONS,
    wanted: (id) => id !== opts.currentSessionId,
  });
  return sessions;
}

/** The note for each session whose id starts with `idPrefix`; more than one means the prefix is too short. */
export async function readPickedNotes(opts: LocalNoteOptions, idPrefix: string): Promise<LocalNote[]> {
  const now = opts.now ?? new Date();
  const { sessions, isRepo } = await findSessions(opts, {
    now,
    windowDays: PICK_WINDOW_DAYS,
    limit: MAX_LISTED_SESSIONS,
    wanted: (id) => id.startsWith(idPrefix),
  });
  return sessions.flatMap((session) => {
    const text = buildStartNote([session], { now, isRepo, picked: true });
    return text === null ? [] : [{ text, sessions: [session] }];
  });
}
