// The first import `membral setup` starts in the background (issue #94).
//
// Setup used to run the first import in the foreground, and an upload paced
// to the server's rate limit (~27 sessions/min, import-progress.ts) kept a
// new user waiting for hours on a machine with hundreds of past sessions.
// Capture (hooks, plugin, sweep, MCP) is live before this step, so nothing
// waits on the backfill: setup now spawns `membral sessions --first-import`
// detached, with its output in ~/.membral/logs/first-import.log, and returns.
// That run takes the same import lock as every other bulk import
// (import-lock.ts) and writes its progress to ~/.membral/first-import.json,
// which `membral status` turns into one line. `membral setup --wait` keeps
// the old foreground import.
//
// On macOS setup's step 5 loads the sweep with RunAtLoad, so a sweep usually
// holds the lock when this run starts. A first import does not skip then, as
// a plain `membral sessions` does: it writes a "waiting" progress file and
// polls for the lock (waitForImportLock) until the sweep is done.
import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SETUP_KEY_ENV } from "./code-session-upload.js";
import type { CliInvocation } from "./configure.js";
import type { CredentialSource } from "./credentials.js";
import { plural } from "./first-run-report.js";
import type { HarnessId, HarnessProject } from "./harness-scan.js";
import { IMPORT_LOCK_STALE_MS, type ImportLock, pidAlive, refreshEvery } from "./import-lock.js";

export function defaultFirstImportProgressPath(home: string = homedir()): string {
  return join(home, ".membral", "first-import.json");
}

export function defaultFirstImportLogPath(home: string = homedir()): string {
  return join(home, ".membral", "logs", "first-import.log");
}

/**
 * Why a first import ended without importing: "auth" — the server rejected
 * the API key; "lock-timeout" — another import held the lock past
 * FIRST_IMPORT_LOCK_MAX_WAIT_MS; "failed" — a harness or the server failed
 * before any session counts were reported (see the log).
 */
export type FirstImportError = "auth" | "lock-timeout" | "failed";

const FIRST_IMPORT_ERRORS: readonly string[] = ["auth", "lock-timeout", "failed"];

/** ~/.membral/first-import.json. Counts are sessions (sub-agents included) across every harness read so far. */
export interface FirstImportProgress {
  total: number;
  done: number;
  failed: number;
  startedAt: string;
  updatedAt: string;
  /** Set once the run ends; a missing value with a dead pid (or a stale updatedAt) means the run was stopped. */
  finishedAt?: string;
  /** Set while the run waits for another import to release the lock; updatedAt is re-stamped on every poll. */
  waiting?: boolean;
  /** Set with finishedAt when the run ended without importing (FirstImportError). */
  error?: FirstImportError;
  pid: number;
}

/** Never throws: a missing or unreadable file reads as "no first import". */
export function readFirstImportProgress(path: string = defaultFirstImportProgressPath()): FirstImportProgress | null {
  try {
    const body = JSON.parse(readFileSync(path, "utf8")) as Partial<FirstImportProgress>;
    if (
      typeof body.total !== "number" ||
      typeof body.done !== "number" ||
      typeof body.pid !== "number" ||
      typeof body.startedAt !== "string"
    ) {
      return null;
    }
    return {
      total: body.total,
      done: body.done,
      failed: typeof body.failed === "number" ? body.failed : 0,
      startedAt: body.startedAt,
      updatedAt: typeof body.updatedAt === "string" ? body.updatedAt : body.startedAt,
      ...(typeof body.finishedAt === "string" ? { finishedAt: body.finishedAt } : {}),
      ...(body.waiting === true ? { waiting: true } : {}),
      // An error this version doesn't know still reads as an error, never as "done".
      ...(typeof body.error === "string"
        ? { error: FIRST_IMPORT_ERRORS.includes(body.error) ? body.error : ("failed" as const) }
        : {}),
      pid: body.pid,
    };
  } catch {
    return null;
  }
}

/** Atomic (temp file + rename), so `membral status` never reads half a file. Never throws: progress is best-effort. */
export function writeFirstImportProgress(path: string, progress: FirstImportProgress): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(progress)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } catch {
    // a read-only HOME loses the status line, never the import
  }
}

/**
 * True while the run that wrote `progress` is still going: not finished, its
 * pid alive, and the file written within IMPORT_LOCK_STALE_MS. The run writes
 * after every batch and on every lock poll, so an older file means the run
 * died (reboot, kill) and the pid may since belong to an unrelated process
 * (or to root, which pidAlive reads as alive through EPERM).
 */
