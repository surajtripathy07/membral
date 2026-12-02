import { describe, expect, it } from "vitest";
import {
  claudeReadLine,
  countedLine,
  displayPath,
  fitWidth,
  formatBytes,
  foundLine,
  ProfileProgress,
} from "../profile-progress.js";

function sink(isTTY: boolean) {
  const chunks: string[] = [];
  return { out: { isTTY, write: (c: string) => chunks.push(c) }, chunks, text: () => chunks.join("") };
}

describe("profile progress lines", () => {
  it("formats sizes, paths and counts the way a person reads them", () => {
    expect(formatBytes(16_500_000_000)).toBe("16.5 GB");
    expect(formatBytes(310_400_000)).toBe("310 MB");
    expect(formatBytes(12_300)).toBe("12 KB");
    expect(formatBytes(10)).toBe("1 KB");
    expect(formatBytes(0)).toBe("0 KB");
    expect(displayPath("/home/ada/.claude/projects", "/home/ada")).toBe("~/.claude/projects");
    expect(displayPath("/home/adam/x", "/home/ada")).toBe("/home/adam/x");
    expect(foundLine({ sessions: 2000, bytes: 4.4e9, leftOutByDate: 0 })).toBe(
      "Found 2,000 Claude Code sessions (4.4 GB) to read.",
    );
    expect(foundLine({ sessions: 1, bytes: 2e6, leftOutByDate: 1 })).toBe(
      "Found 1 Claude Code session (2 MB) to read; 1 older one is outside the window.",
    );
    expect(foundLine({ sessions: 0, bytes: 0, leftOutByDate: 30 })).toBe(
      "All 30 Claude Code sessions are older than the window, so none needs reading.",
    );
    expect(countedLine("Claude Code", 1950, 180, 18_000)).toBe(
      "Counted 1,950 sessions and 180 sub-agents from Claude Code in 18s.",
    );
    expect(countedLine("opencode", 1, 0, 61_000)).toBe("Counted 1 session from opencode in 1m 01s.");
  });

  it("holds the percentage under 100 until the last session is done", () => {
    const total = { sessions: 10, bytes: 1000 };
    expect(claudeReadLine({ sessions: 9, bytes: 1000 }, total, 5000)).toBe(
      "Reading Claude Code logs: 99% · 9 of 10 sessions · 1 KB of 1 KB · 5s",
    );
    expect(claudeReadLine({ sessions: 10, bytes: 1000 }, total, 5000)).toMatch(/^Reading Claude Code logs: 100% /);
    expect(claudeReadLine({ sessions: 2, bytes: 0 }, { sessions: 4, bytes: 0 }, 0)).toMatch(/: 50% /);
  });

  it("rewrites one line in place on a terminal, at most every 100 ms, and always draws the last update", () => {
    let t = 0;
    const s = sink(true);
    const p = new ProfileProgress(s.out, () => t);
    p.looking("/logs");
    p.claudeFound({ sessions: 4, bytes: 400, leftOutByDate: 0 });
    for (let i = 1; i <= 3; i++) {
      t += 10;
      p.claudeRead({ sessions: i, bytes: i * 100 });
    }
    t += 10;
    p.claudeRead({ sessions: 4, bytes: 400 });
    p.done({ harness: "claude-code", topLevel: 4, subAgents: 0 });
    const redraws = s.chunks.filter((c) => c.startsWith("\r"));
    expect(redraws).toHaveLength(2);
    expect(redraws[1]).toContain("100% · 4 of 4 sessions");
    expect(s.text().endsWith("\u001b[K\nCounted 4 sessions from Claude Code in 0s.\n")).toBe(true);
  });

  it("prints plain lines when piped, and nothing for a Claude Code root with no sessions", () => {
    const s = sink(false);
    const p = new ProfileProgress(s.out, () => 0);
    p.looking("/logs");
    p.claudeFound({ sessions: 0, bytes: 0, leftOutByDate: 0 });
    p.claudeRead({ sessions: 0, bytes: 0 });
    p.done({ harness: "claude-code", topLevel: 0, subAgents: 0 });
    p.opencodeRead({ sessions: 1 });
    p.done({ harness: "opencode", topLevel: 1, subAgents: 0 });
    expect(s.text()).toBe(
      [
        "Looking for Claude Code logs in /logs…",
        "Reading opencode sessions: 1 · 0s",
        "Counted 1 session from opencode in 0s.",
        "",
      ].join("\n"),
    );
    expect(s.text()).not.toContain("\r");
  });

  it("cuts the in-place line to the terminal's width, so a redraw never wraps, and leaves piped lines whole", () => {
    expect(fitWidth("abcdef", 6)).toBe("abcd…");
    expect(fitWidth("abcde", 6)).toBe("abcde");
    expect(fitWidth("abcdef", undefined)).toBe("abcdef");
    const long = { sessions: 12_345, bytes: 310e6 };
    const total = { sessions: 23_456, bytes: 4.2e9 };
    const tty = sink(true);
    const narrow = new ProfileProgress({ ...tty.out, columns: 60 }, () => 0);
    narrow.claudeFound({ sessions: total.sessions, bytes: total.bytes, leftOutByDate: 0 });
    narrow.claudeRead(long);
    const drawn = tty.chunks.filter((c) => c.startsWith("\r")).map((c) => c.slice(1).replace("\u001b[K", ""));
    expect(drawn).toHaveLength(1);
    expect(drawn[0].length).toBeLessThan(60);
    const piped = sink(false);
    const plain = new ProfileProgress({ ...piped.out, columns: 60 }, () => 0);
    plain.claudeFound({ sessions: total.sessions, bytes: total.bytes, leftOutByDate: 0 });
    plain.claudeRead(long);
    expect(piped.text()).toContain(claudeReadLine(long, total, 0));
  });

  it("ends the in-place line before a line written elsewhere", () => {
    const s = sink(true);
    const p = new ProfileProgress(s.out, () => 0);
    p.claudeFound({ sessions: 2, bytes: 10, leftOutByDate: 0 });
    p.claudeRead({ sessions: 1, bytes: 5 });
    p.endLine();
    expect(s.chunks.at(-1)).toBe("\n");
    p.endLine();
    expect(s.chunks.filter((c) => c === "\n")).toHaveLength(1);
  });
});
