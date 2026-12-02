// ~/.membral/import.lock — every test uses a temp path, never the real ~/.membral.
import { execFile as execFileCb } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acquireImportLock,
  IMPORT_LOCK_MAX_IDLE_MS,
  IMPORT_LOCK_REFRESH_MS,
  IMPORT_LOCK_STALE_MS,
} from "../import-lock.js";

describe("acquireImportLock", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "membral-lock-"));
    path = join(dir, "import.lock");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes pid + started_at, refuses a second holder, and releases", () => {
    const lock = acquireImportLock({ path });
    expect(lock).not.toBeNull();
    const body = JSON.parse(readFileSync(path, "utf8"));
    expect(body.pid).toBe(process.pid);
    expect(Number.isNaN(Date.parse(body.started_at))).toBe(false);
    expect(acquireImportLock({ path })).toBeNull();
    lock?.release();
    expect(existsSync(path)).toBe(false);
  });

  it("takes over a lock whose pid is dead", () => {
    writeFileSync(path, JSON.stringify({ pid: 2 ** 22 + 12345, started_at: new Date().toISOString() }));
    const lock = acquireImportLock({ path });
    expect(lock).not.toBeNull();
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(process.pid);
    lock?.release();
  });

  it("takes over a lock older than 15 minutes even when its pid is alive", () => {
    const old = new Date(Date.now() - IMPORT_LOCK_STALE_MS - 1000).toISOString();
    writeFileSync(path, JSON.stringify({ pid: process.pid, started_at: old }));
    expect(acquireImportLock({ path })).not.toBeNull();
  });

  it("refresh re-stamps started_at so a long run is not taken over as stale", () => {
    let t = Date.parse("2026-11-30T10:00:00.000Z");
    const lock = acquireImportLock({ path, now: () => t });
    t += IMPORT_LOCK_STALE_MS + 60_000;
    lock?.refresh?.();
    expect(JSON.parse(readFileSync(path, "utf8")).started_at).toBe(new Date(t).toISOString());
    expect(acquireImportLock({ path, now: () => t })).toBeNull();
    lock?.release();
  });

  it("re-stamps itself while held, so a live holder past 15 minutes is not taken over", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let t = Date.parse("2026-11-30T10:00:00.000Z");
      const lock = acquireImportLock({ path, now: () => t });
      for (let i = 0; i < 20; i++) {
        t += IMPORT_LOCK_REFRESH_MS;
        vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
      }
      expect(t - Date.parse("2026-11-30T10:00:00.000Z")).toBeGreaterThan(IMPORT_LOCK_STALE_MS);
      expect(JSON.parse(readFileSync(path, "utf8")).started_at).toBe(new Date(t).toISOString());
      expect(acquireImportLock({ path, now: () => t })).toBeNull();
      lock?.release();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps re-stamping for 3 hours while the holder reports progress every 30 minutes", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let t = Date.parse("2026-11-30T10:00:00.000Z");
      const lock = acquireImportLock({ path, now: () => t });
      for (let minute = 1; minute <= 180; minute++) {
        t += IMPORT_LOCK_REFRESH_MS;
        vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
        if (minute % 30 === 0) lock?.refresh?.();
        expect(acquireImportLock({ path, now: () => t })).toBeNull();
      }
      lock?.release();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops re-stamping an hour after the last progress, so a stuck holder is taken over 15 minutes later", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const start = Date.parse("2026-11-30T10:00:00.000Z");
      let t = start;
      const lock = acquireImportLock({ path, now: () => t });
      const advanceTo = (ms: number) => {
        while (t < ms) {
          t += IMPORT_LOCK_REFRESH_MS;
          vi.advanceTimersByTime(IMPORT_LOCK_REFRESH_MS);
        }
      };
      advanceTo(start + IMPORT_LOCK_MAX_IDLE_MS + 5 * IMPORT_LOCK_REFRESH_MS);
      expect(JSON.parse(readFileSync(path, "utf8")).started_at).toBe(
        new Date(start + IMPORT_LOCK_MAX_IDLE_MS).toISOString(),
      );
      advanceTo(start + IMPORT_LOCK_MAX_IDLE_MS + IMPORT_LOCK_STALE_MS);
      expect(acquireImportLock({ path, now: () => t })).toBeNull();
      advanceTo(start + IMPORT_LOCK_MAX_IDLE_MS + IMPORT_LOCK_STALE_MS + IMPORT_LOCK_REFRESH_MS);
      const takeover = acquireImportLock({ path, now: () => t });
      expect(takeover).not.toBeNull();
      takeover?.release();
      lock?.release();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refresh replaces the lock atomically (temp file + rename, never an in-place truncate)", () => {
    const lock = acquireImportLock({ path });
    const before = statSync(path).ino;
    lock?.refresh?.();
    // A rename swaps in a new file; an in-place write would keep the inode and
    // leave a moment where a concurrent reader sees an empty lock.
    expect(statSync(path).ino).not.toBe(before);
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(process.pid);
    expect(readdirSync(dir)).toEqual(["import.lock"]);
    lock?.release();
  });

  it("takes over a corrupt lock file", () => {
    writeFileSync(path, "not json");
    expect(acquireImportLock({ path })).not.toBeNull();
  });
});

describe("membral sessions with the import lock held (built CLI, temp HOME)", () => {
  const CLI_BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist/index.js");

  it("exits 0 with 'another import is running' and uploads nothing", async () => {
    const home = mkdtempSync(join(tmpdir(), "membral-lock-home-"));
    try {
      mkdirSync(join(home, ".membral"), { recursive: true });
      writeFileSync(
        join(home, ".membral", "import.lock"),
        JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }),
      );
      const env = { ...process.env, HOME: home, MEMBRAL_API_URL: "http://127.0.0.1:9" };
      delete env.MEMBRAL_API_KEY;
      const { stdout } = await promisify(execFileCb)(
        process.execPath,
        [CLI_BIN, "sessions", "--source", "claude-code", "--root", home],
        { env, timeout: 10_000 },
      );
      expect(stdout).toContain("another import is running");
      expect(stdout).not.toContain("Scanning");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
