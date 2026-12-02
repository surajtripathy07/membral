import { describe, expect, it } from "vitest";
import {
  busiestFifthShare,
  computeProfileStats,
  languageOf,
  longestStreak,
  makeLocalTimeReader,
  median,
  monthRange,
  overlapShare,
  sessionTokens,
  toShares,
} from "../../profile/stats.js";
import { session } from "./people.js";

describe("makeLocalTimeReader", () => {
  it("reads date, month, weekday (Mon=0) and hour in the given zone", () => {
    const utc = makeLocalTimeReader("UTC");
    expect(utc("2026-11-30T20:15:00Z")).toEqual({ date: "2026-11-30", month: "2026-11", weekday: 0, hour: 20 });
    // +05:30 pushes 20:15 UTC Monday past midnight into Tuesday.
    const kolkata = makeLocalTimeReader("Asia/Kolkata");
    expect(kolkata("2026-11-30T20:15:00Z")).toEqual({ date: "2026-12-01", month: "2026-12", weekday: 1, hour: 1 });
    expect(utc("2026-11-29T00:30:00Z")?.weekday).toBe(6);
  });

  it("returns undefined for a timestamp it cannot read and throws on an unknown zone", () => {
    expect(makeLocalTimeReader("UTC")("not a date")).toBeUndefined();
    expect(() => makeLocalTimeReader("Mars/Olympus_Mons")).toThrow(RangeError);
  });
});

describe("small helpers", () => {
  it("median handles empty, odd and even inputs", () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("longestStreak counts consecutive days across a month end and ignores duplicates", () => {
    expect(longestStreak([])).toBe(0);
    expect(longestStreak(["2026-01-31", "2026-02-01", "2026-02-01", "2026-02-02", "2026-02-05"])).toBe(3);
  });

  it("monthRange fills every month, across a year end", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthRange("2026-03", "2026-03")).toEqual(["2026-03"]);
  });

  it("overlapShare marks every session whose run crosses another", () => {
    const runs = [
      { startedAt: "2026-01-01T10:00:00Z", endedAt: "2026-01-01T12:00:00Z" },
      { startedAt: "2026-01-01T11:00:00Z", endedAt: "2026-01-01T11:30:00Z" },
      { startedAt: "2026-01-01T13:00:00Z", endedAt: "2026-01-01T14:00:00Z" },
      { startedAt: "2026-01-01T15:00:00Z" },
    ];
    expect(overlapShare(runs)).toBe(0.5);
    expect(overlapShare([])).toBe(0);
    expect(overlapShare([{ startedAt: "nope" }])).toBe(0);
  });

  it("overlapShare marks every later session a long-running one crosses", () => {
    const runs = [
      { startedAt: "2026-01-01T09:00:00Z", endedAt: "2026-01-03T09:00:00Z" },
      { startedAt: "2026-01-01T10:00:00Z", endedAt: "2026-01-01T10:30:00Z" },
      { startedAt: "2026-01-01T12:00:00Z", endedAt: "2026-01-01T12:30:00Z" },
      { startedAt: "2026-01-02T08:00:00Z", endedAt: "2026-01-02T09:00:00Z" },
      { startedAt: "2026-01-02T20:00:00Z" },
      { startedAt: "2026-01-04T10:00:00Z", endedAt: "2026-01-04T11:00:00Z" },
    ];
    expect(overlapShare(runs)).toBe(5 / 6);
  });

  it("busiestFifthShare takes the top 20% of days, at least one", () => {
    expect(busiestFifthShare([])).toBe(0);
    expect(busiestFifthShare([10, 1, 1, 1, 1, 1, 1, 1, 1, 2])).toBe(12 / 20);
    expect(busiestFifthShare([3])).toBe(1);
  });

  it("toShares sorts by count then key and drops zeros", () => {
    const shares = toShares(
      new Map([
        ["b", 2],
        ["a", 2],
        ["c", 4],
        ["z", 0],
      ]),
    );
    expect(shares.map((s) => s.key)).toEqual(["c", "a", "b"]);
    expect(shares[0].share).toBe(0.5);
    expect(toShares(new Map([["x", 0]]), 0)).toEqual([]);
  });

  it("languageOf maps extensions with or without a dot, case-insensitively", () => {
    expect(languageOf("rb")).toBe("Ruby");
    expect(languageOf(".TSX")).toBe("TypeScript");
    expect(languageOf("xyz")).toBeUndefined();
  });

  it("sessionTokens sums all four buckets", () => {
    expect(sessionTokens({ input: 1, output: 2, cacheRead: 3, cacheCreation: 4 })).toBe(10);
  });
});

