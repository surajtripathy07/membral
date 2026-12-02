import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isTopTierModel, type RawCodeSession } from "@membral/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extensionOf, modelTierOf, readSessionSummaries, summarizeSession } from "../profile-reader.js";
import { FIXTURE_PROJECT_DIR, FIXTURE_SECRETS, fakeSession, writeFakeSession } from "./fixtures/profile-logs.js";

describe("modelTierOf / extensionOf", () => {
  it("maps model ids to tiers by family name", () => {
    expect(modelTierOf("claude-fable-5")).toBe("fable");
    expect(modelTierOf("anthropic/Claude-Fable-5-20261101")).toBe("fable");
    expect(modelTierOf("claude-opus-4-5")).toBe("opus");
    expect(modelTierOf("anthropic/claude-sonnet-4")).toBe("sonnet");
    expect(modelTierOf("claude-3-5-HAIKU")).toBe("haiku");
    expect(modelTierOf("gpt-5")).toBe("other");
    expect(modelTierOf(undefined)).toBe("other");
  });

  it("marks every Fable or Opus id it files as top tier", () => {
    for (const id of [
      "claude-fable-5",
      "anthropic/Claude-Fable-5-20261101",
      "claude-opus-4-5",
      "claude-opus-4-5-fast",
    ]) {
      expect(["fable", "opus"]).toContain(modelTierOf(id));
      expect(isTopTierModel(id)).toBe(true);
    }
  });

  it("keeps only a short lower-case extension", () => {
    expect(extensionOf("/a/b/Widget.RB")).toBe("rb");
    expect(extensionOf("Makefile")).toBeUndefined();
    expect(extensionOf("/a/b/c.some-very-long-thing")).toBeUndefined();
  });
});

describe("summarizeSession", () => {
  it("counts the owner's prompts, assistant turns, tools, extensions and tokens", () => {
    const session: RawCodeSession = {
      source: "claude-code",
      sourceSessionId: "s1",
      contentHash: "h",
      repo: { path: "/work/demo" },
      startedAt: "2026-01-01T10:00:00Z",
      endedAt: "",
      model: "claude-sonnet-4",
      turns: [
        { idx: 0, role: "user", kind: "prose", text: "do it", ts: "" },
        { idx: 1, role: "user", kind: "prose", text: "summary", ts: "", nonOwner: "compact_summary" },
        { idx: 2, role: "assistant", kind: "prose", ts: "" },
        { idx: 3, role: "assistant", kind: "tool_use", ts: "" },
        { idx: 4, role: "user", kind: "tool_result", ts: "" },
      ],
      filesTouched: ["/work/demo/a.rb", "/work/demo/b.rb", "/work/demo/README"],
      toolCounts: { Edit: 2, Bash: 1 },
      usage: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 },
    };
    const s = summarizeSession(session, { isSubAgent: false, subAgentCount: 2 });
    expect(s).toEqual({
      id: "s1",
      source: "claude-code",
      startedAt: "2026-01-01T10:00:00Z",
      endedAt: undefined,
      modelTier: "sonnet",
      topTier: false,
      isSubAgent: false,
      parentId: undefined,
      userPrompts: 1,
      assistantTurns: 2,
      toolCalls: 3,
      extensions: { rb: 2 },
      tokens: { input: 1, output: 2, cacheRead: 3, cacheCreation: 4 },
      // Sonnet 4 at $3 in, $15 out, $0.30 cache read, $3.75 cache write per million.
      apiCost: { usd: expect.closeTo((1 * 3 + 2 * 15 + 3 * 0.3 + 4 * 3.75) / 1e6, 12), unpricedTokens: 0 },
      subAgentCount: 2,
    });
    expect(JSON.stringify(s)).not.toContain("/work/demo");
  });

  it("treats missing usage as zero tokens", () => {
    const s = summarizeSession(
      {
        source: "opencode",
        sourceSessionId: "x",
        contentHash: "",
        repo: {},
        startedAt: "2026-01-01T00:00:00Z",
        endedAt: "2026-01-01T00:10:00Z",
        turns: [],
        filesTouched: [],
        toolCounts: {},
      },
      { isSubAgent: true, parentId: "p", subAgentCount: 0 },
    );
    expect(s.tokens).toEqual({ input: 0, output: 0, cacheRead: 0, cacheCreation: 0 });
    expect(s.parentId).toBe("p");
    expect(s.endedAt).toBe("2026-01-01T00:10:00Z");
  });
});

