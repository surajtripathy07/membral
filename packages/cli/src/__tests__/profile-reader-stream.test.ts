// The streaming Claude Code read in profile-reader must give the same summaries as reading each
// transcript whole and parsing it into turns, which is what it replaced. `legacyRead` below is that
// replaced path, kept here as the reference.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  claudeCodeParser,
  isMembralHeadlessRunDir,
  type ParseExtras,
  type RawCodeSession,
  type SessionSummary,
} from "@membral/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSessionSummaries, summarizeSession } from "../profile-reader.js";
import { readSubAgentFiles } from "../subagents.js";
import { FIXTURE_PROJECT_DIR, fakeSession, writeFakeSession } from "./fixtures/profile-logs.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HARVEST = join(__dirname, "..", "..", "..", "..", "fixtures", "sessions", "harvest");

async function legacyRead(root: string): Promise<{ sessions: SessionSummary[]; skipped: number }> {
  const sessions: SessionSummary[] = [];
  let skipped = 0;
  for (const ref of await claudeCodeParser.detect(root)) {
    let parent: RawCodeSession;
    let extras: ParseExtras | undefined;
    try {
      const raw = await readFile(ref.path, "utf8");
      const subAgents = ref.subAgentsDir ? await readSubAgentFiles(ref.subAgentsDir) : [];
      extras = subAgents.length > 0 ? { subAgents } : undefined;
      parent = claudeCodeParser.parse(ref, raw, extras);
    } catch {
      skipped++;
      continue;
    }
    if (!parent.startedAt || parent.turns.length === 0 || isMembralHeadlessRunDir(parent.repo.path)) continue;
    const top = summarizeSession(parent, { isSubAgent: false, subAgentCount: 0 });
    sessions.push(top);
    let children: RawCodeSession[] = [];
    try {
      children = claudeCodeParser.parseSubAgentSessions?.(parent, extras) ?? [];
    } catch {
      skipped++;
    }
    for (const child of children) {
      if (!child.startedAt || child.subAgent?.isFork === true) continue;
      top.subAgentCount++;
      sessions.push(summarizeSession(child, { isSubAgent: true, parentId: parent.sourceSessionId, subAgentCount: 0 }));
    }
  }
  return { sessions, skipped };
}

