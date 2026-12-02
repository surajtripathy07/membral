// Issue #94: `membral sessions --first-import --sources a,b` — the run setup
// starts in the background. Walks the harnesses in the given order, writes
// ~/.membral/first-import.json (temp HOME here) and keeps the import lock fresh.
// With the lock held (the sweep setup just loaded), it waits instead of skipping.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Progress = { total: number; done: number; failed: number };
const importSessionsMock = vi.fn();
vi.mock("../import-sessions.js", () => ({
  importSessions: (...a: unknown[]) => importSessionsMock(...a),
  sendHeartbeatPing: vi.fn(async () => true),
  DEFAULT_IMPORT_SOURCES: ["claude-code", "opencode", "codex"],
}));
const refreshMock = vi.fn();
// heldFor: how many more acquire attempts find the lock held (Infinity: never freed).
const lockState = vi.hoisted(() => ({ heldFor: 0, attempts: 0 }));
vi.mock("../import-lock.js", () => ({
  acquireImportLock: () => {
    lockState.attempts++;
    if (lockState.heldFor > 0) {
      lockState.heldFor--;
      return null;
    }
    return { release: () => {}, refresh: () => refreshMock() };
  },
  pidAlive: () => true,
  refreshEvery: () => ({ markActive: () => {}, stop: () => {} }),
  IMPORT_LOCK_STALE_MS: 15 * 60_000,
}));
vi.mock("../memory-kick.js", () => ({ kickMemoryExtraction: vi.fn(async () => ({ ok: true })) }));

import { runSessions, sessionsCommand } from "../commands/sessions.js";
import { readFirstImportProgress, writeFirstImportProgress } from "../first-import.js";