export function firstImportRunning(
  progress: FirstImportProgress,
  isAlive: (pid: number) => boolean = pidAlive,
  now: number = Date.now(),
): boolean {
  if (progress.finishedAt) return false;
  const updated = Date.parse(progress.updatedAt);
  if (Number.isNaN(updated) || now - updated > IMPORT_LOCK_STALE_MS) return false;
  return isAlive(progress.pid);
}

/** The one `membral status` line, or null when there is no first import to report. Pure apart from `isAlive` and `now`. */
export function firstImportStatusLine(
  progress: FirstImportProgress | null,
  isAlive: (pid: number) => boolean = pidAlive,
  now: number = Date.now(),
): string | null {
  if (!progress) return null;
  if (progress.finishedAt && progress.error === "auth") {
    return "First import: couldn't sign in (the API key was rejected); run `membral login`, then `membral sessions`";
  }
  if (progress.finishedAt && progress.error === "lock-timeout") {
    return "First import: gave up waiting for another import to finish; run `membral sessions`";
  }
  if (progress.finishedAt && progress.error === "failed") {
    return "First import: ended with an error (see ~/.membral/logs/first-import.log); run `membral sessions`";
  }
  const failedNote = progress.failed > 0 ? ` (${progress.failed} failed)` : "";
  if (progress.finishedAt && progress.done >= progress.total) {
    return `First import: done, ${plural(progress.total, "session")}${failedNote}`;
  }
  if (firstImportRunning(progress, isAlive, now)) {
    if (progress.waiting) return "First import: waiting for another import to finish";
    return `First import: ${progress.done} of ${plural(progress.total, "session")}, still running`;
  }
  return `First import: stopped at ${progress.done} of ${progress.total}; run \`membral sessions\` to finish`;
}

/** What one harness's importSessions run reports through its onProgress option. */
export interface SourceProgress {
  total: number;
  done: number;
  failed: number;
}

/**
 * Keeps ~/.membral/first-import.json current while `membral sessions
 * --first-import` walks each harness in turn. Harnesses are read one after
 * another, so the total grows as each one is parsed. Until finish, updatedAt is
 * also re-stamped on the import lock's refresh timer, so a slow parse or a long
 * rate-limit backoff with no progress still reads as running; only for an hour
 * after the start or the last update, so a stuck run reads as stopped.
 */
export function createFirstImportProgress(
  opts: { path?: string; pid?: number; now?: () => Date; waiting?: boolean } = {},
): {
  /** Re-stamps updatedAt while waiting for the lock, so `membral status` still reads the run as alive. */
  poll(): void;
  /** The lock is ours: clears the waiting state. */
  start(): void;
  update(source: SourceProgress): void;
  endSource(): void;
  finish(error?: FirstImportError): void;
} {
  const path = opts.path ?? defaultFirstImportProgressPath();
  const now = opts.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const pid = opts.pid ?? process.pid;
  const finished = { total: 0, done: 0, failed: 0 };
  let current: SourceProgress = { total: 0, done: 0, failed: 0 };
  let waiting = opts.waiting === true;
  const write = (finishedAt?: string, error?: FirstImportError) =>
    writeFirstImportProgress(path, {
      total: finished.total + current.total,
      done: finished.done + current.done,
      failed: finished.failed + current.failed,
      startedAt,
      updatedAt: now().toISOString(),
      ...(finishedAt ? { finishedAt } : {}),
      ...(waiting && !finishedAt ? { waiting: true } : {}),
      ...(error ? { error } : {}),
      pid,
    });
  write();
  const refresher = refreshEvery(() => write(), { now: () => now().getTime() });
  return {
    poll() {
      write();
    },
    start() {
      waiting = false;
      refresher.markActive();
      write();
    },
    update(source) {
      current = { ...source };
      refresher.markActive();
      write();
    },
    endSource() {
      finished.total += current.total;
      finished.done += current.done;
      finished.failed += current.failed;
      current = { total: 0, done: 0, failed: 0 };
    },
    finish(error) {
      refresher.stop();
      write(now().toISOString(), error);
    },
  };
}

/** How often a waiting first import retries the lock, and for how long before it gives up. */
export const FIRST_IMPORT_LOCK_POLL_MS = 15_000;
export const FIRST_IMPORT_LOCK_MAX_WAIT_MS = 2 * 60 * 60_000;