describe("computeProfileStats", () => {
  it("returns zeros and no records for no sessions", () => {
    const stats = computeProfileStats([], "UTC");
    expect(stats.totals.topLevelSessions).toBe(0);
    expect(stats.totals.aiTurnsPerPrompt).toBe(0);
    expect(stats.monthly).toEqual([]);
    expect(stats.peakHour).toBeUndefined();
    expect(stats.records.biggestDay).toBeUndefined();
    expect(stats.records.bestTokenMonth).toBeUndefined();
    expect(stats.weekdayShare).toBe(0);
    expect(stats.axes).toEqual({ delegationShare: 0, medianPrompts: 0, topTierShare: 0, burstShare: 0 });
  });

  it("adds sub-agents to tokens and tools but counts only top-level sessions as sessions", () => {
    const parent = session({ subAgentCount: 2, modelTier: "opus", userPrompts: 4, assistantTurns: 20, toolCalls: 7 });
    const kids = [1, 2].map(() =>
      session({ isSubAgent: true, parentId: parent.id, modelTier: "haiku", userPrompts: 0, toolCalls: 3 }),
    );
    const stats = computeProfileStats([parent, ...kids], "UTC");
    expect(stats.totals.topLevelSessions).toBe(1);
    expect(stats.totals.subAgents).toBe(2);
    expect(stats.totals.toolCalls).toBe(13);
    expect(stats.totals.tokens).toBe(3000);
    expect(stats.totals.cacheReadTokens).toBe(2400);
    expect(stats.totals.aiTurnsPerPrompt).toBe((20 + 12 + 12) / 4);
    expect(stats.modelTiers.map((t) => [t.key, t.count])).toEqual([
      ["haiku", 2],
      ["opus", 1],
    ]);
    expect(stats.topLevelModelTiers).toEqual([{ key: "opus", count: 1, share: 1 }]);
    expect(stats.axes.delegationShare).toBe(1);
    expect(stats.axes.topTierShare).toBe(1);
    expect(stats.records.mostSubAgentsInOneSession).toBe(2);
  });

  it("sums the API cost estimate and counts tokens with no price, a session without an estimate included", () => {
    const stats = computeProfileStats(
      [
        session({ apiCost: { usd: 1.5, unpricedTokens: 0 } }),
        session({ isSubAgent: true, apiCost: { usd: 0.25, unpricedTokens: 200 } }),
        session(),
      ],
      "UTC",
    );
    expect(stats.totals.apiCostUsd).toBe(1.75);
    expect(stats.totals.unpricedTokens).toBe(200 + 1000);
  });

  it("counts Fable and Opus together as the top tier when the reader leaves it unmarked", () => {
    const stats = computeProfileStats(
      [
        session({ modelTier: "fable" }),
        session({ modelTier: "opus" }),
        session({ modelTier: "sonnet" }),
        session({ modelTier: "other" }),
        session({ modelTier: "fable", isSubAgent: true }),
      ],
      "UTC",
    );
    expect(stats.axes.topTierShare).toBe(0.5);
    expect(stats.topLevelModelTiers.map((t) => t.key)).toEqual(["fable", "opus", "other", "sonnet"]);
    expect(stats.modelTiers[0]).toEqual({ key: "fable", count: 2, share: 0.4 });
  });

  it("counts another provider's top model as top tier when the reader marks it", () => {
    const stats = computeProfileStats(
      [
        session({ modelTier: "other", topTier: true }),
        session({ modelTier: "other", topTier: false }),
        session({ modelTier: "opus", topTier: true }),
        session({ modelTier: "sonnet" }),
      ],
      "UTC",
    );
    expect(stats.axes.topTierShare).toBe(0.5);
  });

  it("fills the heatmap, peak hour and busiest weekday in the given zone", () => {
    const sessions = [
      session({ startedAt: "2026-03-02T08:45:00Z" }), // Mon 14:15 in Kolkata
      session({ startedAt: "2026-03-02T08:50:00Z" }),
      session({ startedAt: "2026-03-07T03:00:00Z" }), // Sat 08:30
    ];
    const stats = computeProfileStats(sessions, "Asia/Kolkata");
    expect(stats.heatmap[0][14]).toBe(2);
    expect(stats.heatmap[5][8]).toBe(1);
    expect(stats.peakHour).toBe(14);
    expect(stats.busiestWeekday).toBe(0);
    expect(stats.weekdayShare).toBeCloseTo(2 / 3);
  });

  it("builds a gap-filled monthly series and the token records", () => {
    const big = { input: 0, output: 0, cacheRead: 150_000_000, cacheCreation: 0 };
    const sessions = [
      session({ startedAt: "2026-01-10T10:00:00Z", subAgentCount: 1 }),
      session({ startedAt: "2026-01-10T11:00:00Z", isSubAgent: true, tokens: big }),
      session({ startedAt: "2026-04-03T10:00:00Z" }),
      session({ startedAt: "nope" }),
    ];
    const stats = computeProfileStats(sessions, "UTC");
    expect(stats.monthly.map((m) => [m.month, m.sessions, m.subAgents])).toEqual([
      ["2026-01", 1, 1],
      ["2026-02", 0, 0],
      ["2026-03", 0, 0],
      ["2026-04", 1, 0],
    ]);
    expect(stats.records.bestTokenMonth).toEqual({ month: "2026-01", count: 150_001_000 });
    expect(stats.records.bestTokenDay).toEqual({ date: "2026-01-10", count: 150_001_000 });
    expect(stats.totals.daysOver100MTokens).toBe(1);
    expect(stats.firstDay).toBe("2026-01-10");
    expect(stats.lastDay).toBe("2026-04-03");
  });

  it("ranks the top five languages and folds the rest and unknown extensions into Other", () => {
    const stats = computeProfileStats(
      [
        session({ extensions: { rb: 10, ts: 6, py: 5, go: 4 } }),
        session({ extensions: { rs: 3, sql: 2, weird: 1, erb: 2 } }),
      ],
      "UTC",
    );
    expect(stats.languages.map((l) => [l.key, l.count])).toEqual([
      ["Ruby", 12],
      ["TypeScript", 6],
      ["Python", 5],
      ["Go", 4],
      ["Rust", 3],
      ["Other", 3],
    ]);
    expect(stats.languages.reduce((a, l) => a + l.share, 0)).toBeCloseTo(1);
  });

  it("reads records: biggest day, streak, agents and overlap", () => {
    const sessions = [
      session({ startedAt: "2026-05-01T09:00:00Z", endedAt: "2026-05-01T10:00:00Z" }),
      session({ startedAt: "2026-05-01T09:30:00Z", endedAt: "2026-05-01T09:40:00Z", source: "opencode" }),
      session({ startedAt: "2026-05-02T09:00:00Z" }),
      session({ startedAt: "2026-05-03T09:00:00Z" }),
    ];
    const stats = computeProfileStats(sessions, "UTC");
    expect(stats.records.biggestDay).toEqual({ date: "2026-05-01", count: 2 });
    expect(stats.records.longestStreakDays).toBe(3);
    expect(stats.totals.activeDays).toBe(3);
    expect(stats.agents.map((a) => a.key)).toEqual(["claude-code", "opencode"]);
    expect(stats.overlapShare).toBe(0.5);
    expect(stats.axes.medianPrompts).toBe(3);
    expect(stats.axes.burstShare).toBe(0.5);
  });
});
