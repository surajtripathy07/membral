// Migration 141: every reader that falls back to the Storage archive when a session's turns have left Postgres.
// loadArchivedTurns itself (download, checksum, decode) is covered in archive.test.ts; here it is stubbed so each test
// pins the fallback branch: when it runs, what it is asked for, and how its turns reach the caller.
import { createFakeDb, makeMemoryFakeSupabase } from "@membral/test-kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ArchivedTurn } from "../archive-format";

const loadArchivedTurns = vi.hoisted(() => vi.fn());
vi.mock("@/lib/code-sessions/archive-format", async (orig) => ({
  ...(await orig<typeof import("../archive-format")>()),
  loadArchivedTurns,
}));

import { getCodeSession } from "@/lib/mcp/code-tools";
import { sessionSummary } from "@/lib/memory/summary";
import { getCodeSessionDetail, getSessionToolUseIndex } from "../queries";

const U = "user-1";
const S = "sess-1";
const ARCHIVED_AT = "2026-11-01T00:00:00Z";

function turn(idx: number, over: Partial<ArchivedTurn> = {}): ArchivedTurn {
  return {
    idx,
    role: "assistant",
    kind: "prose",
    text: `turn ${idx}`,
    tool_name: null,
    file_path: null,
    ts: "2026-09-10T00:00:00Z",
    props: {},
    ...over,
  };
}

const ARCHIVED_TURNS: ArchivedTurn[] = [
  turn(0, { role: "user", text: "please wire up auth" }),
  turn(1, { kind: "tool_use", tool_name: "Edit", file_path: "src/auth.ts", props: { toolUseId: "toolu_1" } }),
  turn(2, { text: "use JWT" }),
];

function sessionRow(over: Record<string, unknown> = {}) {
  return {
    id: S,
    user_id: U,
    code_project_id: "proj-a",
    title: null,
    summary: null,
    git_branch: "main",
    model: "claude-sonnet-5",
    started_at: "2026-09-10T00:00:00Z",
    ended_at: "2026-09-10T01:00:00Z",
    duration_seconds: 3600,
    turn_count: 3,
    user_turn_count: 1,
    tool_count: 1,
    files_touched: ["src/auth.ts"],
    source: "claude-code",
    source_session_id: "src-1",
    parent_source_session_id: null,
    props: {},
    archived_at: ARCHIVED_AT,
    ...over,
  };
}

beforeEach(() => {
  loadArchivedTurns.mockReset();
  loadArchivedTurns.mockResolvedValue(ARCHIVED_TURNS);
});

describe("getCodeSession (get_code_session, memory_get windows)", () => {
  function db(detail: Record<string, unknown>) {
    return createFakeDb({
      flavour: "db",
      tables: {},
      rpc: { code_session_detail: () => ({ data: detail, error: null }) },
    }).client as never;
  }
  const detail = (turns: unknown[], turn_count: number) => ({
    ...sessionRow(),
    cwd: null,
    turns,
    turn_count,
    parent_session_id: null,
    sub_agents: [],
    sub_agents_total: 0,
  });

  it("serves an archived session's turns from the archive when the RPC returns none", async () => {
    const out = await getCodeSession(db(detail([], 3)), U, S);
    expect(loadArchivedTurns).toHaveBeenCalledWith(expect.anything(), U, S);
    expect(out?.turns.map((t) => t.idx)).toEqual([0, 1, 2]);
    expect(out?.turns[1]).toMatchObject({ kind: "tool_use", tool_name: "Edit", file_path: "src/auth.ts" });
    // The title fallback reads the first user prose turn, which only the archive has.
    expect(out?.title).toContain("please wire up auth");
  });

  it("does not touch the archive when the RPC returned turns", async () => {
    const live = [{ idx: 0, role: "user", kind: "prose", text: "hi", tool_name: null, file_path: null, ts: null }];
    const out = await getCodeSession(db(detail(live, 1)), U, S);
    expect(loadArchivedTurns).not.toHaveBeenCalled();
    expect(out?.turns).toHaveLength(1);
  });

  it("does not touch the archive for a session with no turns at all", async () => {
    await getCodeSession(db(detail([], 0)), U, S);
    expect(loadArchivedTurns).not.toHaveBeenCalled();
  });
});

