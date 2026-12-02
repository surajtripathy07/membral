// Issue #94 — setup's background first import: the progress file, the
// `membral status` line, harness ordering and the detached spawn. Every test
// uses a temp HOME, never the real ~/.membral.
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFirstImportProgress,
  defaultFirstImportLogPath,
  type FirstImportProgress,
  firstImportRunning,
  firstImportStatusLine,
  oneShotInvocation,
  orderSourcesByRecency,
  readFirstImportProgress,
  spawnFirstImport,
  waitForImportLock,
  writeFirstImportProgress,
} from "../first-import.js";
import type { HarnessProject } from "../harness-scan.js";
import { IMPORT_LOCK_MAX_IDLE_MS, IMPORT_LOCK_REFRESH_MS, IMPORT_LOCK_STALE_MS } from "../import-lock.js";

const BASE: FirstImportProgress = {
  total: 480,
  done: 120,
  failed: 0,
  startedAt: "2026-11-30T10:00:00.000Z",
  updatedAt: "2026-11-30T10:05:00.000Z",
  pid: 4242,
};
const alive = () => true;
const dead = () => false;
// One minute after BASE.updatedAt: a fresh progress file.
const NOW = Date.parse("2026-11-30T10:06:00.000Z");

describe("firstImportStatusLine", () => {
  it("is absent with no progress file", () => {
    expect(firstImportStatusLine(null, alive, NOW)).toBeNull();
  });

  it("says still running while the pid is alive and the file is fresh", () => {
    expect(firstImportStatusLine(BASE, alive, NOW)).toBe("First import: 120 of 480 sessions, still running");
  });

  it("says stopped when the file is older than the lock's stale window, even if the pid is alive (reused pid)", () => {
    const stale = Date.parse(BASE.updatedAt) + IMPORT_LOCK_STALE_MS + 1000;
    expect(firstImportStatusLine(BASE, alive, stale)).toBe(
      "First import: stopped at 120 of 480; run `membral sessions` to finish",
    );
    expect(firstImportRunning(BASE, alive, stale)).toBe(false);
    expect(firstImportRunning(BASE, alive, NOW)).toBe(true);
    expect(firstImportRunning({ ...BASE, updatedAt: "garbage" }, alive, NOW)).toBe(false);
  });

  it("says waiting while it waits for the lock, and stopped once that wait goes stale", () => {
    const waiting = { ...BASE, total: 0, done: 0, waiting: true };
    expect(firstImportStatusLine(waiting, alive, NOW)).toBe("First import: waiting for another import to finish");
    expect(firstImportStatusLine(waiting, dead, NOW)).toBe(
      "First import: stopped at 0 of 0; run `membral sessions` to finish",
    );
  });

  it("names the reason when it ended without importing", () => {
    const ended = { ...BASE, total: 0, done: 0, finishedAt: "2026-11-30T10:06:00.000Z" };
    expect(firstImportStatusLine({ ...ended, error: "auth" }, dead, NOW)).toBe(
      "First import: couldn't sign in (the API key was rejected); run `membral login`, then `membral sessions`",
    );
    expect(firstImportStatusLine({ ...ended, error: "lock-timeout" }, dead, NOW)).toBe(
      "First import: gave up waiting for another import to finish; run `membral sessions`",
    );
    expect(firstImportStatusLine({ ...ended, error: "failed" }, dead, NOW)).toBe(
      "First import: ended with an error (see ~/.membral/logs/first-import.log); run `membral sessions`",
    );
  });

  it("says done once finished", () => {
    const done = { ...BASE, done: 480, finishedAt: "2026-11-30T14:00:00.000Z" };
    expect(firstImportStatusLine(done, dead, NOW)).toBe("First import: done, 480 sessions");
    expect(firstImportStatusLine({ ...done, failed: 3 }, dead, NOW)).toBe(
      "First import: done, 480 sessions (3 failed)",
    );
  });

  it("says stopped when the pid is gone without finishing, or it finished short", () => {
    const stopped = "First import: stopped at 120 of 480; run `membral sessions` to finish";
    expect(firstImportStatusLine(BASE, dead, NOW)).toBe(stopped);
    expect(firstImportStatusLine({ ...BASE, finishedAt: "2026-11-30T10:06:00.000Z" }, dead, NOW)).toBe(stopped);
  });
});

