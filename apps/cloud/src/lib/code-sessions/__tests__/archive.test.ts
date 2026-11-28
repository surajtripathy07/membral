import { createFakeDb } from "@membral/test-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyRecords } from "@/lib/memory/verify";
import {
  ARCHIVE_BUCKET,
  type ArchivedTurn,
  archiveCandidates,
  archiveOldSessionsNightly,
  archiveSession,
  archiveStoragePath,
  decodeArchive,
  encodeArchive,
  graphTurnsFrom,
  loadArchivedTurns,
  sha256Hex,
} from "../archive";
import { archivedTurnsForPage, SESSION_TURNS_DEFAULT_CAP } from "../queries";

const U = "u-1";
const S = "s-1";

function turn(idx: number, over: Partial<ArchivedTurn> = {}): ArchivedTurn {
  return {
    idx,
    role: "assistant",
    kind: "prose",
    text: `turn ${idx}`,
    tool_name: null,
    file_path: null,
    ts: `2026-09-01T10:${String(idx % 60).padStart(2, "0")}:00Z`,
    props: {},
    ...over,
  };
}

/** A memory-flavour fake with a Map-backed Storage bucket and archive_code_session_turns wired to the tables. */
function makeDb(tables: Record<string, Record<string, unknown>[]>) {
  const objects = new Map<string, Buffer>();
  const fake = createFakeDb({
    flavour: "db",
    tables,
    rpc: {
      archive_code_session_turns: (a) => {
        const sessions = fake.tables.code_sessions ?? [];
        const s = sessions.find((r) => r.id === a.p_session_id && r.user_id === a.p_user_id && !r.archived_at);
        if (!s) return { data: null, error: { message: "session not found or already archived" } };
        const turns = fake.tables.code_session_turns ?? [];
        const mine = turns.filter((t) => t.session_id === a.p_session_id);
        if (mine.length !== a.p_turn_count) return { data: null, error: { message: "turn count changed" } };
        fake.tables.code_session_archives = fake.tables.code_session_archives ?? [];
        fake.tables.code_session_archives.push({
          session_id: a.p_session_id,
          user_id: a.p_user_id,
          storage_path: a.p_storage_path,
          turn_count: a.p_turn_count,
          bytes: a.p_bytes,
          sha256: a.p_sha256,
          graph_turns: a.p_graph_turns,
        });
        s.archived_at = "2026-11-28T00:00:00Z";
        fake.tables.code_session_turns = turns.filter((t) => t.session_id !== a.p_session_id);
        return { data: mine.length, error: null };
      },
    },
  });
  const client = fake.client as Record<string, unknown>;
  client.storage = {
    from: (bucket: string) => ({
      upload: async (path: string, body: Buffer) => {
        objects.set(`${bucket}/${path}`, Buffer.from(body));
        return { data: { path }, error: null };
      },
      download: async (path: string) => {
        const b = objects.get(`${bucket}/${path}`);
        if (!b) return { data: null, error: { message: "Object not found" } };
        return { data: new Blob([new Uint8Array(b)]), error: null };
      },
    }),
  };
  return { fake, client: client as never, objects };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("encodeArchive / decodeArchive", () => {
  it("round-trips every column, oldest turn first", async () => {
    const turns = [turn(2, { props: { toolUseId: "t2" } }), turn(0), turn(1, { text: null })];
    const { body, sha256, bytes } = encodeArchive(S, turns);
    expect(bytes).toBe(body.length);
    expect(sha256).toBe(await sha256Hex(body));
    const back = await decodeArchive(body, S);
    expect(back.map((t) => t.idx)).toEqual([0, 1, 2]);
    expect(back[2].props).toEqual({ toolUseId: "t2" });
    expect(back[1].text).toBeNull();
  });

  it("refuses an object written for another session", async () => {
    const { body } = encodeArchive(S, [turn(0)]);
    await expect(decodeArchive(body, "other")).rejects.toThrow(/another session/);
  });
});

describe("graphTurnsFrom", () => {
  it("keeps tool_use rows and only the props the code graph reads", () => {
    const g = graphTurnsFrom([
      turn(0),
      turn(1, {
        kind: "tool_use",
        tool_name: "Edit",
        file_path: "/repo/a.ts",
        props: { editHunks: 2, resultType: "update", toolUseId: "x", inputDigest: "big" },
      }),
      turn(2, { kind: "tool_use", tool_name: "mcp", props: { mcpServer: "gh", mcpTool: "pr" } }),
    ]);
    expect(g).toEqual([
      { tool_name: "Edit", file_path: "/repo/a.ts", props: { editHunks: 2, resultType: "update" } },
      { tool_name: "mcp", file_path: null, props: { mcpServer: "gh", mcpTool: "pr" } },
    ]);
  });
});

describe("archiveSession", () => {
  function seed() {
    return makeDb({
      code_sessions: [{ id: S, user_id: U, archived_at: null }],
      code_session_turns: [
        { user_id: U, session_id: S, ...turn(0, { role: "user", text: "please keep the retry budget at three" }) },
        { user_id: U, session_id: S, ...turn(1, { text: "the fix lands in a follow-up commit after review" }) },
        { user_id: U, session_id: S, ...turn(2, { kind: "tool_use", tool_name: "Edit", file_path: "/r/a.ts" }) },
        { user_id: "u-2", session_id: "s-2", ...turn(0) },
      ],
      session_memories: [
        {
          id: "m1",
          user_id: U,
          code_session_id: S,
          turn_idx: 1,
          turn_role: "assistant",
          kind: "decision",
          text: "The fix lands in a follow-up commit after review.",
          quote: "the fix lands in a follow-up commit after review",
          ref: null,
          verified: false,
          extraction_pass: null,
        },
      ],
    });
  }

  it("uploads, stores the memory verdict, then moves the turns out in one call", async () => {
    const { fake, client, objects } = seed();
    const r = await archiveSession(client, U, S);
    expect(r).toMatchObject({ sessionId: S, turns: 3, memoriesUpdated: 1 });
    expect(objects.has(`${ARCHIVE_BUCKET}/${archiveStoragePath(U, S)}`)).toBe(true);
    expect(fake.tables.session_memories[0].verified).toBe(true);
    expect(fake.tables.code_session_turns.map((t) => t.session_id)).toEqual(["s-2"]);
    expect(fake.tables.code_session_archives[0].graph_turns).toEqual([
      { tool_name: "Edit", file_path: "/r/a.ts", props: {} },
    ]);

    const loaded = await loadArchivedTurns(client, U, S);
    expect(loaded?.map((t) => t.idx)).toEqual([0, 1, 2]);
  });

  it("leaves the turns in place when the upload fails", async () => {
    const { fake, client } = seed();
    (client as { storage: unknown }).storage = {
      from: () => ({
        upload: async () => ({ data: null, error: { message: "quota" } }),
        download: async () => ({ data: null, error: { message: "nope" } }),
      }),
    };
    await expect(archiveSession(client, U, S)).rejects.toThrow(/upload failed/);
    expect(fake.tables.code_session_turns).toHaveLength(4);
    expect(fake.tables.code_sessions[0].archived_at).toBeNull();
  });

  it("loadArchivedTurns refuses an object whose checksum changed", async () => {
    const { client, objects } = seed();
    await archiveSession(client, U, S);
    objects.set(`${ARCHIVE_BUCKET}/${archiveStoragePath(U, S)}`, encodeArchive(S, [turn(0)]).body);
    await expect(loadArchivedTurns(client, U, S)).rejects.toThrow(/checksum/);
  });

  it("loadArchivedTurns is null for a session that is not archived", async () => {
    const { client } = seed();
    expect(await loadArchivedTurns(client, U, S)).toBeNull();
  });
});

describe("verifyRecords on an archived session", () => {
  it("serves the stored verdict without reading the (empty) session", async () => {
    const { client } = makeDb({
      code_sessions: [{ id: S, user_id: U, archived_at: "2026-11-01T00:00:00Z" }],
      code_session_turns: [],
    });
    const base = { code_session_id: S, turn_idx: 4, kind: "decision" as const, text: "x", quote: "x", ref: null };
    const stats = { targeted: 0, full_session: 0, turns_read: 0 };
    const out = await verifyRecords(
      client,
      [
        { id: "a", ...base, stored_verified: true },
        { id: "b", ...base, stored_verified: false },
      ],
      0,
      stats,
    );
    expect(out.get("a")).toMatchObject({ verified: true, turn_idx: 4 });
    expect(out.get("b")).toMatchObject({ verified: false });
    expect(stats).toEqual({ targeted: 0, full_session: 0, turns_read: 0, archived: 2 });
  });

  it("still fails a record whose session is not archived and has no turns", async () => {
    const { client } = makeDb({ code_sessions: [{ id: S, user_id: U, archived_at: null }], code_session_turns: [] });
    const out = await verifyRecords(client, [
      {
        id: "a",
        code_session_id: S,
        turn_idx: 0,
        kind: "decision",
        text: "x",
        quote: "x",
        ref: null,
        stored_verified: true,
      },
    ]);
    expect(out.get("a")?.verified).toBe(false);
  });
});

describe("archiveCandidates / archiveOldSessionsNightly", () => {
  const now = Date.parse("2026-11-28T00:00:00Z");
  const old = "2026-09-01T00:00:00Z";
  const recent = "2026-11-20T00:00:00Z";
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    user_id: U,
    archived_at: null,
    content_hash: "h",
    turn_count: 3,
    summary: "did things",
    parent_source_session_id: null,
    started_at: old,
    ended_at: old,
    ...over,
  });

  it("picks only sessions whose last activity is past the cutoff", async () => {
    const { client } = makeDb({
      code_sessions: [
        row("old"),
        row("ended-recently", { ended_at: recent }),
        row("started-recently", { started_at: recent, ended_at: recent }),
        row("already", { archived_at: old }),
        row("pending", { content_hash: "" }),
        row("empty", { turn_count: 0 }),
      ],
    });
    const cutoff = new Date(now - 30 * 86_400_000).toISOString();
    const ids = (await archiveCandidates(client, cutoff, 50)).map((r) => r.id);
    expect(ids).toEqual(["old"]);
  });

  it("does nothing unless MEMBRAL_ARCHIVE_TURNS is on", async () => {
    const { fake, client } = makeDb({ code_sessions: [row("old")], code_session_turns: [] });
    const s = await archiveOldSessionsNightly(client, { deadlineMs: Date.now() + 60_000, now });
    expect(s).toMatchObject({ enabled: false, archived: 0 });
    expect(fake.oplog.length).toBe(0);
  });

  it("archives candidates when on, and counts a failure without stopping", async () => {
    vi.stubEnv("MEMBRAL_ARCHIVE_TURNS", "1");
    vi.stubEnv("MEMBRAL_LOCAL", "");
    const { fake, client } = makeDb({
      code_sessions: [row("a"), row("b")],
      code_session_turns: [{ user_id: U, session_id: "a", ...turn(0) }],
    });
    // "b" claims 3 turns in code_sessions but holds none here; it archives as an empty transcript.
    fake.tables.code_session_turns.push({ user_id: U, session_id: "b", ...turn(0) });
    fake.rpcHandlers.archive_code_session_turns = (
      (orig) => (a: Record<string, unknown>) =>
        a.p_session_id === "b" ? { data: null, error: { message: "turn count changed" } } : orig(a)
    )(fake.rpcHandlers.archive_code_session_turns);
    const s = await archiveOldSessionsNightly(client, { deadlineMs: Date.now() + 60_000, now });
    expect(s).toMatchObject({ enabled: true, archived: 1, failed: 1, turns: 1 });
    expect(fake.tables.code_session_turns.map((t) => t.session_id)).toEqual(["b"]);
  });
});

