import { describe, expect, it } from "vitest";
import { earnedBadges, isEarlyBirdHour, isNightOwlHour } from "../../profile/badges.js";
import { computeProfileStats, type ProfileStats, type SessionSummary } from "../../profile/stats.js";

function stats(overrides: Partial<ProfileStats> = {}): ProfileStats {
  const base = computeProfileStats([], "UTC");
  return { ...base, ...overrides, records: { ...base.records, ...overrides.records } };
}

const ids = (s: ProfileStats) => earnedBadges(s).map((b) => b.id);

describe("earnedBadges", () => {
  it("earns nothing from an empty profile", () => {
    expect(earnedBadges(stats())).toEqual([]);
  });

  it("earns Big crew at 60 sub-agents in one session, not 59", () => {
    expect(ids(stats({ records: { mostSubAgentsInOneSession: 59, longestStreakDays: 0 } }))).toEqual([]);
    const badges = earnedBadges(stats({ records: { mostSubAgentsInOneSession: 60, longestStreakDays: 0 } }));
    expect(badges).toEqual([
      { id: "big-crew", title: "Big crew", detail: "60 sub-agents out from one session, my record" },
    ]);
  });

  it("earns On a roll at an 8-day streak", () => {
    expect(ids(stats({ records: { mostSubAgentsInOneSession: 0, longestStreakDays: 7 } }))).toEqual([]);
    expect(ids(stats({ records: { mostSubAgentsInOneSession: 0, longestStreakDays: 8 } }))).toEqual(["streak"]);
  });

  it("earns Billion-token month and Storm day", () => {
    const s = stats({
      records: {
        mostSubAgentsInOneSession: 0,
        longestStreakDays: 0,
        bestTokenMonth: { month: "2026-11", count: 3.1e9 },
        biggestDay: { date: "2026-11-03", count: 31 },
      },
    });
    const badges = earnedBadges(s);
    expect(badges.map((b) => b.id)).toEqual(["billion-month", "storm-day"]);
    expect(badges[0].detail).toBe("3.1 billion tokens in November 2026");
    expect(badges[1].detail).toBe("31 sessions started in a single day");
  });

  it("earns Night owl or Early bird from the peak hour", () => {
    expect(isNightOwlHour(23) && isNightOwlHour(2) && !isNightOwlHour(4)).toBe(true);
    expect(isEarlyBirdHour(6) && !isEarlyBirdHour(9)).toBe(true);
    expect(ids(stats({ peakHour: 23 }))).toEqual(["night-owl"]);
    expect(ids(stats({ peakHour: 6 }))).toEqual(["early-bird"]);
    expect(ids(stats({ peakHour: 14 }))).toEqual([]);
  });

  it("earns Polyglot from four programming languages, not counting Markdown or Other", () => {
    const lang = (key: string) => ({ key, count: 1, share: 0.1 });
    const three = stats({ languages: ["Ruby", "Markdown", "Go", "SQL", "Other"].map(lang), codeLanguageCount: 3 });
    expect(ids(three)).toEqual([]);
    const four = earnedBadges(stats({ languages: ["Ruby", "Go", "SQL", "Kotlin"].map(lang), codeLanguageCount: 4 }));
    expect(four[0].detail).toBe("Ruby, Go, SQL and Kotlin, all with agents");
  });

  it("earns Polyglot from code languages that fall outside the top five", () => {
    const at = "2026-03-02T09:00:00Z";
    const session = (id: string, extensions: Record<string, number>): SessionSummary => ({
      id,
      source: "claude-code",
      startedAt: at,
      modelTier: "opus",
      isSubAgent: false,
      userPrompts: 1,
      assistantTurns: 1,
      toolCalls: 0,
      extensions,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
      subAgentCount: 0,
    });
    const s = computeProfileStats(
      [session("a", { md: 50, json: 40, yaml: 30, rb: 20, ts: 10 }), session("b", { go: 3, py: 2, rs: 1 })],
      "UTC",
    );
    expect(s.languages.map((l) => l.key)).toEqual(["Markdown", "JSON", "YAML", "Ruby", "TypeScript", "Other"]);
    expect(s.codeLanguageCount).toBe(5);
    const polyglot = earnedBadges(s).find((b) => b.id === "polyglot");
    expect(polyglot?.detail).toBe("Ruby, TypeScript and 3 more, all with agents");
  });

  it("earns Weekday purist, Many tabs open and Two harnesses", () => {
    const totals = { ...stats().totals, topLevelSessions: 20 };
    const s = stats({
      totals,
      weekdayShare: 0.95,
      overlapShare: 0.6,
      agents: [
        { key: "claude-code", count: 18, share: 0.9 },
        { key: "opencode", count: 2, share: 0.1 },
      ],
    });
    const badges = earnedBadges(s);
    expect(badges.map((b) => b.id)).toEqual(["weekday-purist", "parallel", "two-harnesses"]);
    expect(badges[2].detail).toBe("Claude Code and opencode, side by side");
    expect(ids(stats({ weekdayShare: 1 }))).toEqual([]); // too few sessions to call it
  });
});