describe("first-import progress file", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "membral-first-import-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("round-trips, leaves no temp file behind, and reads a missing or corrupt file as null", () => {
    const path = join(dir, ".membral", "first-import.json");
    expect(readFirstImportProgress(path)).toBeNull();
    writeFirstImportProgress(path, BASE);
    expect(readFirstImportProgress(path)).toEqual(BASE);
    expect(readdirSync(join(dir, ".membral"))).toEqual(["first-import.json"]);
    writeFileSync(path, "not json");
    expect(readFirstImportProgress(path)).toBeNull();
  });

  it("reads waiting and error back, and an unknown error as failed (never as done)", () => {
    const path = join(dir, "first-import.json");
    writeFirstImportProgress(path, { ...BASE, waiting: true });
    expect(readFirstImportProgress(path)).toEqual({ ...BASE, waiting: true });
    writeFileSync(path, JSON.stringify({ ...BASE, finishedAt: BASE.updatedAt, error: "from-the-future" }));
    expect(readFirstImportProgress(path)?.error).toBe("failed");
  });

  it("writes a waiting state, re-stamps updatedAt on every poll, and clears it on start", () => {
    const path = join(dir, "first-import.json");
    let t = Date.parse("2026-11-30T10:00:00.000Z");
    const now = () => new Date(t);
    const progress = createFirstImportProgress({ path, pid: 777, now, waiting: true });
    expect(readFirstImportProgress(path)).toMatchObject({ total: 0, done: 0, waiting: true });
    t += 15_000;
    progress.poll();
    expect(readFirstImportProgress(path)).toMatchObject({ waiting: true, updatedAt: "2026-11-30T10:00:15.000Z" });
    progress.start();
    expect(readFirstImportProgress(path)?.waiting).toBeUndefined();
    progress.update({ total: 10, done: 0, failed: 0 });
    expect(readFirstImportProgress(path)?.waiting).toBeUndefined();
    progress.finish();
  });

  it("re-stamps updatedAt while the run makes no progress, so 20 quiet minutes still read as running", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const path = join(dir, "first-import.json");
      const start = Date.parse("2026-11-30T10:00:00.000Z");
      let t = start;
      const progress = createFirstImportProgress({ path, pid: 777, now: () => new Date(t) });
      progress.update({ total: 50, done: 3, failed: 0 });
      for (let i = 0; i < 20; i++) {
        t += IMPORT_LOCK_REFRESH_MS;
        vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
      }
      expect(t - start).toBeGreaterThan(IMPORT_LOCK_STALE_MS);
      const quiet = readFirstImportProgress(path);
      expect(quiet).toMatchObject({ done: 3, updatedAt: new Date(t).toISOString() });
      expect(firstImportRunning(quiet!, alive, t)).toBe(true);
      expect(firstImportStatusLine(quiet, alive, t)).toBe("First import: 3 of 50 sessions, still running");
      progress.finish();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps re-stamping for 3 hours while an update comes every 30 minutes", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const path = join(dir, "first-import.json");
      let t = Date.parse("2026-11-30T10:00:00.000Z");
      const progress = createFirstImportProgress({ path, pid: 777, now: () => new Date(t) });
      for (let minute = 1; minute <= 180; minute++) {
        t += IMPORT_LOCK_REFRESH_MS;
        vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
        if (minute % 30 === 0) progress.update({ total: 50, done: minute / 30, failed: 0 });
        expect(readFirstImportProgress(path)?.updatedAt).toBe(new Date(t).toISOString());
      }
      progress.finish();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops re-stamping an hour after the last update, so a stuck run reads as stopped", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const path = join(dir, "first-import.json");
      const start = Date.parse("2026-11-30T10:00:00.000Z");
      let t = start;
      const progress = createFirstImportProgress({ path, pid: 777, now: () => new Date(t) });
      progress.update({ total: 50, done: 3, failed: 0 });
      for (let i = 0; i < 90; i++) {
        t += IMPORT_LOCK_REFRESH_MS;
        vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
      }
      const stuck = readFirstImportProgress(path);
      expect(stuck?.updatedAt).toBe(new Date(start + IMPORT_LOCK_MAX_IDLE_MS).toISOString());
      expect(firstImportRunning(stuck!, alive, t)).toBe(false);
      progress.finish();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("finish(error) records the reason, and drops the waiting flag", () => {
    const path = join(dir, "first-import.json");
    const progress = createFirstImportProgress({ path, pid: 777, waiting: true });
    progress.finish("lock-timeout");
    const final = readFirstImportProgress(path);
    expect(final).toMatchObject({ total: 0, done: 0, error: "lock-timeout" });
    expect(final?.waiting).toBeUndefined();
    expect(typeof final?.finishedAt).toBe("string");
  });

  it("adds each harness's counts to the ones before it, and stamps finishedAt at the end", () => {
    const path = join(dir, "first-import.json");
    let t = Date.parse("2026-11-30T10:00:00.000Z");
    const now = () => {
      t += 1000;
      return new Date(t);
    };
    const progress = createFirstImportProgress({ path, pid: 777, now });
    expect(readFirstImportProgress(path)).toMatchObject({ total: 0, done: 0, pid: 777 });
    expect(readFirstImportProgress(path)?.finishedAt).toBeUndefined();

    progress.update({ total: 300, done: 0, failed: 0 });
    progress.update({ total: 300, done: 300, failed: 2 });
    progress.endSource();
    progress.update({ total: 180, done: 60, failed: 0 });
    expect(readFirstImportProgress(path)).toMatchObject({ total: 480, done: 360, failed: 2 });
    expect(firstImportStatusLine(readFirstImportProgress(path), alive, t)).toBe(
      "First import: 360 of 480 sessions, still running",
    );

    progress.update({ total: 180, done: 180, failed: 0 });
    progress.endSource();
    progress.finish();
    const final = readFirstImportProgress(path);
    expect(final).toMatchObject({ total: 480, done: 480, failed: 2, startedAt: "2026-11-30T10:00:01.000Z" });
    expect(typeof final?.finishedAt).toBe("string");
  });
});

