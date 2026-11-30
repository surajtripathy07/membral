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
import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { CliInvocation } from "./configure.js";
import type { HarnessId, HarnessProject } from "./harness-scan.js";
import { pidAlive } from "./import-lock.js";

export function defaultFirstImportProgressPath(home: string = homedir()): string {
  return join(home, ".membral", "first-import.json");
}

export function defaultFirstImportLogPath(home: string = homedir()): string {
  return join(home, ".membral", "logs", "first-import.log");
}

/** ~/.membral/first-import.json. Counts are sessions (sub-agents included) across every harness read so far. */
export interface FirstImportProgress {
  total: number;
  done: number;
  failed: number;
  startedAt: string;
  updatedAt: string;
  /** Set once the run ends; a missing value with a dead pid means the run was stopped. */
  finishedAt?: string;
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

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** The one `membral status` line, or null when there is no first import to report. Pure apart from `isAlive`. */
export function firstImportStatusLine(
  progress: FirstImportProgress | null,
  isAlive: (pid: number) => boolean = pidAlive,
): string | null {
  if (!progress) return null;
  const failedNote = progress.failed > 0 ? ` (${progress.failed} failed)` : "";
  if (progress.finishedAt && progress.done >= progress.total) {
    return `First import: done, ${plural(progress.total, "session")}${failedNote}`;
  }
  if (!progress.finishedAt && isAlive(progress.pid)) {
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
 * another, so the total grows as each one is parsed.
 */
export function createFirstImportProgress(opts: { path?: string; pid?: number; now?: () => Date } = {}): {
  update(source: SourceProgress): void;
  endSource(): void;
  finish(): void;
} {
  const path = opts.path ?? defaultFirstImportProgressPath();
  const now = opts.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const pid = opts.pid ?? process.pid;
  const finished = { total: 0, done: 0, failed: 0 };
  let current: SourceProgress = { total: 0, done: 0, failed: 0 };
  const write = (finishedAt?: string) =>
    writeFirstImportProgress(path, {
      total: finished.total + current.total,
      done: finished.done + current.done,
      failed: finished.failed + current.failed,
      startedAt,
      updatedAt: now().toISOString(),
      ...(finishedAt ? { finishedAt } : {}),
      pid,
    });
  write();
  return {
    update(source) {
      current = { ...source };
      write();
    },
    endSource() {
      finished.total += current.total;
      finished.done += current.done;
      finished.failed += current.failed;
      current = { total: 0, done: 0, failed: 0 };
    },
    finish() {
      write(now().toISOString());
    },
  };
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
  // Array.prototype.sort is stable: equal ranks keep DEFAULT_IMPORT_SOURCES order.
  return [...sources].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
}

export interface SpawnFirstImportOptions {
  apiUrl: string;
  apiKey: string;
  /** Harness order for the run (orderSourcesByRecency). */
  sources: readonly string[];
  /** The `<node> <entry>` the hooks run (configure.ts's resolveCliInvocation). */
  invocation: CliInvocation;
  home?: string;
  /** Injectable for tests — defaults to node:child_process's spawn. */
  spawn?: typeof nodeSpawn;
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
        env: { ...process.env, MEMBRAL_API_URL: opts.apiUrl, MEMBRAL_API_KEY: opts.apiKey },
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
