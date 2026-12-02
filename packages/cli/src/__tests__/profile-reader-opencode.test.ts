import { describe, expect, it, vi } from "vitest";

const handle = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../opencode-export.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../opencode-export.js")>()),
  discoverOpencodeSessions: vi.fn(async () => handle.current),
}));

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

  it("counts an opencode session it cannot parse as skipped", async () => {
    handle.current = handleOf([
      oc("ses_p", null, Date.parse("2026-02-02T09:00:00Z")),
      { ref: { source: "opencode", sourceSessionId: "corrupt", path: "n/a" }, raw: '{"session":null}' },
    ]);
    const warnings: string[] = [];
    const result = await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/somewhere",
      warn: (m) => warnings.push(m),
    });
    expect(result.sessions).toHaveLength(1);
    expect(result.skipped).toBe(1);
    expect(warnings).toEqual(["skipped 1 opencode session(s) that could not be read"]);
  });

  it("says opencode needs Node 22.13+ or 23.4+ without node:sqlite, and when the store is unreadable", async () => {
    handle.current = handleOf([], { sqliteUnavailable: true });
    const noSqlite: string[] = [];
    await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/x",
      warn: (m) => noSqlite.push(m),
    });
    expect(noSqlite).toEqual(["skipped opencode: reading its sessions needs Node 22.13+ or 23.4+"]);
    handle.current = handleOf([], { unreadable: true });
    const loud: string[] = [];
    await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/x",
      warn: (m) => loud.push(m),
    });
    expect(loud).toEqual(["skipped opencode: its database could not be read"]);
  });

  it("counts the store's own warnings without passing on their text", async () => {
    const { discoverOpencodeSessions } = await import("../opencode-export.js");
    vi.mocked(discoverOpencodeSessions).mockImplementationOnce(async (_root, onWarn) => {
      onWarn?.("failed to read sub-agent sessions for ses_secret at /home/user/codehub");
      onWarn?.("skipping malformed opencode session row: CodeHub");
      return handleOf([oc("ses_p", null, Date.parse("2026-02-02T09:00:00Z"))]) as never;
    });
    const warnings: string[] = [];
    const result = await readSessionSummaries({
      claudeRoot: "/nonexistent-profile-root",
      opencodeRoot: "/x",
      warn: (m) => warnings.push(m),
    });
    expect(result.sessions).toHaveLength(1);
    expect(warnings).toEqual(["opencode gave 2 warning(s) reading its store; some sessions may be missing"]);
  });
});
