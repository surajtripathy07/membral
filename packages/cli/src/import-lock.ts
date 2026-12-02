// ~/.membral/import.lock — one bulk import at a time. `membral sessions` and
// `membral sweep` both walk every recent session; two of them at once (the
// opencode plugin's idle trigger racing the launchd sweep) upload the same
// sessions twice and double the server-side extraction queue. The lock is a
// file created with O_EXCL holding `{ pid, started_at }`; it is stale — and
// taken over — 15 minutes after its last
// re-stamp or once its pid is gone. A held lock re-stamps itself every minute
// while its run has made progress within the last hour, so a run stuck on an
// await that never settles is taken over 15 minutes after that. A second run finds
// the lock held and exits 0 ("another import is running"): the holder is
// importing the same window already. Setup's background first import is the
// exception: it waits for the lock (first-import.ts's waitForImportLock).
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const IMPORT_LOCK_STALE_MS = 15 * 60_000;
/** How often a held lock re-stamps itself, well inside IMPORT_LOCK_STALE_MS. */
export const IMPORT_LOCK_REFRESH_MS = 60_000;

/** How long the timer keeps re-stamping with no progress: far past any 429 backoff or slow parse. */
export const IMPORT_LOCK_MAX_IDLE_MS = 60 * 60_000;

export interface Refresher {
  /** Records progress, so the timer keeps re-stamping for another maxIdleMs. */
  markActive(): void;
  stop(): void;
}

/**
 * Calls `fn` every IMPORT_LOCK_REFRESH_MS on an unref'd timer, so it never keeps the process alive,
 * while the start or the last markActive is at most maxIdleMs old. A run that stops making progress
 * stops re-stamping, and reads as stale IMPORT_LOCK_STALE_MS later.
 */
export function refreshEvery(fn: () => void, opts: { maxIdleMs?: number; now?: () => number } = {}): Refresher {
  const maxIdleMs = opts.maxIdleMs ?? IMPORT_LOCK_MAX_IDLE_MS;
  const now = opts.now ?? Date.now;
  let lastActive = now();
  const timer = setInterval(() => {
    if (now() - lastActive <= maxIdleMs) fn();
  }, IMPORT_LOCK_REFRESH_MS);
  timer.unref();
  return {
    markActive: () => {
      lastActive = now();
    },
    stop: () => clearInterval(timer),
  };
}

export function defaultImportLockPath(): string {
  return join(homedir(), ".membral", "import.lock");
}

interface LockBody {
  pid: number;
  started_at: string;
}

function readLock(path: string): LockBody | null {
  try {
    const body = JSON.parse(readFileSync(path, "utf8")) as Partial<LockBody>;
    if (typeof body.pid !== "number" || typeof body.started_at !== "string") return null;
    return { pid: body.pid, started_at: body.started_at };
  } catch {
    return null;
  }
}

/** True when a process with this pid exists (shared with first-import.ts's status line). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isStale(body: LockBody | null, now: number): boolean {
  if (!body) return true; // unreadable/corrupt lock — nobody can own it meaningfully
  const started = Date.parse(body.started_at);
  if (Number.isNaN(started) || now - started > IMPORT_LOCK_STALE_MS) return true;
  return !pidAlive(body.pid);
}

export interface ImportLock {
  release(): void;
  /**
   * Re-stamps started_at so a run longer than IMPORT_LOCK_STALE_MS is not
   * taken over while it is still uploading, and counts as progress for the
   * lock's own refresh timer (refreshEvery). Imports call it after every
   * batch. Only rewrites a lock that is still ours.
   */
  refresh?(): void;
}

export interface AcquireImportLockOptions {
  path?: string;
  now?: () => number;
}

/**
 * Takes the import lock, or returns null when another live run holds it.
 * Never throws: a lock that can't be written at all (read-only HOME) lets
 * the run proceed unlocked rather than blocking capture.
 */
export function acquireImportLock(opts: AcquireImportLockOptions = {}): ImportLock | null {
  const path = opts.path ?? defaultImportLockPath();
  const now = opts.now ?? Date.now;
  const body: LockBody = { pid: process.pid, started_at: new Date(now()).toISOString() };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(dirname(path), { recursive: true });
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, JSON.stringify(body));
      } finally {
        closeSync(fd);
      }
      let released = false;
      /**
       * Temp file + rename, never an in-place write: a writeFileSync truncates first, and a run
       * reading the lock in that moment would see an empty (corrupt, so stale) lock and take it over.
       */
      const stamp = () => {
        if (released || readLock(path)?.pid !== process.pid) return;
        const fresh: LockBody = { pid: process.pid, started_at: new Date(now()).toISOString() };
        const tmp = `${path}.tmp-${process.pid}`;
        try {
          writeFileSync(tmp, JSON.stringify(fresh), { mode: 0o600 });
          renameSync(tmp, path);
        } catch {
          // best-effort: the worst case is the old 15-minute takeover
          try {
            rmSync(tmp, { force: true });
          } catch {
            // nothing to clean up
          }
        }
      };
      const refresher = refreshEvery(stamp, { now });
      const release = () => {
        if (released) return;
        released = true;
        refresher.stop();
        process.removeListener("exit", release);
        // Only remove the lock if it is still ours (a stale takeover may have replaced it).
        if (readLock(path)?.pid === process.pid) {
          try {
            unlinkSync(path);
          } catch {
            // already gone
          }
        }
      };
      const refresh = () => {
        refresher.markActive();
        stamp();
      };
      process.once("exit", release);
      return { release, refresh };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return { release: () => {} };
      if (attempt > 0 || !isStale(readLock(path), now())) return null;
      try {
        unlinkSync(path);
      } catch {
        // someone else removed it first — retry the exclusive create
      }
    }
  }
  return null;
}