describe("getCodeSessionDetail (session page)", () => {
  it("serves an archived session's turns from the archive", async () => {
    const fake = createFakeDb({
      flavour: "db",
      tables: { code_sessions: [sessionRow()], code_session_turns: [], code_projects: [] },
    });
    const out = await getCodeSessionDetail(fake.client as never, U, S, false);
    expect(loadArchivedTurns).toHaveBeenCalledWith(expect.anything(), U, S);
    expect(out?.turns.map((t) => t.idx)).toEqual([0, 1, 2]);
    expect(out?.turnsTotal).toBe(3);
    expect(out?.truncated).toBe(false);
  });

  it("windows an archived session around a deep-linked turn", async () => {
    const fake = createFakeDb({
      flavour: "db",
      tables: { code_sessions: [sessionRow()], code_session_turns: [], code_projects: [] },
    });
    const out = await getCodeSessionDetail(fake.client as never, U, S, false, 1);
    expect(out?.window).toBeDefined();
    expect(out?.turns.some((t) => t.idx === 1)).toBe(true);
  });

  it("reads Postgres, not the archive, for a session that is not archived", async () => {
    const fake = createFakeDb({
      flavour: "db",
      tables: {
        code_sessions: [sessionRow({ archived_at: null, turn_count: 1 })],
        code_session_turns: [{ user_id: U, session_id: S, ...turn(0, { text: "live turn" }) }],
        code_projects: [],
      },
    });
    const out = await getCodeSessionDetail(fake.client as never, U, S, false);
    expect(loadArchivedTurns).not.toHaveBeenCalled();
    expect(out?.turns.map((t) => t.text)).toEqual(["live turn"]);
  });
});

describe("getSessionToolUseIndex (sub-agent spawn join)", () => {
  it("reads tool_use ids from the archive when Postgres has no tool_use rows", async () => {
    const fake = createFakeDb({ flavour: "db", tables: { code_session_turns: [] } });
    expect(await getSessionToolUseIndex(fake.client as never, U, S)).toEqual([{ idx: 1, toolUseId: "toolu_1" }]);
    expect(loadArchivedTurns).toHaveBeenCalledWith(expect.anything(), U, S);
  });

  it("is empty when the session has no tool_use rows and is not archived", async () => {
    loadArchivedTurns.mockResolvedValue(null);
    const fake = createFakeDb({ flavour: "db", tables: { code_session_turns: [] } });
    expect(await getSessionToolUseIndex(fake.client as never, U, S)).toEqual([]);
  });

  it("does not touch the archive when Postgres has tool_use rows", async () => {
    const fake = createFakeDb({
      flavour: "db",
      tables: {
        code_session_turns: [
          { user_id: U, session_id: S, ...turn(4, { kind: "tool_use", props: { toolUseId: "toolu_live" } }) },
        ],
      },
    });
    expect(await getSessionToolUseIndex(fake.client as never, U, S)).toEqual([{ idx: 4, toolUseId: "toolu_live" }]);
    expect(loadArchivedTurns).not.toHaveBeenCalled();
  });
});

describe("sessionSummary (session_summary files per thread)", () => {
  function memory(over: Record<string, unknown>) {
    return {
      user_id: U,
      code_session_id: S,
      code_project_id: "proj-a",
      agent_id: null,
      source: "hook",
      kind: "decision",
      text: "use JWT",
      quote: "use JWT",
      turn_idx: 2,
      turn_role: "assistant",
      ref: null,
      ref_kind: null,
      branch: "main",
      head_sha: null,
      thread: "wire up auth",
      paths: [],
      verified: true,
      durable: true,
      observed_durable: false,
      recurrence_count: 1,
      scope: "project",
      confidence: 0.5,
      supersedes: null,
      retired_at: null,
      chat_conversation_id: null,
      created_at: "2026-09-10T00:10:00Z",
      ...over,
    };
  }

  it("takes a thread's files from the archive when the session's turns are archived", async () => {
    const supabase = makeMemoryFakeSupabase({
      code_sessions: [sessionRow()],
      code_projects: [],
      session_memories: [memory({ id: "m1", turn_idx: 0, quote: "please wire up auth" }), memory({ id: "m2" })],
      code_session_turns: [],
    });
    const out = await sessionSummary(supabase, U, null, { session_id: S });
    expect(loadArchivedTurns).toHaveBeenCalledWith(expect.anything(), U, S);
    const thread = out?.journey.find((j) => j.thread === "wire up auth");
    expect(thread?.turn_range).toEqual([0, 2]);
    expect(thread?.files_touched).toEqual(["src/auth.ts"]);
  });

  it("does not touch the archive for a session that is not archived", async () => {
    const supabase = makeMemoryFakeSupabase({
      code_sessions: [sessionRow({ archived_at: null })],
      code_projects: [],
      session_memories: [memory({ id: "m1" })],
      code_session_turns: [],
    });
    await sessionSummary(supabase, U, null, { session_id: S });
    expect(loadArchivedTurns).not.toHaveBeenCalled();
  });
});
