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
  firstImportStatusLine,
  orderSourcesByRecency,
  readFirstImportProgress,
  spawnFirstImport,
  writeFirstImportProgress,
} from "../first-import.js";
import type { HarnessProject } from "../harness-scan.js";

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

describe("firstImportStatusLine", () => {
  it("is absent with no progress file", () => {
    expect(firstImportStatusLine(null, alive)).toBeNull();
  });

  it("says still running while the pid is alive", () => {
    expect(firstImportStatusLine(BASE, alive)).toBe("First import: 120 of 480 sessions, still running");
  });

  it("says done once finished", () => {
    const done = { ...BASE, done: 480, finishedAt: "2026-11-30T14:00:00.000Z" };
    expect(firstImportStatusLine(done, dead)).toBe("First import: done, 480 sessions");
    expect(firstImportStatusLine({ ...done, failed: 3 }, dead)).toBe("First import: done, 480 sessions (3 failed)");
  });

  it("says stopped when the pid is gone without finishing, or it finished short", () => {
    const stopped = "First import: stopped at 120 of 480; run `membral sessions` to finish";
    expect(firstImportStatusLine(BASE, dead)).toBe(stopped);
    expect(firstImportStatusLine({ ...BASE, finishedAt: "2026-11-30T10:06:00.000Z" }, dead)).toBe(stopped);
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
    expect(firstImportStatusLine(readFirstImportProgress(path), alive)).toBe(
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
    expect(options.env.MEMBRAL_API_URL).toBe("https://codehub.example");
    expect(child.unref).toHaveBeenCalledTimes(1);
  });

  it("returns ok:false (and survives the later error event) when the process could not start", () => {
    const child = fakeChild(undefined);
    const r = spawnFirstImport({
      apiUrl: "https://codehub.example",
      apiKey: "lls_secret",
      sources: ["claude-code"],
      invocation: { argv: ["membral"] },
      home,
      spawn: vi.fn(() => child) as never,
    });
    expect(r).toEqual({ ok: false, error: "could not start membral" });
    expect(() => child.emit("error", new Error("spawn membral ENOENT"))).not.toThrow();
  });
});
