// Issue #94: `membral sessions --first-import --sources a,b` — the run setup
// starts in the background. Walks the harnesses in the given order, writes
// ~/.membral/first-import.json (temp HOME here) and keeps the import lock fresh.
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
const lockState = vi.hoisted(() => ({ held: false }));
vi.mock("../import-lock.js", () => ({
  acquireImportLock: () => (lockState.held ? null : { release: () => {}, refresh: () => refreshMock() }),
  pidAlive: () => true,
}));
vi.mock("../memory-kick.js", () => ({ kickMemoryExtraction: vi.fn(async () => ({ ok: true })) }));

import { sessionsCommand } from "../commands/sessions.js";
import { readFirstImportProgress } from "../first-import.js";

describe("membral sessions --first-import", () => {
  let home: string;
  const originalHome = process.env.HOME;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "membral-sessions-first-import-"));
    process.env.HOME = home;
    lockState.held = false;
    importSessionsMock.mockReset();
    refreshMock.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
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

  it("with the lock held, imports nothing and leaves the running import's progress alone", async () => {
    lockState.held = true;
    await sessionsCommand.run(["--first-import", "--sources", "claude-code"]);
    expect(importSessionsMock).not.toHaveBeenCalled();
    expect(readFirstImportProgress(join(home, ".membral", "first-import.json"))).toBeNull();
  });

  it("a plain `membral sessions` writes no progress file and passes no onProgress", async () => {
    importSessionsMock.mockResolvedValue({ ok: true, totalImported: 0, totalErrored: 0, totalSessions: 1 });
    await sessionsCommand.run(["--api-key", "lls_test", "--api-url", "https://codehub.example"]);
    for (const c of importSessionsMock.mock.calls)
      expect((c[0] as { onProgress?: unknown }).onProgress).toBeUndefined();
    expect(readFirstImportProgress(join(home, ".membral", "first-import.json"))).toBeNull();
  });
});
