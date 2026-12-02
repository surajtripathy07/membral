import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeCodeParser } from "../../sessions/claude-code.js";
import { ClaudeCodeTranscriptCounter, type TranscriptCounts } from "../../sessions/claude-code-counts.js";
import type { RawCodeSession } from "../../sessions/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Repo-root harvested transcripts (redacted, fictional names): real Claude Code event shapes.
const HARVEST = join(__dirname, "..", "..", "..", "..", "..", "fixtures", "sessions", "harvest");

function count(raw: string, keepSidechain: boolean): TranscriptCounts {
  const counter = new ClaudeCodeTranscriptCounter({ keepSidechain });
  for (const line of raw.split("\n")) counter.line(line);
  return counter.finish();
}

/** What the counter must agree with: the same numbers read off parseTranscript's RawCodeSession. */
function countsOf(s: RawCodeSession): TranscriptCounts {
  let userPrompts = 0;
  let assistantTurns = 0;
  for (const t of s.turns) {
    if (t.role === "assistant") assistantTurns++;
    else if (t.kind === "prose" && t.nonOwner === undefined) userPrompts++;
  }
  return {
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    model: s.model,
    cwd: s.repo.path,
    turns: s.turns.length,
    userPrompts,
    assistantTurns,
    toolCalls: Object.values(s.toolCounts).reduce((a, b) => a + b, 0),
    filesTouched: s.filesTouched,
    usage: s.usage,
  };
}

const REF = { source: "claude-code" as const, sourceSessionId: "s1", path: "/unused.jsonl" };

function parsedMain(raw: string): TranscriptCounts {
  return countsOf(claudeCodeParser.parse(REF, raw));
}

function parsedSubAgent(raw: string): TranscriptCounts {
  const extras = { subAgents: [{ agentId: "a1", meta: "{}", transcript: raw }] };
  const parent = claudeCodeParser.parse(REF, "", extras);
  const [child] = claudeCodeParser.parseSubAgentSessions?.(parent, extras) ?? [];
  return countsOf(child);
}

function expectSame(raw: string): void {
  expect(count(raw, false)).toEqual(parsedMain(raw));
  expect(count(raw, true)).toEqual(parsedSubAgent(raw));
}

/** Seeded so a failure reproduces. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const USER_STRINGS = [
  "Fix the flaky test please",
  "   ",
  "<command-name>/review</command-name>\n<command-args>https://codehub.example/acme/app/-/merge_requests/12</command-args>",
  "<command-name>/clear</command-name>",
  "<command-message>review</command-message>",
  "<local-command-stdout>ok</local-command-stdout>",
  "<system-reminder>be brief</system-reminder>",
  "<task-notification>done</task-notification>",
  "<bash-stdout>hi</bash-stdout>",
  "<local-command-caveat>Caveat</local-command-caveat>",
  "This session is being continued from a previous conversation that ran out of context.",
  'Look at this <pasted_content id="p1">long log</pasted_content> and fix it',
];

/** One random event line covering the shapes parseTranscript treats differently. */
function randomLine(r: () => number, i: number): string {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const ts = r() < 0.9 ? new Date(Date.UTC(2026, 0, 1) + Math.floor(r() * 1e9)).toISOString() : undefined;
  const base: Record<string, unknown> = {
    timestamp: ts,
    cwd: r() < 0.3 ? pick(["/work/a", "/work/b", ""]) : undefined,
    isSidechain: r() < 0.15 ? true : undefined,
  };
  const roll = r();
  if (roll < 0.05) return "{ not json";
  if (roll < 0.08) return "";
  if (roll < 0.15) return JSON.stringify({ ...base, type: pick(["system", "progress", "attachment", "summary"]) });
  if (roll < 0.5) {
    const blocks = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
      const b = r();
      if (b < 0.35) return { type: "text", text: pick(["Working on it.", "", "  \n ", "Done"]) };
      if (b < 0.55) return { type: "thinking", thinking: pick(["hmm", "", " "]) };
      if (b < 0.9)
        return {
          type: "tool_use",
          id: `toolu_${i}_${Math.floor(r() * 1e6)}`,
          name: pick(["Edit", "Write", "Read", "Bash", "MultiEdit", "", undefined]),
          input: pick([
            { file_path: pick(["/w/a.ts", "/w/b.rb", "/w/README", ""]) },
            { command: "git status" },
            undefined,
          ]),
        };
      return { type: "image" };
    });
    const message: Record<string, unknown> = {
      id: pick(["m1", "m2", "m3", undefined]),
      model: pick(["claude-opus-4-5", "claude-haiku-4-5", "<synthetic>", "", undefined]),
      content: r() < 0.15 ? pick(["plain string reply", ""]) : blocks,
      usage: r() < 0.7 ? { input_tokens: 3, output_tokens: 5, cache_read_input_tokens: 7 } : undefined,
    };
    return JSON.stringify({ ...base, type: "assistant", message: r() < 0.05 ? undefined : message });
  }
  if (roll < 0.95) {
    const content =
      r() < 0.55
        ? pick(USER_STRINGS)
        : [
            { type: "tool_result", tool_use_id: "toolu_x", content: "ok", is_error: r() < 0.2 },
            ...(r() < 0.3 ? [{ type: "text", text: "and also" }] : []),
          ];
    return JSON.stringify({
      ...base,
      type: "user",
      isMeta: r() < 0.1 ? true : undefined,
      isCompactSummary: r() < 0.05 ? true : undefined,
      message: r() < 0.05 ? undefined : { role: "user", content },
    });
  }
  return JSON.stringify({ ...base, type: undefined });
}