export interface WaitForImportLockOptions {
  acquire: () => ImportLock | null;
  /** Called before every wait, so the waiting progress file stays fresh. */
  onPoll?: () => void;
  pollMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Retries `acquire` every pollMs until it returns a lock, or null once
 * maxWaitMs has passed. A sweep or a plain `membral sessions` holds the lock
 * for minutes, so the default two hours only runs out when something is stuck.
 */
export async function waitForImportLock(opts: WaitForImportLockOptions): Promise<ImportLock | null> {
  const pollMs = opts.pollMs ?? FIRST_IMPORT_LOCK_POLL_MS;
  const maxWaitMs = opts.maxWaitMs ?? FIRST_IMPORT_LOCK_MAX_WAIT_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const deadline = now() + maxWaitMs;
  for (;;) {
    const lock = opts.acquire();
    if (lock) return lock;
    if (now() >= deadline) return null;
    opts.onPoll?.();
    await sleep(Math.min(pollMs, Math.max(0, deadline - now())));
  }
}

/**
 * The harnesses to walk, most recently active first by step 3's scan, so the
 * newest sessions reach the server first (importSessions already uploads
 * newest-first within one harness). Harnesses the scan didn't see keep their
 * default order after the ones it did.
 */
export function orderSourcesByRecency(sources: readonly string[], scanned: readonly HarnessProject[]): string[] {
  const latest = new Map<HarnessId | string, number>();
  for (const p of scanned) {
    const t = p.lastActiveAt ? Date.parse(p.lastActiveAt) : Number.NaN;
    if (Number.isNaN(t)) continue;
    latest.set(p.harness, Math.max(latest.get(p.harness) ?? Number.NEGATIVE_INFINITY, t));
  }
  const rank = (s: string) => latest.get(s) ?? Number.NEGATIVE_INFINITY;
  return [...sources].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
}

export interface SpawnFirstImportOptions {
  apiUrl: string;
  apiKey: string;
  /** Where setup took apiKey from; the run gets it as SETUP_KEY_ENV so a 401 names that source and its fix. */
  apiKeySource: CredentialSource;
  /** Harness order for the run (orderSourcesByRecency). */
  sources: readonly string[];
  /** The `<node> <entry>` the hooks run (configure.ts's resolveCliInvocation). */
  invocation: CliInvocation;
  home?: string;
  /** Injectable for tests — defaults to node:child_process's spawn. */
  spawn?: typeof nodeSpawn;
}

/**
 * The command to start the one-off background import with. The hooks' invocation falls back to a bare `membral`
 * when it cannot point at a lasting file (on Windows, or under npx with no stable copy), and `spawn` without a shell
 * cannot run `membral.cmd` on Windows, so the import would never start. This child runs once, now, while the file
 * that is running is still there, so it can use this node and this entry file directly.
 */
export function oneShotInvocation(
  hooks: CliInvocation,
  running: { execPath: string; entryPath?: string } = { execPath: process.execPath, entryPath: process.argv[1] },
): CliInvocation {
  if (hooks.argv.length > 1 || !running.entryPath) return hooks;
  return { argv: [running.execPath, running.entryPath] };
}

export type SpawnFirstImportResult = { ok: true; pid: number; logPath: string } | { ok: false; error: string };

/**
 * Starts `membral sessions --first-import` detached from this process and
 * returns without waiting for it. The key travels in the child's
 * environment, not its argv, so it never shows in `ps`.
 */
export function spawnFirstImport(opts: SpawnFirstImportOptions): SpawnFirstImportResult {
  const logPath = defaultFirstImportLogPath(opts.home);
  let fd: number;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    fd = openSync(logPath, "a", 0o600);
    writeFileSync(fd, `\n--- first import started ${new Date().toISOString()}\n`);
  } catch (err) {
    return { ok: false, error: `could not open ${logPath}: ${err instanceof Error ? err.message : String(err)}` };
  }
  const [command, ...prefix] = opts.invocation.argv;
  let child: ChildProcess;
  try {
    child = (opts.spawn ?? nodeSpawn)(
      command,
      [...prefix, "sessions", "--first-import", "--sources", opts.sources.join(",")],
      {
        detached: true,
        stdio: ["ignore", fd, fd],
        windowsHide: true,
        env: {
          ...process.env,
          MEMBRAL_API_URL: opts.apiUrl,
          MEMBRAL_API_KEY: opts.apiKey,
          [SETUP_KEY_ENV]: opts.apiKeySource,
        },
      },
    );
  } catch (err) {
    closeSync(fd);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  closeSync(fd);
  // A spawn that fails (e.g. "membral" not on PATH) reports it as an event after
  // this returns; without a listener that event would crash setup itself.
  child.on("error", () => {});
  if (child.pid === undefined) return { ok: false, error: `could not start ${command}` };
  child.unref();
  return { ok: true, pid: child.pid, logPath };
}
