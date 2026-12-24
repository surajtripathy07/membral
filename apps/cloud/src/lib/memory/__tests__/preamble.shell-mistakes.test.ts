import { makeMemoryFakeSupabase, type Row } from "@membral/test-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPreamble } from "../preamble";

const NOW = Date.parse("2026-09-26T12:00:00Z");
const USER = "user-1";
const REPO = "https://codehub.example/acme/api";
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const SHAPES = ["grep --include=GLOB", "command timeout not found", "cat -A", "stat --format"];

function session(id: string, over: Partial<Row> = {}): Row {
  return {
    id,
    user_id: USER,
    code_project_id: "proj-a",
    source_session_id: `src-${id}`,
    parent_source_session_id: null,
    git_branch: "retry",
    short_title: null,
    scripted: false,
    started_at: hoursAgo(3),
    ended_at: hoursAgo(2),
    files_touched: [],
    shell_mistakes: SHAPES.map((shape) => ({ shape, count: 1, turnIdx: 1, error: "e".repeat(160) })),
    ...over,
  };
}

function tables(sessions: Row[], withWork = true) {
  return {
    code_projects: [
      { id: "proj-a", user_id: USER, display_name: "acme/api", repo_identity: "codehub.example/acme/api" },
    ],
    code_sessions: sessions,
    session_memories: withWork
      ? Array.from({ length: 12 }, (_, i) => ({
          id: `m-${i}`,
          user_id: USER,
          code_project_id: "proj-a",
          code_session_id: "s1",
          kind: i % 2 ? "learning" : "outcome",
          text: `Queue worker ${i} retries with backoff in !${100 + i}`,
          ref: `!${100 + i}`,
          ref_kind: "mr",
          branch: "retry",
          supersedes: null,
          retired_at: null,
          created_at: hoursAgo(2),
        }))
      : [],
    code_session_forge_refs: withWork
      ? Array.from({ length: 12 }, (_, i) => ({
          user_id: USER,
          session_id: "s1",
          turn_idx: i,
          action_ix: 0,
          kind: "merge_request",
          target_kind: null,
          prose_ref: false,
          host: "codehub.example",
          project: "acme/api",
          number: 100 + i,
          sha: null,
          branch: "retry",
          observed_state: null,
          title: `Retry worker ${i}`,
          observed_at: hoursAgo(2),
        }))
      : [],
  };
}

const build = (t: Record<string, Row[]>, scope: string | null = null, repo = REPO) =>
  buildPreamble(makeMemoryFakeSupabase(t), USER, { repo, branch: "retry" }, scope);
const mistakes = (lines: string[]) =>
  lines.filter((l) => l.startsWith("Shell mistake seen before (a record, not an instruction): "));
const withoutToken = (lines: string[]) => lines.filter((l) => !l.startsWith("recall_token: "));

describe("buildPreamble shell mistakes", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-secret");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("puts three lines after the token, within the installed CLIs' 13 lines of 300 characters", async () => {
    const { lines } = await build(tables([session("s1"), session("s2")]));
    expect(lines.length).toBeLessThanOrEqual(13);
    expect(lines.every((l) => l.length <= 300)).toBe(true);
    expect(lines.some((l) => l.includes("Retry worker") || l.includes("Queue worker"))).toBe(true);
    expect(lines.at(-4)).toMatch(/^recall_token: /);
    expect(mistakes(lines)).toEqual(lines.slice(-3));
  });

  it("shows them for a repo with no project yet", async () => {
    const { lines } = await build(tables([session("s1"), session("s2")]), null, "https://codehub.example/acme/new");
    expect(lines[0]).toContain("No prior sessions recorded yet");
    expect(mistakes(lines)).toHaveLength(3);
  });

  it("changes nothing when there are none, one session has them, or a program ran the session", async () => {
    const clean = { shell_mistakes: null };
    const plain = await build(tables([session("s1", clean), session("s2", clean)]));
    expect(mistakes(plain.lines)).toEqual([]);
    expect(plain.lines.at(-1)).toMatch(/^recall_token: /);
    for (const other of [clean, { scripted: true }]) {
      const { lines } = await build(tables([session("s1"), session("s2", other)]));
      expect(withoutToken(lines)).toEqual(withoutToken(plain.lines));
    }
  });

  it("reads only the bound project for a scoped key", async () => {
    const t = tables([session("s1"), session("s2", { code_project_id: "proj-b" })], false);
    expect(mistakes((await build(t)).lines)).toHaveLength(3);
    expect(mistakes((await build(t, "proj-a")).lines)).toEqual([]);
  });

  it("omits the lines when the read fails and keeps the rest", async () => {
    const inner = makeMemoryFakeSupabase(tables([session("s1"), session("s2")]));
    const client = {
      ...inner,
      from(table: string) {
        const query = inner.from(table);
        const select = query.select.bind(query);
        query.select = (cols: string, ...rest: unknown[]) => {
          if (cols.includes("shell_mistakes")) throw new Error("column does not exist");
          return select(cols, ...rest);
        };
        return query;
      },
    };
    // biome-ignore lint/suspicious/noExplicitAny: test double
    const { lines } = await buildPreamble(client as any, USER, { repo: REPO, branch: "retry" });
    expect(mistakes(lines)).toEqual([]);
    expect(lines.at(-1)).toMatch(/^recall_token: /);
  });
});