/** A line with the wrong type wherever one can go: the counter must agree with parseTranscript, or throw where it throws. */
function malformedLine(r: () => number, i: number): string {
  // biome-ignore lint/suspicious/noExplicitAny: deliberately ill-typed events
  const pick = (xs: any[]): any => xs[Math.floor(r() * xs.length)];
  const odd = () =>
    pick([
      null,
      5,
      "s",
      [],
      [null],
      {},
      true,
      { file_path: 3 },
      { command: ["git"] },
      { edits: [null, { new_string: 3 }] },
    ]);
  if (r() < 0.04) return pick(["null", " null ", "5", '"s"', "[]"]);
  // biome-ignore lint/suspicious/noExplicitAny: deliberately ill-typed events
  const ev: any = {
    timestamp: pick([new Date(1.7e12 + i * 1000).toISOString(), 5, null, undefined]),
    isSidechain: pick([true, undefined, "true"]),
    cwd: pick(["/w", 5, undefined]),
  };
  const kind = r();
  if (kind < 0.45) {
    ev.type = "assistant";
    ev.message = pick([
      null,
      5,
      {
        id: pick(["m1", "m2", 5, undefined]),
        model: pick(["claude-opus-4-5", 5, null]),
        usage: pick([null, 5, { input_tokens: 2 }, { cache_creation: 5 }]),
        content: pick([
          "s",
          null,
          [
            { type: "text", text: pick(["a", 5, null, " "]) },
            {
              type: "tool_use",
              id: pick(["t1", 5, null]),
              name: pick(["Bash", "Write", "MultiEdit", 5, null]),
              input: odd(),
            },
            pick([5, "x", [], { type: 5 }, null]),
          ],
        ]),
      },
    ]);
  } else if (kind < 0.9) {
    ev.type = "user";
    ev.isMeta = pick([true, null, undefined]);
    ev.toolUseResult = pick([null, 5, { type: "create", structuredPatch: 5 }, undefined]);
    ev.message = pick([
      null,
      {
        content: pick([
          "hi",
          "<command-name>/x</command-name>",
          5,
          null,
          [
            {
              type: "tool_result",
              tool_use_id: pick(["t1", 5, null]),
              is_error: pick([true, 5]),
              content: pick([null, 5, "out", [null], [{ type: "text", text: 5 }]]),
            },
            pick([5, "x", { type: 5 }]),
          ],
        ]),
      },
    ]);
  } else ev.type = pick(["system", 5, null]);
  return JSON.stringify(ev);
}

/** Counts both ways and returns which side threw, so a test can say they agree. */
function outcome(raw: string, keepSidechain: boolean): { counted?: TranscriptCounts; parsed?: TranscriptCounts } {
  const out: { counted?: TranscriptCounts; parsed?: TranscriptCounts } = {};
  try {
    out.counted = count(raw, keepSidechain);
  } catch {}
  try {
    out.parsed = keepSidechain ? parsedSubAgent(raw) : parsedMain(raw);
  } catch {}
  return out;
}

