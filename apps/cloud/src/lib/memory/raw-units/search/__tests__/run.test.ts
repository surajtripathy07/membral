// searchRawUnits against a scripted client: the time filter and the hedge of the pools call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/types";
import { MEANING_ONLY_NOTE, POOLS_HEDGE_MS, type RawSearchContext, searchRawUnits } from "../run";

type Reply = { data: unknown; error: { message: string; code?: string } | null };
type Script = { after?: number; reply: Reply };

const TIMED_OUT: Reply = {
  data: null,
  error: { message: "canceling statement due to statement timeout", code: "57014" },
};
const BROKEN: Reply = { data: null, error: { message: "boom" } };

const pools = (id: string, text: string): Reply => ({
  data: [
    {
      pool: "r1",
      id,
      code_session_id: "abcdef12-0000-4000-8000-000000000001",
      code_project_id: null,
      unit: "c700",
      ord: 0,
      turn_idx: null,
      turn_from: 3,
      turn_to: 4,
      parts: [[3, 0, text.length]],
      win: null,
      text,
      similarity: 0.95,
      lex_score: null,
      sem_rank: 1,
      lex_rank: null,
      rrf: 0.03,
      session_time: "2026-10-01T10:00:00Z",
      lex_hits: 0,
      query_lexemes: 0,
      full_text: null,
    },
  ],
  error: null,
});
const FULL = pools("unit-full", "assistant: the import queue retries with backoff after a full match");
const MEANING = pools("unit-meaning", "assistant: the import queue retries with backoff by meaning alone");

function client(full: Script, meaning: Script) {
  const calls: { args: Record<string, unknown>; signal?: AbortSignal }[] = [];
  const rpc = (name: string, args: Record<string, unknown>) => {
    const script: Script =
      name === "memory_raw_pools" ? (args.p_query === "" ? meaning : full) : { reply: { data: [], error: null } };
    const call: (typeof calls)[number] = { args };
    if (name === "memory_raw_pools") calls.push(call);
    const reply = new Promise<Reply>((resolve) => {
      if (script.after) setTimeout(() => resolve(script.reply), script.after);
      else resolve(script.reply);
    });
    return Object.assign(reply, {
      abortSignal: (signal: AbortSignal) => {
        call.signal = signal;
        return reply;
      },
    });
  };
  return { db: { rpc } as unknown as Db, calls };
}

const ctx = (over: Partial<RawSearchContext> = {}): RawSearchContext => ({
  query: "import queue backoff",
  family: "nomic-embed-text",
  limit: 5,
  projectId: null,
  anchors: [],
  records: [],
  cards: [],
  embed: async () => [0.1, 0.2],
  ...over,
});

async function search(full: Script, meaning: Script = { reply: MEANING }, over: Partial<RawSearchContext> = {}) {
  const { db, calls } = client(full, meaning);
  const pending = searchRawUnits(db, "user-1", ctx(over));
  await vi.runAllTimersAsync();
  return { outcome: await pending, calls };
}

describe("searchRawUnits", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends p_since when a time is given", async () => {
    const { calls } = await search({ reply: FULL }, undefined, { sinceIso: "2026-10-01T00:00:00.000Z" });
    expect(calls[0].args.p_since).toBe("2026-10-01T00:00:00.000Z");
  });

  it.each([undefined, null])("omits p_since when the time is %s", async (sinceIso) => {
    const { calls } = await search({ reply: FULL }, undefined, { sinceIso });
    expect(calls[0].args).not.toHaveProperty("p_since");
  });

  it("a full call that returns in time is used alone and leaves no timer", async () => {
    const { db, calls } = client({ reply: FULL }, { reply: MEANING });
    const outcome = await searchRawUnits(db, "user-1", ctx());
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).toHaveLength(1);
    expect(outcome.lines.map((l) => l.members)).toEqual([["unit-full"]]);
    expect(outcome).not.toHaveProperty("note");
  });

  it("a slow full call is overtaken by the meaning-only one, with a note, the same filters, and an abort", async () => {
    const { outcome, calls } = await search({ after: 60_000, reply: FULL }, undefined, {
      sinceIso: "2026-10-01T00:00:00.000Z",
    });
    expect(outcome.lines.map((l) => l.members)).toEqual([["unit-meaning"]]);
    expect(outcome.note).toBe(MEANING_ONLY_NOTE);
    expect(outcome).not.toHaveProperty("reason");
    expect(calls[1].args).toEqual({ ...calls[0].args, p_query: "" });
    expect(calls[0].signal?.aborted).toBe(true);
  });

  it("the embedded store never gets a second call, however slow the first is", async () => {
    vi.stubEnv("MEMBRAL_STORE", "pglite");
    const { db, calls } = client({ after: POOLS_HEDGE_MS * 3, reply: FULL }, { reply: MEANING });
    const out = searchRawUnits(db, "user-1", ctx());
    await vi.advanceTimersByTimeAsync(POOLS_HEDGE_MS * 3);
    expect((await out).lines).toHaveLength(1);
    expect((await out).note).toBeUndefined();
    expect(calls).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it("a full call that lands before the meaning-only one still wins", async () => {
    const { outcome, calls } = await search(
      { after: POOLS_HEDGE_MS + 100, reply: FULL },
      { after: 5_000, reply: MEANING },
    );
    expect(calls).toHaveLength(2);
    expect(outcome.lines.map((l) => l.members)).toEqual([["unit-full"]]);
    expect(outcome).not.toHaveProperty("note");
  });

  it("a statement timeout before the hedge falls back at once", async () => {
    const { db } = client({ reply: TIMED_OUT }, { reply: MEANING });
    const outcome = await searchRawUnits(db, "user-1", ctx());
    expect(outcome.lines.map((l) => l.members)).toEqual([["unit-meaning"]]);
    expect(outcome.note).toBe(MEANING_ONLY_NOTE);
  });

  it("a meaning-only failure leaves the slow full call to finish", async () => {
    const { outcome } = await search({ after: 4_000, reply: FULL }, { reply: BROKEN });
    expect(outcome.lines.map((l) => l.members)).toEqual([["unit-full"]]);
  });

  it("both failing gives no lines and the full call's reason", async () => {
    const { outcome } = await search({ after: 8_000, reply: TIMED_OUT }, { reply: BROKEN });
    expect(outcome).toEqual({
      lines: [],
      reason: "raw search failed: memory_raw_pools failed: canceling statement due to statement timeout",
    });
  });

  it("any other error fails without a second call", async () => {
    const { outcome, calls } = await search({ reply: BROKEN });
    expect(calls).toHaveLength(1);
    expect(outcome).toEqual({ lines: [], reason: "raw search failed: memory_raw_pools failed: boom" });
  });
});