describe("readSessionSummaries", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "membral-profile-reader-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("reads a fictional Claude Code session and its sub-agents as counters only", async () => {
    const s = fakeSession({
      start: new Date("2026-03-02T09:00:00Z"),
      prompts: 3,
      subAgents: 2,
      tokensPerMessage: 1000,
    });
    writeFakeSession(root, s);
    const result = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null });
    expect(result.skipped).toBe(0);
    expect(result.sources).toEqual(["claude-code"]);
    const [parent, ...kids] = result.sessions;
    expect(parent.isSubAgent).toBe(false);
    expect(parent.userPrompts).toBe(3);
    expect(parent.subAgentCount).toBe(2);
    expect(parent.modelTier).toBe("opus");
    expect(parent.topTier).toBe(true);
    expect(parent.toolCalls).toBe(3);
    expect(parent.extensions).toEqual({ rb: 2, tsx: 1 });
    // Four assistant messages (three turns plus the closing one), 1000 tokens each.
    expect(parent.tokens.input + parent.tokens.output + parent.tokens.cacheRead + parent.tokens.cacheCreation).toBe(
      4000,
    );
    expect(kids).toHaveLength(2);
    for (const kid of kids) {
      expect(kid.isSubAgent).toBe(true);
      expect(kid.parentId).toBe(parent.id);
      expect(kid.modelTier).toBe("haiku");
      // Each sub-agent is priced on its own model: 1000 tokens split 20/30/850/100 cost $380 per million on Haiku 4.5.
      const kidTokens = kid.tokens.input + kid.tokens.output + kid.tokens.cacheRead + kid.tokens.cacheCreation;
      expect(kid.apiCost?.usd).toBeCloseTo((kidTokens / 1000) * 380e-6, 12);
    }
    // And the parent on Opus 4.5: $1,900 per million for the same split, four messages.
    expect(parent.apiCost).toEqual({ usd: expect.closeTo(4 * 1900e-6, 12), unpricedTokens: 0 });
    const json = JSON.stringify(result.sessions.map(({ id: _id, parentId: _p, ...rest }) => rest));
    for (const secret of FIXTURE_SECRETS) expect(json).not.toContain(secret);
  });

  it("does not count fork sidecars as sub-agents", async () => {
    writeFakeSession(root, fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 3, forks: 2 }));
    writeFakeSession(root, fakeSession({ start: new Date("2026-03-03T09:00:00Z"), subAgents: 1, forks: 1 }));
    const result = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null });
    const parents = result.sessions.filter((s) => !s.isSubAgent);
    const kids = result.sessions.filter((s) => s.isSubAgent);
    expect(parents.map((p) => p.subAgentCount).sort()).toEqual([0, 1]);
    expect(kids).toHaveLength(1);
  });

  it("says how many sub-agent transcripts had no metadata file", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 1 });
    writeFakeSession(root, s);
    writeFileSync(join(root, FIXTURE_PROJECT_DIR, s.id, "subagents", "agent-orphan.jsonl"), "{}\n");
    const warnings: string[] = [];
    const result = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null, warn: (m) => warnings.push(m) });
    expect(result.sessions.filter((x) => x.isSubAgent)).toHaveLength(1);
    expect(warnings).toEqual(["skipped 1 Claude Code sub-agent transcript(s) with no metadata file"]);
  });

  it("does not count sub-agent transcripts with no metadata file under a parent it leaves out", async () => {
    const s = fakeSession({ start: new Date("2026-03-02T09:00:00Z"), subAgents: 1 });
    writeFakeSession(root, s);
    writeFileSync(join(root, FIXTURE_PROJECT_DIR, s.id, "subagents", "agent-orphan.jsonl"), "{}\n");
    writeFileSync(join(root, FIXTURE_PROJECT_DIR, `${s.id}.jsonl`), "not json\n");
    const warnings: string[] = [];
    const result = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null, warn: (m) => warnings.push(m) });
    expect(result.sessions).toEqual([]);
    expect(warnings.filter((w) => w.includes("sub-agent"))).toEqual([]);
  });

  it("returns nothing, without throwing, for a missing root", async () => {
    const result = await readSessionSummaries({ claudeRoot: join(root, "nope"), opencodeRoot: join(root, "none") });
    expect(result).toEqual({ sessions: [], skipped: 0, sources: [] });
  });

  it("skips Membral's own headless runs", async () => {
    // A session whose cwd is a Membral headless run dir is never the person's.
    writeFakeSession(root, fakeSession({ start: new Date("2026-03-02T09:00:00Z") }));
    writeFakeSession(root, fakeSession({ start: new Date("2026-03-03T09:00:00Z"), cwd: "/tmp/membral-claude-abc123" }));
    const result = await readSessionSummaries({ claudeRoot: root, opencodeRoot: null });
    expect(result.sessions).toHaveLength(1);
  });
});