describe("readSessionSummaries streaming read", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "membral-profile-stream-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function expectSameAsLegacy(): Promise<SessionSummary[]> {
    const legacy = await legacyRead(root);
    // The streaming read prices each request and the whole-file parse prices the session's sum. They differ by
    // design on a session that mixes models or uses fast mode, US-only inference or Haiku 5.5's long prompts; on
    // these one-model, standard sessions the dollars agree up to the order of the additions.
    const withoutCost = (sessions: SessionSummary[]) => sessions.map(({ apiCost: _, ...s }) => s);
    for (const concurrency of [1, 3]) {
      const now = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null, concurrency });
      expect(withoutCost(now.sessions)).toEqual(withoutCost(legacy.sessions));
      now.sessions.forEach((s, i) => {
        expect(s.apiCost?.unpricedTokens).toBe(legacy.sessions[i].apiCost?.unpricedTokens);
        expect(s.apiCost?.usd).toBeCloseTo(legacy.sessions[i].apiCost?.usd ?? Number.NaN, 9);
      });
      expect(now.skipped).toBe(legacy.skipped);
    }
    return legacy.sessions;
  }

  it("matches the whole-file parse on the harvested transcripts, sub-agents included", async () => {
    for (const dir of readdirSync(HARVEST).filter((d) => existsSync(join(HARVEST, d, "transcript.jsonl")))) {
      const project = join(root, `-work-${dir}`);
      mkdirSync(project, { recursive: true });
      const id = `00000000-0000-4000-8000-${dir.length.toString().padStart(12, "0")}`;
      cpSync(join(HARVEST, dir, "transcript.jsonl"), join(project, `${id}.jsonl`));
      if (existsSync(join(HARVEST, dir, "subagents"))) {
        cpSync(join(HARVEST, dir, "subagents"), join(project, id, "subagents"), { recursive: true });
      }
    }
    const sessions = await expectSameAsLegacy();
    expect(sessions.filter((s) => s.isSubAgent).length).toBeGreaterThan(0);
  });

  it("matches it on generated sessions with sub-agents, forks, workflows and odd sidecars", async () => {
    const at = (d: number) => new Date(Date.UTC(2026, 2, d, 9));
    writeFakeSession(root, fakeSession({ start: at(1), subAgents: 3, forks: 1 }));
    writeFakeSession(root, fakeSession({ start: at(2), prompts: 0, files: [] }));
    writeFakeSession(root, fakeSession({ start: at(3), cwd: "/tmp/membral-claude-xyz" }));

    const missing = fakeSession({ start: at(4), subAgents: 2 });
    writeFakeSession(root, missing);
    const missingDir = join(root, FIXTURE_PROJECT_DIR, missing.id, "subagents");
    const [firstTranscript] = readdirSync(missingDir).filter((f) => f.endsWith(".jsonl"));
    rmSync(join(missingDir, firstTranscript));
    writeFileSync(join(missingDir, "agent-orphan.jsonl"), "{}\n");

    const workflow = fakeSession({ start: at(5), subAgents: 1 });
    writeFakeSession(root, workflow);
    const subDir = join(root, FIXTURE_PROJECT_DIR, workflow.id, "subagents");
    const wf = join(subDir, "workflows", "wf_1");
    mkdirSync(wf, { recursive: true });
    for (const f of readdirSync(subDir).filter((n) => n.startsWith("agent-"))) {
      // One spawn under a fresh id, and one repeating an id the top level already has (kept once).
      cpSync(join(subDir, f), join(wf, f.replace("agent-a", "agent-w")));
      cpSync(join(subDir, f), join(wf, f));
    }

    writeFileSync(join(root, FIXTURE_PROJECT_DIR, "00000000-0000-4000-8000-0000000000bb.jsonl"), "not json\n");
    writeFileSync(join(root, FIXTURE_PROJECT_DIR, "00000000-0000-4000-8000-0000000000cc.jsonl"), "");
    await expectSameAsLegacy();
  });

  it("skips the parent when a sub-agent transcript has a null line, as parse() does", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 1 });
    writeFakeSession(root, s);
    const dir = join(root, FIXTURE_PROJECT_DIR, s.id, "subagents");
    const [t] = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    writeFileSync(join(dir, t), "null\n");
    const sessions = await expectSameAsLegacy();
    expect(sessions).toEqual([]);
  });

  it("keeps the parent without sub-agents when one sub-agent fails to parse, as parseSubAgentSessions does", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 2 });
    writeFakeSession(root, s);
    const dir = join(root, FIXTURE_PROJECT_DIR, s.id, "subagents");
    const [t] = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    writeFileSync(
      join(dir, t),
      `${JSON.stringify({ type: "assistant", timestamp: "2026-03-02T09:01:00Z", message: { id: "m", content: [null] } })}\n`,
    );
    const sessions = await expectSameAsLegacy();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].subAgentCount).toBe(0);
  });

  it("passes over a sub-agent whose transcript is a directory, as the whole-file read does", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 2 });
    writeFakeSession(root, s);
    const dir = join(root, FIXTURE_PROJECT_DIR, s.id, "subagents");
    const [t] = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    rmSync(join(dir, t));
    mkdirSync(join(dir, t));
    const sessions = await expectSameAsLegacy();
    expect(sessions.filter((x) => x.isSubAgent)).toHaveLength(1);
  });

  it("gives the same summaries when the progress sink throws", async () => {
    writeFakeSession(root, fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 2 }));
    const legacy = await legacyRead(root);
    const now = await readSessionSummaries({
      claudeRoot: root,
      opencodeRoot: null,
      progress: {
        claudeRead: () => {
          throw new Error("sink broke");
        },
      },
    });
    expect(now.sessions).toEqual(legacy.sessions);
    expect(now.skipped).toBe(legacy.skipped);
  });

  it("still skips the parent when a sub-agent fails to parse before a later null line", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 1 });
    writeFakeSession(root, s);
    const dir = join(root, FIXTURE_PROJECT_DIR, s.id, "subagents");
    const [t] = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    writeFileSync(
      join(dir, t),
      `${JSON.stringify({ type: "assistant", timestamp: "2026-03-02T09:01:00Z", message: { id: "m", content: [null] } })}\nnull\n`,
    );
    const sessions = await expectSameAsLegacy();
    expect(sessions).toEqual([]);
  });

  it("leaves out transcripts last written before writtenSinceMs, unread, and says how many", async () => {
    const old = fakeSession({ start: new Date("2026-01-05T09:00:00Z"), subAgents: 1 });
    const recent = fakeSession({ start: new Date("2026-03-05T09:00:00Z") });
    writeFakeSession(root, old);
    writeFakeSession(root, recent);
    const oldPath = join(root, FIXTURE_PROJECT_DIR, `${old.id}.jsonl`);
    const written = new Date("2026-01-05T10:00:00Z");
    utimesSync(oldPath, written, written);

    const found: Array<{ sessions: number; bytes: number; leftOutByDate: number }> = [];
    const result = await readSessionSummaries({
      claudeRoot: root,
      opencodeRoot: null,
      writtenSinceMs: Date.parse("2026-02-01T00:00:00Z"),
      progress: { claudeFound: (i) => found.push(i) },
    });
    expect(result.sessions.map((s) => s.id)).toEqual([recent.id]);
    expect(found).toEqual([
      {
        sessions: 1,
        bytes: statSync(join(root, FIXTURE_PROJECT_DIR, `${recent.id}.jsonl`)).size,
        leftOutByDate: 1,
      },
    ]);
  });

  it("reports progress that rises to the planned totals, sub-agent bytes included", async () => {
    for (let d = 1; d <= 5; d++)
      writeFakeSession(root, fakeSession({ start: new Date(Date.UTC(2026, 2, d, 9)), subAgents: d % 2 }));
    writeFileSync(join(root, FIXTURE_PROJECT_DIR, "00000000-0000-4000-8000-0000000000dd.jsonl"), "not json\n");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (e.name.endsWith(".jsonl") && !e.name.startsWith("agent-orphan")) files.push(join(dir, e.name));
      }
    };
    walk(root);
    const totalBytes = files.reduce((sum, f) => sum + statSync(f).size, 0);

    let found: { sessions: number; bytes: number } | undefined;
    const reads: Array<{ sessions: number; bytes: number }> = [];
    const done: Array<{ harness: string; topLevel: number; subAgents: number }> = [];
    await readSessionSummaries({
      claudeRoot: root,
      opencodeRoot: null,
      progress: {
        claudeFound: (i) => (found = i),
        claudeRead: (i) => reads.push(i),
        done: (i) => done.push(i),
      },
    });
    expect(found).toEqual({ sessions: 6, bytes: totalBytes, leftOutByDate: 0 });
    for (let i = 1; i < reads.length; i++) {
      expect(reads[i].bytes).toBeGreaterThanOrEqual(reads[i - 1].bytes);
      expect(reads[i].sessions).toBeGreaterThanOrEqual(reads[i - 1].sessions);
    }
    expect(reads.at(-1)).toEqual({ sessions: 6, bytes: totalBytes });
    expect(done).toEqual([{ harness: "claude-code", topLevel: 5, subAgents: 3 }]);
  });
});
