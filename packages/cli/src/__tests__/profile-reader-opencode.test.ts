import { describe, expect, it, vi } from "vitest";

const handle = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../opencode-export.js", () => ({ discoverOpencodeSessions: vi.fn(async () => handle.current) }));

const { readSessionSummaries } = await import("../profile-reader.js");

function oc(id: string, parentId: string | null, created: number) {
  return {
    ref: { source: "opencode", sourceSessionId: id, path: "n/a" },
    raw: JSON.stringify({
      session: {
        id,
        parentId,
        directory: "/home/user/codehub",
        title: "Fix the CodeHub ledger",
        agent: null,
        modelRaw: null,
        timeCreated: created,
        timeUpdated: created + 1000,
        cost: 0,
        tokensInput: 10,
        tokensOutput: 5,
        tokensReasoning: 0,
        tokensCacheRead: 0,
        tokensCacheWrite: 0,
      },
      messages: [
        { id: `${id}-m1`, data: JSON.stringify({ role: "user", time: { created } }) },
        {
          id: `${id}-m2`,
          data: JSON.stringify({
            role: "assistant",
            modelID: "claude-sonnet-4",
            providerID: "anthropic",
            time: { created: created + 500 },
          }),
        },
      ],
      parts: [
        { messageId: `${id}-m1`, data: JSON.stringify({ type: "text", text: "find it" }) },
        { messageId: `${id}-m2`, data: JSON.stringify({ type: "text", text: "found it" }) },
      ],
    }),
  };
}

function handleOf(items: { ref: unknown; raw: string }[], overrides: Record<string, unknown> = {}) {
  return {
    unreadable: false,
    sqliteUnavailable: false,
    sessions: (async function* () {
      yield* items;
    })(),
    skippedCount: () => 0,
    ...overrides,
  };
}

describe("readSessionSummaries — opencode", () => {
  it("counts top-level sessions, folds nested spawns under the top one and drops orphans and bad rows", async () => {
    const t = Date.parse("2026-02-02T09:00:00Z");
    handle.current = handleOf([
      oc("ses_p", null, t),
      oc("ses_c", "ses_p", t + 1000),
      oc("ses_g", "ses_c", t + 2000),
      oc("ses_o", "ses_missing", t + 3000),
      { ref: { source: "opencode", sourceSessionId: "bad", path: "n/a" }, raw: "{" },
    ]);
    const warnings: string[] = [];
    const result = await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/somewhere",
      warn: (m) => warnings.push(m),
    });
    expect(result.sources).toEqual(["opencode"]);
    const [top, ...kids] = result.sessions;
    expect(top.isSubAgent).toBe(false);
    expect(top.subAgentCount).toBe(2);
    expect(top.modelTier).toBe("sonnet");
    expect(kids.map((k) => k.parentId)).toEqual(["ses_p", "ses_p"]);
    // The unparseable row and the orphan add nothing.
    expect(result.sessions).toHaveLength(3);
    expect(warnings).toEqual([]);
  });

  it("skips opencode quietly without node:sqlite and says so when the store is unreadable", async () => {
    handle.current = handleOf([], { sqliteUnavailable: true });
    const quiet: string[] = [];
    await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/x",
      warn: (m) => quiet.push(m),
    });
    expect(quiet).toEqual([]);
    handle.current = handleOf([], { unreadable: true });
    const loud: string[] = [];
    await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/x",
      warn: (m) => loud.push(m),
    });
    expect(loud).toEqual(["skipped opencode: its database could not be read"]);
  });
});
