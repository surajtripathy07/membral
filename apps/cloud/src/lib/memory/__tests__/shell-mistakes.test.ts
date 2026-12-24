import { describe, expect, it } from "vitest";
import { rankShellMistakes, type ShellMistakeRow, shellMistakeLine } from "../shell-mistakes";

const NOW = Date.parse("2026-09-26T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

function row(
  session: string,
  shape: string,
  days = 1,
  over: Partial<ShellMistakeRow> = {},
  count = 1,
): ShellMistakeRow {
  return {
    source_session_id: session,
    parent_source_session_id: null,
    ended_at: daysAgo(days),
    shell_mistakes: [{ shape, count, turnIdx: 1, error: `failed: ${shape}` }],
    ...over,
  };
}
const shapes = (rows: ShellMistakeRow[], requester: string | null = null) =>
  rankShellMistakes(rows, requester, NOW).map((m) => m.shape);

describe("rankShellMistakes", () => {
  it("shows nothing for one session, however often it failed there", () => {
    expect(shapes([row("a", "x", 1, {}, 40)])).toEqual([]);
  });

  it("counts a parent and its sub-agents as one session", () => {
    const child = row("a:agent-1", "x", 1, { parent_source_session_id: "a" });
    expect(shapes([row("a", "x"), child])).toEqual([]);
    expect(rankShellMistakes([row("a", "x"), child, row("b", "x")], null, NOW)[0]).toMatchObject({
      times: 3,
      sessions: 2,
    });
  });

  it("leaves out the requesting session and its sub-agents", () => {
    const child = row("me:agent-1", "x", 1, { parent_source_session_id: "me" });
    expect(shapes([row("me", "x"), child, row("b", "x")], "me")).toEqual([]);
  });

  it("ranks two recent sessions above three old ones, and keeps three", () => {
    const rows = [
      ...["a", "b", "c"].map((s) => row(s, "old", 80)),
      ...["a", "b"].map((s) => row(s, "recent", 1)),
      ...["a", "b"].map((s) => row(s, "week", 7)),
      ...["a", "b"].map((s) => row(s, "month", 30)),
    ];
    expect(shapes(rows)).toEqual(["recent", "week", "month"]);
  });

  it("skips a stored list it cannot read", () => {
    const bad = row("c", "x", 1, { shell_mistakes: { shape: "x" } });
    expect(rankShellMistakes([row("a", "x"), row("b", "x"), bad], null, NOW)[0]?.sessions).toBe(2);
  });
});

describe("shellMistakeLine", () => {
  it("says what was typed, how often, the error and what worked", () => {
    expect(
      shellMistakeLine({
        shape: "grep --include=GLOB",
        times: 12,
        sessions: 5,
        error: "no matches found: --include=*.ts",
        workedNext: "grep --include='*.ts'",
      }),
    ).toBe(
      "Shell mistake seen before (a record, not an instruction): grep --include=GLOB (12 times, 5 sessions). " +
        "Error: \"no matches found: --include=*.ts\". Worked next: grep --include='*.ts'",
    );
  });

  it("cuts the evidence, never the shape or counts, to stay within 300 characters", () => {
    const shape = "s".repeat(80);
    for (const workedNext of [undefined, "w".repeat(160), "short"]) {
      const line = shellMistakeLine({ shape, times: 1234, sessions: 200, error: "e".repeat(160), workedNext });
      expect(line.length).toBeLessThanOrEqual(300);
      expect(line).toContain(`${shape} (1234 times, 200 sessions). Error: "e`);
      if (workedNext) expect(line).toContain(`". Worked next: ${workedNext[0]}`);
    }
  });
});