describe("archivedTurnsForPage", () => {
  const all = [
    ...Array.from({ length: 10 }, (_, i) => turn(i * 2, { role: "user", kind: "prose" })),
    ...Array.from({ length: 600 }, (_, i) => turn(100 + i, { kind: "tool_use", tool_name: "Read" })),
  ];

  it("default load keeps every user prose turn and caps the activity", () => {
    const p = archivedTurnsForPage(all as never, all.length, false, null);
    expect(p.turns.length).toBe(SESSION_TURNS_DEFAULT_CAP);
    expect(p.turns.filter((t) => t.role === "user")).toHaveLength(10);
    expect(p.truncated).toBe(true);
  });

  it("show-all returns everything under the ceiling", () => {
    const p = archivedTurnsForPage(all as never, all.length, true, null);
    expect(p.turns.length).toBe(all.length);
    expect(p.truncated).toBe(false);
  });

  it("a ?turn=N load returns a window around N", () => {
    const p = archivedTurnsForPage(all as never, all.length, false, 300);
    expect(p.window).toBeDefined();
    expect(p.turns.some((t) => t.idx === 300)).toBe(true);
    expect(p.turns.every((t) => t.idx >= (p.window?.from ?? 0) && t.idx <= (p.window?.to ?? 0))).toBe(true);
  });
});

describe("archive-format stays client-safe", () => {
  it("imports nothing from node:", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(fileURLToPath(new URL("../archive-format.ts", import.meta.url)), "utf8");
    expect(src).not.toMatch(/from "node:/);
  });
});
