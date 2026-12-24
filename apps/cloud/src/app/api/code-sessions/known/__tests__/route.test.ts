import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory code_sessions table. The mocked query honors the route's
// .eq("user_id") and .in("source_session_id") filters, so other-user rows
// are excluded the same way Postgres would exclude them.
interface Row {
  id?: string;
  scripted?: boolean;
  shell_mistakes?: unknown;
  user_id: string;
  source: string;
  source_session_id: string;
  turn_count: number;
  ended_at: string | null;
  content_hash: string;
  open_upload?: boolean | null;
  actions_version?: number | null;
  archived_at?: string | null;
}
let table: Row[] = [];
const inCalls: string[][] = [];
const flagged: { userId?: string; ids: string[] }[] = [];
const filled: { userId: string; id: string; nullOnly: boolean; value: unknown }[] = [];
let failQuery = false;
let failFill = false;

const mockGetUser = vi.fn();
const mockRpc = vi.fn(
  (): Promise<{ data: unknown; error: { message: string } | null }> => Promise.resolve({ data: null, error: null }),
);
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    rpc: mockRpc,
    from: (tableName: string) => {
      if (tableName !== "code_sessions") throw new Error(`unexpected table ${tableName}`);
      const filters: { userId?: string; ids?: string[] } = {};
      const chain = {
        select: () => chain,
        update: (values: Record<string, unknown>) => {
          if (!("shell_mistakes" in values)) expect(values).toEqual({ scripted: true });
          return {
            eq: (_col: string, userId: string) => ({
              eq: (_c: string, id: string) => ({
                is: (col: string, value: unknown) => {
                  if (failFill) return Promise.resolve({ error: { message: "boom" } });
                  const nullOnly = col === "shell_mistakes" && value === null;
                  filled.push({ userId, id, nullOnly, value: values.shell_mistakes });
                  return Promise.resolve({ error: null });
                },
              }),
              in: (_c: string, ids: string[]) => {
                flagged.push({ userId, ids });
                return Promise.resolve({ error: null });
              },
            }),
          };
        },
        eq: (col: string, value: string) => {
          if (col === "user_id") filters.userId = value;
          return chain;
        },
        in: (col: string, values: string[]) => {
          if (col === "source_session_id") filters.ids = values;
          inCalls.push(values);
          if (failQuery) return Promise.resolve({ data: null, error: { message: "boom" } });
          const data = table
            .filter((r) => r.user_id === filters.userId && (filters.ids ?? []).includes(r.source_session_id))
            .map(({ user_id: _u, ...rest }) => rest);
          return Promise.resolve({ data, error: null });
        },
      };
      return chain;
    },
  })),
}));