describe("ClaudeCodeTranscriptCounter", () => {
  const harvested = existsSync(HARVEST)
    ? readdirSync(HARVEST).filter((d) => existsSync(join(HARVEST, d, "transcript.jsonl")))
    : [];

  it("finds the harvested fixtures", () => {
    expect(harvested.length).toBeGreaterThan(5);
  });

  it.each(harvested)("counts %s exactly as parseTranscript does", (dir) => {
    expectSame(readFileSync(join(HARVEST, dir, "transcript.jsonl"), "utf8"));
    const subDir = join(HARVEST, dir, "subagents");
    if (!existsSync(subDir)) return;
    for (const f of readdirSync(subDir).filter((n) => n.endsWith(".jsonl"))) {
      expectSame(readFileSync(join(subDir, f), "utf8"));
    }
  });

  it("matches parseTranscript on 300 seeded random transcripts", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const raw = Array.from({ length: 5 + Math.floor(r() * 60) }, (_, i) => randomLine(r, i)).join("\n");
      expectSame(raw);
    }
  });

  it("agrees with parseTranscript on malformed events, throwing exactly where it throws", () => {
    let threw = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed);
      const raw = Array.from({ length: 1 + Math.floor(r() * 6) }, (_, i) => malformedLine(r, i)).join("\n");
      for (const keep of [false, true]) {
        const { counted, parsed } = outcome(raw, keep);
        expect(counted === undefined, `seed ${seed}, keepSidechain ${keep}`).toBe(parsed === undefined);
        if (parsed === undefined) threw++;
        else expect(counted).toEqual(parsed);
      }
    }
    expect(threw).toBeGreaterThan(0);
  });

  it("merges a multi-line assistant message into one turn and counts its usage once", () => {
    const line = (content: object[]) =>
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-01-01T00:00:00Z",
        message: { id: "m1", model: "claude-opus-4-5", content, usage: { input_tokens: 10 } },
      });
    const raw = [line([{ type: "text", text: "a" }]), line([{ type: "text", text: "b" }])].join("\n");
    const c = count(raw, false);
    expect(c.assistantTurns).toBe(1);
    expect(c.usage?.inputTokens).toBe(10);
    expectSame(raw);
  });

  it("prices each request at its own model, speed and region, and counts a merged message once", () => {
    const line = (id: string, model: string, usage: object) =>
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-01-01T00:00:00Z",
        message: { id, model, content: [{ type: "text", text: "x" }], usage },
      });
    const raw = [
      line("m1", "claude-opus-4-5", { input_tokens: 1e6, output_tokens: 1e6 }),
      line("m1", "claude-opus-4-5", { input_tokens: 1e6, output_tokens: 1e6 }),
      line("m2", "claude-sonnet-4-6", { input_tokens: 1e6, speed: "standard", inference_geo: "us" }),
      line("m3", "claude-opus-5-5", { output_tokens: 1e6, speed: "fast" }),
      line("m4", "gpt-5", { input_tokens: 500 }),
    ].join("\n");
    const counter = new ClaudeCodeTranscriptCounter({ keepSidechain: false });
    for (const l of raw.split("\n")) counter.line(l);
    const { usd, unpricedTokens } = counter.cost();
    // Opus 4.5 $5 + $25, Sonnet 4.6 in the US $3 x 1.1, Opus 5.5 fast $20 x 2; the gpt-5 request has no list price.
    expect(usd).toBeCloseTo(5 + 25 + 3.3 + 40, 9);
    expect(unpricedTokens).toBe(500);
  });

  it("prices a synthetic message's usage at the model the session was on", () => {
    const line = (id: string, model: string, usage: object) =>
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-01-01T00:00:00Z",
        message: { id, model, content: [{ type: "text", text: "x" }], usage },
      });
    const counter = new ClaudeCodeTranscriptCounter({ keepSidechain: false });
    counter.line(line("m1", "claude-sonnet-4-6", { output_tokens: 1e6 }));
    counter.line(line("m2", "<synthetic>", { input_tokens: 1e6 }));
    expect(counter.cost()).toEqual({ usd: expect.closeTo(15 + 3, 9), unpricedTokens: 0 });
  });

  it("throws where parseTranscript throws, and flags a null line", () => {
    const nullLine = "null";
    expect(() => parsedMain(nullLine)).toThrow();
    const counter = new ClaudeCodeTranscriptCounter({ keepSidechain: true });
    expect(() => counter.line(nullLine)).toThrow();
    expect(counter.sawNullEvent).toBe(true);

    const nullBlock = JSON.stringify({ type: "assistant", message: { id: "m", content: [null] } });
    expect(() => parsedMain(nullBlock)).toThrow();
    const other = new ClaudeCodeTranscriptCounter({ keepSidechain: false });
    expect(() => other.line(nullBlock)).toThrow();
    expect(other.sawNullEvent).toBe(false);
  });
});