describe("membral sessions --first-import", () => {
  let home: string;
  const originalHome = process.env.HOME;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "membral-sessions-first-import-"));
    process.env.HOME = home;
    lockState.heldFor = 0;
    lockState.attempts = 0;
    process.exitCode = undefined;
    importSessionsMock.mockReset();
    refreshMock.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    process.exitCode = undefined;
    process.env.HOME = originalHome;
    rmSync(home, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("walks --sources in order, writes the summed progress, finishes it, and refreshes the lock per batch", async () => {
    const sizes: Record<string, number> = { codex: 2, "claude-code": 3, opencode: 0 };
    importSessionsMock.mockImplementation(
      async (o: { source: string; onProgress?: (p: Progress) => void; heartbeat?: boolean }) => {
        const total = sizes[o.source];
        o.onProgress?.({ total, done: 0, failed: 0 });
        if (total > 0) o.onProgress?.({ total, done: total, failed: o.source === "claude-code" ? 1 : 0 });
        return { ok: true, totalImported: total, totalErrored: 0, totalSessions: total };
      },
    );

    await sessionsCommand.run([
      "--first-import",
      "--sources",
      "codex,claude-code,opencode",
      "--api-key",
      "lls_test",
      "--api-url",
      "https://codehub.example",
    ]);

    expect(importSessionsMock.mock.calls.map((c) => (c[0] as { source: string }).source)).toEqual([
      "codex",
      "claude-code",
      "opencode",
    ]);
    const progress = readFirstImportProgress(join(home, ".membral", "first-import.json"));
    expect(progress).toMatchObject({ total: 5, done: 5, failed: 1, pid: process.pid });
    expect(typeof progress?.finishedAt).toBe("string");
    expect(refreshMock).toHaveBeenCalledTimes(5);
  });

  const progressPath = () => join(home, ".membral", "first-import.json");
  const okImport = async (o: { onProgress?: (p: Progress) => void }) => {
    o.onProgress?.({ total: 2, done: 0, failed: 0 });
    o.onProgress?.({ total: 2, done: 2, failed: 0 });
    return { ok: true, totalImported: 2, totalErrored: 0, totalSessions: 2 };
  };

  it("with the lock held (the sweep's RunAtLoad run), writes a waiting state, polls, then imports", async () => {
    // Held for the first try and two polls.
    lockState.heldFor = 3;
    importSessionsMock.mockImplementation(okImport);
    const seen: Array<ReturnType<typeof readFirstImportProgress>> = [];
    const sleep = vi.fn(async () => {
      seen.push(readFirstImportProgress(progressPath()));
    });

    await runSessions(["--first-import", "--sources", "claude-code", "--api-key", "lls_test"], {
      lockPollMs: 15_000,
      lockMaxWaitMs: 60 * 60_000,
      sleep,
    });

    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(15_000);
    expect(lockState.attempts).toBe(4);
    for (const p of seen) expect(p).toMatchObject({ waiting: true, total: 0, done: 0, pid: process.pid });
    expect(importSessionsMock).toHaveBeenCalledTimes(1);
    const final = readFirstImportProgress(progressPath());
    expect(final).toMatchObject({ total: 2, done: 2 });
    expect(final?.waiting).toBeUndefined();
    expect(final?.error).toBeUndefined();
    expect(typeof final?.finishedAt).toBe("string");
  });

  it("gives up after the wait cap and records lock-timeout, importing nothing", async () => {
    lockState.heldFor = Number.POSITIVE_INFINITY;
    await runSessions(["--first-import", "--sources", "claude-code"], {
      lockPollMs: 1,
      lockMaxWaitMs: 5,
      sleep: async () => {},
    });
    expect(importSessionsMock).not.toHaveBeenCalled();
    const final = readFirstImportProgress(progressPath());
    expect(final).toMatchObject({ error: "lock-timeout", total: 0, done: 0 });
    expect(typeof final?.finishedAt).toBe("string");
    expect(process.exitCode).toBe(1);
  });

  it("with another first import still running, skips and leaves its progress alone", async () => {
    lockState.heldFor = Number.POSITIVE_INFINITY;
    const running = {
      total: 480,
      done: 120,
      failed: 0,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pid: process.pid + 1,
    };
    writeFirstImportProgress(progressPath(), running);
    const sleep = vi.fn(async () => {});
    await runSessions(["--first-import", "--sources", "claude-code"], { sleep });
    expect(sleep).not.toHaveBeenCalled();
    expect(importSessionsMock).not.toHaveBeenCalled();
    expect(readFirstImportProgress(progressPath())).toEqual(running);
  });

  it("a plain `membral sessions` with the lock held still skips at once and writes nothing", async () => {
    lockState.heldFor = Number.POSITIVE_INFINITY;
    await sessionsCommand.run(["--api-key", "lls_test"]);
    expect(lockState.attempts).toBe(1);
    expect(importSessionsMock).not.toHaveBeenCalled();
    expect(readFirstImportProgress(progressPath())).toBeNull();
  });

  it("records error auth when the key is rejected before any counts are reported", async () => {
    importSessionsMock.mockResolvedValue({
      ok: false,
      totalImported: 0,
      totalErrored: 0,
      totalSessions: 12,
      authRejected: true,
    });
    await sessionsCommand.run(["--first-import", "--sources", "claude-code,codex", "--api-key", "lls_bad"]);
    expect(importSessionsMock).toHaveBeenCalledTimes(1);
    const final = readFirstImportProgress(progressPath());
    expect(final).toMatchObject({ error: "auth", total: 0, done: 0 });
    expect(typeof final?.finishedAt).toBe("string");
  });

  it("records error failed when a harness fails before reporting counts, but not for counted upload failures", async () => {
    importSessionsMock.mockResolvedValueOnce({ ok: false, totalImported: 0, totalErrored: 0, totalSessions: 0 });
    await sessionsCommand.run(["--first-import", "--sources", "claude-code", "--api-key", "lls_test"]);
    expect(readFirstImportProgress(progressPath())).toMatchObject({ error: "failed" });

    importSessionsMock.mockImplementationOnce(async (o: { onProgress?: (p: Progress) => void }) => {
      o.onProgress?.({ total: 3, done: 3, failed: 1 });
      return { ok: false, totalImported: 2, totalErrored: 1, totalSessions: 3 };
    });
    await sessionsCommand.run(["--first-import", "--sources", "claude-code", "--api-key", "lls_test"]);
    const final = readFirstImportProgress(progressPath());
    expect(final).toMatchObject({ total: 3, done: 3, failed: 1 });
    expect(final?.error).toBeUndefined();
  });

  it("a plain `membral sessions` writes no progress file but still refreshes the lock per batch", async () => {
    importSessionsMock.mockImplementation(okImport);
    await sessionsCommand.run(["--api-key", "lls_test", "--api-url", "https://codehub.example"]);
    expect(importSessionsMock).toHaveBeenCalled();
    expect(refreshMock).toHaveBeenCalledTimes(2 * importSessionsMock.mock.calls.length);
    expect(readFirstImportProgress(join(home, ".membral", "first-import.json"))).toBeNull();
  });
});