const mockValidateApiKey = vi.fn();
vi.mock("@/lib/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

import { POST } from "../route";

function makeRequest(body: unknown, token: string | null = "lls_good"): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new NextRequest("http://localhost:3000/api/code-sessions/known", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function probe(id: string, turn_count: number, ended_at: string | null, source = "claude-code") {
  return { source, source_session_id: id, turn_count, ended_at };
}

function row(id: string, turn_count: number, ended_at: string | null, overrides: Partial<Row> = {}): Row {
  return {
    user_id: "user-1",
    source: "claude-code",
    source_session_id: id,
    turn_count,
    ended_at,
    content_hash: "hash",
    ...overrides,
  };
}

describe("POST /api/code-sessions/known", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    table = [];
    inCalls.length = 0;
    flagged.length = 0;
    filled.length = 0;
    failQuery = false;
    failFill = false;
    mockValidateApiKey.mockResolvedValue({
      valid: true,
      userId: "user-1",
      scopeNodeId: null,
      scopeCodeProjectId: null,
    });
  });

  it("returns 401 without auth", async () => {
    const res = await POST(makeRequest({ sessions: [] }, null));
    expect(res.status).toBe(401);
  });

  it("returns 403 for a scoped key, same as the ingest", async () => {
    mockValidateApiKey.mockResolvedValueOnce({
      valid: true,
      userId: "user-1",
      scopeNodeId: null,
      scopeCodeProjectId: "proj-1",
    });
    const res = await POST(makeRequest({ sessions: [probe("a", 1, null)] }));
    expect(res.status).toBe(403);
  });

  it("returns 429 when its own codeSessionsKnown bucket is exhausted", async () => {
    mockRpc.mockResolvedValueOnce({ data: { allowed: false, retry_after: 9, remaining: 0 }, error: null });
    const res = await POST(makeRequest({ sessions: [probe("a", 1, null)] }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("9");
    expect(mockRpc).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ p_key: "codeSessionsKnown:user:user-1", p_limit: 60 }),
    );
  });

  it("never lists a row stamped open_upload, even when turn_count and ended_at match (the closing upload must re-send it)", async () => {
    table = [
      row("open", 4, "2026-02-01T00:05:00Z", { open_upload: true }),
      row("closed", 4, "2026-02-01T00:05:00Z", { open_upload: false }),
    ];
    const res = await POST(
      makeRequest({ sessions: [probe("open", 4, "2026-02-01T00:05:00Z"), probe("closed", 4, "2026-02-01T00:05:00Z")] }),
    );
    expect(await res.json()).toEqual({ known: [1] });
  });

  it("lists an unchanged ARCHIVED session even when the probe carries a newer parser version (migration 141)", async () => {
    table = [
      row("arch", 4, "2026-02-01T00:05:00Z", { actions_version: 1, archived_at: "2026-11-01T00:00:00Z" }),
      row("hot", 4, "2026-02-01T00:05:00Z", { actions_version: 1 }),
      row("arch-changed", 4, "2026-02-01T00:05:00Z", { actions_version: 1, archived_at: "2026-11-01T00:00:00Z" }),
    ];
    const res = await POST(
      makeRequest({
        sessions: [
          { ...probe("arch", 4, "2026-02-01T00:05:00Z"), actions_version: 9 },
          { ...probe("hot", 4, "2026-02-01T00:05:00Z"), actions_version: 9 },
          { ...probe("arch-changed", 6, "2026-02-01T00:09:00Z"), actions_version: 9 },
        ],
      }),
    );
    expect(await res.json()).toEqual({ known: [0] });
  });

  it("lists a session whose turn_count and ended_at (to the second) match the stored row", async () => {
    table = [row("same", 4, "2026-02-01T00:05:00.123+00:00")];
    const res = await POST(makeRequest({ sessions: [probe("same", 4, "2026-02-01T00:05:00.987Z")] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ known: [0] });
  });

  it("flags a stored session the probe reports as scripted, once, and only when it is known", async () => {
    const at = "2026-07-01T10:05:00.000Z";
    table = [
      row("new-flag", 2, at, { id: "id-1", scripted: false }),
      row("already", 2, at, { id: "id-2", scripted: true }),
      row("grew", 2, at, { id: "id-3", scripted: false }),
      row("person", 2, at, { id: "id-4", scripted: false }),
    ];
    const res = await POST(
      makeRequest({
        sessions: [
          { ...probe("new-flag", 2, at), scripted: true },
          { ...probe("already", 2, at), scripted: true },
          { ...probe("grew", 5, at), scripted: true },
          probe("person", 2, at),
        ],
      }),
    );
    expect(await res.json()).toEqual({ known: [0, 1, 3] });
    expect(flagged).toEqual([{ userId: "user-1", ids: ["id-1"] }]);
  });

  describe("shell mistakes", () => {
    const at = "2026-07-01T10:05:00.000Z";
    const mistakes = [{ shape: "rg -gGLOB", count: 2, turnIdx: 3, error: "no matches found: -g*.ts" }];

    it("fills a known session that has none, and leaves a filled, changed or other user's row alone", async () => {
      table = [
        row("empty", 2, at, { id: "id-1", shell_mistakes: null }),
        row("filled", 2, at, { id: "id-2", shell_mistakes: mistakes }),
        row("grew", 2, at, { id: "id-3", shell_mistakes: null }),
        row("theirs", 2, at, { id: "id-4", shell_mistakes: null, user_id: "user-2" }),
        row("clean", 2, at, { id: "id-5", shell_mistakes: null }),
      ];
      const res = await POST(
        makeRequest({
          sessions: [
            { ...probe("empty", 2, at), shell_mistakes: mistakes },
            { ...probe("filled", 2, at), shell_mistakes: mistakes },
            { ...probe("grew", 5, at), shell_mistakes: mistakes },
            { ...probe("theirs", 2, at), shell_mistakes: mistakes },
            probe("clean", 2, at),
          ],
        }),
      );
      expect(await res.json()).toEqual({ known: [0, 1, 4] });
      expect(filled).toEqual([{ userId: "user-1", id: "id-1", nullOnly: true, value: mistakes }]);
    });

    it("still answers when the fill fails", async () => {
      failFill = true;
      table = [row("empty", 2, at, { id: "id-1", shell_mistakes: null })];
      const res = await POST(makeRequest({ sessions: [{ ...probe("empty", 2, at), shell_mistakes: mistakes }] }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ known: [0] });
    });
  });

  it("treats null ended_at on both sides as equal", async () => {
    table = [row("nulls", 0, null)];
    const res = await POST(makeRequest({ sessions: [probe("nulls", 0, null)] }));
    expect(await res.json()).toEqual({ known: [0] });
  });

  it("omits sessions that are missing, grew, ended later, differ in source, or are mid-import", async () => {
    table = [
      row("grown", 3, "2026-02-01T00:05:00+00:00"),
      row("later", 4, "2026-02-01T00:05:00+00:00"),
      row("opencode-only", 4, "2026-02-01T00:05:00+00:00", { source: "opencode" }),
      row("pending", 4, "2026-02-01T00:05:00+00:00", { content_hash: "" }),
      row("match", 4, "2026-02-01T00:05:00+00:00"),
    ];
    const res = await POST(
      makeRequest({
        sessions: [
          probe("missing", 4, "2026-02-01T00:05:00Z"),
          probe("grown", 4, "2026-02-01T00:05:00Z"),
          probe("later", 4, "2026-02-01T00:05:01Z"),
          probe("opencode-only", 4, "2026-02-01T00:05:00Z"),
          probe("pending", 4, "2026-02-01T00:05:00Z"),
          probe("match", 4, "2026-02-01T00:05:00Z"),
        ],
      }),
    );
    expect(await res.json()).toEqual({ known: [5] });
  });

  it("never reports another user's row as known", async () => {
    table = [row("shared-id", 2, "2026-02-01T00:05:00+00:00", { user_id: "user-2" })];
    const res = await POST(makeRequest({ sessions: [probe("shared-id", 2, "2026-02-01T00:05:00Z")] }));
    expect(await res.json()).toEqual({ known: [] });
  });

  it("accepts 500 probes, splitting the id filter to stay under the URL limit", async () => {
    const sessions = Array.from({ length: 500 }, (_, i) =>
      probe(`00000000-0000-0000-0000-${String(i).padStart(12, "0")}:agent-a${i}`, 1, null),
    );
    table = [row(sessions[499].source_session_id, 1, null)];
    const res = await POST(makeRequest({ sessions }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ known: [499] });
    expect(inCalls.length).toBeGreaterThan(1);
    expect(inCalls.flat()).toHaveLength(500);
    for (const chunk of inCalls) expect(chunk.length).toBeLessThanOrEqual(100);
  });

  it("rejects 501 probes with 400", async () => {
    const sessions = Array.from({ length: 501 }, (_, i) => probe(`s-${i}`, 1, null));
    const res = await POST(makeRequest({ sessions }));
    expect(res.status).toBe(400);
    expect(inCalls).toHaveLength(0);
  });

  it("rejects a malformed probe with 400", async () => {
    const res = await POST(makeRequest({ sessions: [{ source: "claude-code", source_session_id: "a" }] }));
    expect(res.status).toBe(400);
  });

  it("returns 500 when the lookup fails, so the CLI falls back to uploading", async () => {
    failQuery = true;
    const res = await POST(makeRequest({ sessions: [probe("a", 1, null)] }));
    expect(res.status).toBe(500);
  });
});