describe("waitForImportLock", () => {
  const lock = { release: () => {} };

  it("polls every pollMs until the lock is free, calling onPoll before each wait", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const acquire = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce(null).mockReturnValueOnce(lock);
    const onPoll = vi.fn();
    const got = await waitForImportLock({
      acquire,
      onPoll,
      pollMs: 15_000,
      maxWaitMs: 60_000,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    expect(got).toBe(lock);
    expect(acquire).toHaveBeenCalledTimes(3);
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([15_000, 15_000]);
  });

  it("returns null once maxWaitMs has passed, without sleeping past the deadline", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const acquire = vi.fn(() => null);
    const got = await waitForImportLock({
      acquire,
      pollMs: 15_000,
      maxWaitMs: 40_000,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    expect(got).toBeNull();
    expect(sleeps).toEqual([15_000, 15_000, 10_000]);
    expect(acquire).toHaveBeenCalledTimes(4);
  });
});

describe("orderSourcesByRecency", () => {
  const project = (harness: HarnessProject["harness"], lastActiveAt: string | null): HarnessProject => ({
    harness,
    projectPath: `/home/dev/${harness}`,
    displayName: harness,
    sessions: 1,
    lastActiveAt,
    importable: true,
  });

  it("puts the harness with the newest session first and keeps the default order for the rest", () => {
    const sources = ["claude-code", "opencode", "copilot-cli", "codex", "agy"];
    const scanned = [
      project("claude-code", "2026-11-01T00:00:00.000Z"),
      project("claude-code", "2026-11-20T00:00:00.000Z"),
      project("codex", "2026-11-29T00:00:00.000Z"),
      project("opencode", null),
    ];
    expect(orderSourcesByRecency(sources, scanned)).toEqual(["codex", "claude-code", "opencode", "copilot-cli", "agy"]);
    expect(orderSourcesByRecency(sources, [])).toEqual(sources);
  });
});

describe("spawnFirstImport", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "membral-first-import-home-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  function fakeChild(pid: number | undefined) {
    const child = Object.assign(new EventEmitter(), { pid, unref: vi.fn() });
    return child;
  }

  it("spawns `sessions --first-import` detached, logs to ~/.membral/logs, passes the key by env, and unrefs", () => {
    const child = fakeChild(5150);
    const spawn = vi.fn(() => child);
    const r = spawnFirstImport({
      apiUrl: "https://codehub.example",
      apiKey: "lls_secret",
      apiKeySource: "credentials",
      sources: ["codex", "claude-code"],
      invocation: { argv: ["/usr/bin/node", "/opt/membral/dist/index.js"] },
      home,
      spawn: spawn as never,
    });

    expect(r).toEqual({ ok: true, pid: 5150, logPath: defaultFirstImportLogPath(home) });
    expect(existsSync(defaultFirstImportLogPath(home))).toBe(true);
    expect(readFileSync(defaultFirstImportLogPath(home), "utf8")).toContain("first import started");
    const [command, args, options] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { detached: boolean; stdio: unknown[]; env: NodeJS.ProcessEnv },
    ];
    expect(command).toBe("/usr/bin/node");
    expect(args).toEqual([
      "/opt/membral/dist/index.js",
      "sessions",
      "--first-import",
      "--sources",
      "codex,claude-code",
    ]);
    expect(args.join(" ")).not.toContain("lls_secret");
    expect(options.detached).toBe(true);
    expect(options.stdio[0]).toBe("ignore");
    expect(typeof options.stdio[1]).toBe("number");
    expect(options.env.MEMBRAL_API_KEY).toBe("lls_secret");
    expect(options.env.MEMBRAL_KEY_FROM_SETUP).toBe("credentials");
    expect(options.env.MEMBRAL_API_URL).toBe("https://codehub.example");
    expect(child.unref).toHaveBeenCalledTimes(1);
  });

  it("returns ok:false (and survives the later error event) when the process could not start", () => {
    const child = fakeChild(undefined);
    const r = spawnFirstImport({
      apiUrl: "https://codehub.example",
      apiKey: "lls_secret",
      apiKeySource: "flag",
      sources: ["claude-code"],
      invocation: { argv: ["membral"] },
      home,
      spawn: vi.fn(() => child) as never,
    });
    expect(r).toEqual({ ok: false, error: "could not start membral" });
    expect(() => child.emit("error", new Error("spawn membral ENOENT"))).not.toThrow();
  });
});

describe("oneShotInvocation", () => {
  it("keeps an absolute node + entry invocation as it is", () => {
    const hooks = { argv: ["/usr/bin/node", "/home/u/.membral/cli/index.js"] };
    expect(oneShotInvocation(hooks, { execPath: "/usr/bin/node", entryPath: "/tmp/_npx/x/index.js" })).toBe(hooks);
  });

  it("replaces the bare `membral` fallback with this node and this entry file (Windows, npx)", () => {
    const hooks = { argv: ["membral"], fallbackWarning: "w", stableInstallError: "e" };
    expect(
      oneShotInvocation(hooks, {
        execPath: "C:\\Program Files\\nodejs\\node.exe",
        entryPath: "C:\\npm\\_npx\\1\\index.js",
      }),
    ).toEqual({
      argv: ["C:\\Program Files\\nodejs\\node.exe", "C:\\npm\\_npx\\1\\index.js"],
    });
  });

  it("keeps the fallback when it cannot tell which file is running", () => {
    const hooks = { argv: ["membral"] };
    expect(oneShotInvocation(hooks, { execPath: "/usr/bin/node" })).toBe(hooks);
  });
});
