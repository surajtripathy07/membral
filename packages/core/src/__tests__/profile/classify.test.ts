import { describe, expect, it } from "vitest";
import {
  axisLine,
  classifyProfile,
  DEFAULT_AXIS_THRESHOLDS,
  MIN_ACTIVE_DAYS_FOR_RHYTHM,
  MIN_TOP_LEVEL_SESSIONS,
  promptPosition,
  readAxis,
  sharePosition,
} from "../../profile/classify.js";
import { type AxisInputs, computeProfileStats } from "../../profile/stats.js";
import { AI_TYPE_CODES } from "../../profile/types-catalog.js";
import { person, session } from "./people.js";

const totals = (topLevelSessions: number) => ({ topLevelSessions }) as Parameters<typeof classifyProfile>[0]["totals"];

const axes = (overrides: Partial<AxisInputs> = {}): AxisInputs => ({
  delegationShare: 0.6,
  medianPrompts: 3,
  topTierShare: 0.7,
  burstShare: 0.6,
  ...overrides,
});

describe("classifyProfile", () => {
  it("needs at least ten top-level sessions", () => {
    expect(MIN_TOP_LEVEL_SESSIONS).toBe(10);
    expect(classifyProfile({ axes: axes(), totals: totals(9) })).toEqual({
      status: "not-enough-data",
      topLevelSessions: 9,
      needed: 10,
    });
    expect(classifyProfile({ axes: axes(), totals: totals(10) }).status).toBe("classified");
  });

  it("reads OBDS for a delegating, briefing, deep, bursty person and returns the catalogue type", () => {
    const result = classifyProfile({ axes: axes(), totals: totals(40) });
    if (result.status !== "classified") throw new Error("expected a type");
    expect(result.code).toBe("OBDS");
    expect(result.type.name).toBe("The Conductor");
    expect(result.axes.map((a) => a.side)).toEqual(["left", "left", "left", "left"]);
  });

  it("reads twelve Fable sessions as Deep: Fable is a top tier, like Opus", () => {
    const fable = Array.from({ length: 12 }, (_, i) =>
      session({ startedAt: `2026-05-${String(1 + i).padStart(2, "0")}T10:00:00Z`, modelTier: "fable" }),
    );
    const stats = computeProfileStats(fable, "UTC");
    expect(stats.axes.topTierShare).toBe(1);
    const result = classifyProfile(stats);
    if (result.status !== "classified") throw new Error("expected a type");
    expect(result.code[2]).toBe("D");
    expect(result.axes.find((a) => a.id === "model")?.side).toBe("left");
  });

  it("puts a value exactly on a threshold on the left letter (>= for shares, <= for prompts)", () => {
    const t = DEFAULT_AXIS_THRESHOLDS;
    const at = axes({
      delegationShare: t.delegation,
      medianPrompts: t.prompting,
      topTierShare: t.model,
      burstShare: t.rhythm,
    });
    const result = classifyProfile({ axes: at, totals: totals(20) });
    expect(result.status === "classified" && result.code).toBe("OBDS");
    const below = axes({ delegationShare: 0.29, medianPrompts: 6.5, topTierShare: 0.39, burstShare: 0.44 });
    const other = classifyProfile({ axes: below, totals: totals(20) });
    expect(other.status === "classified" && other.code).toBe("HTLR");
  });

  it("lands sixteen different behaviours on sixteen different types", () => {
    const codes = new Set<string>();
    for (const delegates of [true, false]) {
      for (const prompts of [2, 14]) {
        for (const tier of ["opus", "haiku"] as const) {
          for (const bursty of [true, false]) {
            const stats = computeProfileStats(person({ delegates, prompts, tier, bursty }), "UTC");
            const result = classifyProfile(stats);
            if (result.status !== "classified") throw new Error("expected a type");
            const expected = `${delegates ? "O" : "H"}${prompts <= 6 ? "B" : "T"}${tier === "opus" ? "D" : "L"}${bursty ? "S" : "R"}`;
            expect(result.code).toBe(expected);
            codes.add(result.code);
          }
        }
      }
    }
    expect([...codes].sort()).toEqual([...AI_TYPE_CODES].sort());
  });
});

describe("track positions", () => {
  it("keeps the marker on its own side, the threshold in the middle", () => {
    expect(sharePosition(1, 0.3)).toBe(0);
    expect(sharePosition(0.3, 0.3)).toBeLessThan(0.5);
    expect(sharePosition(0, 0.3)).toBe(1);
    expect(sharePosition(0.29, 0.3)).toBeGreaterThan(0.5);
    expect(sharePosition(1.4, 1)).toBe(0);
    expect(sharePosition(0.5, 0)).toBe(0.25);
  });

  it("puts one prompt at the far left and four times the threshold or more at the far right", () => {
    expect(promptPosition(1, 6)).toBe(0);
    expect(promptPosition(0, 6)).toBe(0);
    expect(promptPosition(6, 6)).toBeLessThan(0.5);
    expect(promptPosition(7, 6)).toBeGreaterThan(0.5);
    expect(promptPosition(24, 6)).toBe(1);
    expect(promptPosition(100, 6)).toBe(1);
  });

  it("every reading's position is within 0..1", () => {
    for (const id of ["delegation", "prompting", "model", "rhythm"] as const) {
      for (const v of [0, 0.1, 0.5, 0.9, 1, 3, 40]) {
        const r = readAxis(id, axes({ delegationShare: v, medianPrompts: v, topTierShare: v, burstShare: v }));
        expect(r.position).toBeGreaterThanOrEqual(0);
        expect(r.position).toBeLessThanOrEqual(1);
        expect(r.position < 0.5).toBe(r.side === "left");
      }
    }
  });
});

describe("axisLine", () => {
  it("writes one first-person line per axis", () => {
    const a = axes({ delegationShare: 0.62, medianPrompts: 4, topTierShare: 0.64, burstShare: 0.62 });
    expect(axisLine(readAxis("delegation", a))).toBe("62% of my sessions send out sub-agents.");
    expect(axisLine(readAxis("prompting", a))).toBe("4 prompts in a typical session, then the agent runs.");
    expect(axisLine(readAxis("model", a))).toBe(
      "64% of the sessions I start run on a top-tier model, such as Fable, Opus, GPT-5 or Gemini Pro.",
    );
    expect(axisLine(readAxis("rhythm", a))).toBe("62% of my sessions fall on my busiest fifth of days.");
    expect(axisLine(readAxis("prompting", axes({ medianPrompts: 1 })))).toBe(
      "1 prompt in a typical session, then the agent runs.",
    );
    expect(axisLine(readAxis("prompting", axes({ medianPrompts: 12.5 })))).toBe(
      "12.5 prompts in a typical session; I talk the work through.",
    );
  });

  it("says when a reading is close to the line, on either side", () => {
    expect(readAxis("delegation", axes({ delegationShare: 0.33 })).close).toBe(true);
    expect(readAxis("delegation", axes({ delegationShare: 0.25 })).close).toBe(true);
    expect(readAxis("delegation", axes({ delegationShare: 0.36 })).close).toBeUndefined();
    expect(readAxis("prompting", axes({ medianPrompts: 7 })).close).toBe(true);
    expect(readAxis("prompting", axes({ medianPrompts: 5.5 })).close).toBe(true);
    expect(readAxis("prompting", axes({ medianPrompts: 8 })).close).toBeUndefined();
    // B is 6 or below, so a median of 5 is more than a prompt from flipping.
    expect(readAxis("prompting", axes({ medianPrompts: 5 })).close).toBeUndefined();
    expect(axisLine(readAxis("rhythm", axes({ burstShare: 0.48 })))).toBe(
      "48% of my sessions fall on my busiest fifth of days. That is close to the line, so this letter could flip.",
    );
  });

  it("reads the rhythm letter as R by default below the active-day minimum, and says why", () => {
    const few = readAxis("rhythm", axes({ burstShare: 0.9 }), DEFAULT_AXIS_THRESHOLDS, 6);
    expect(few).toMatchObject({
      letter: "R",
      side: "right",
      held: { activeDays: 6, needed: MIN_ACTIVE_DAYS_FOR_RHYTHM },
    });
    expect(few.position).toBeGreaterThan(0.5);
    expect(few.close).toBeUndefined();
    expect(axisLine(few)).toBe(
      `This page counts sessions on 6 days, fewer than the ${MIN_ACTIVE_DAYS_FOR_RHYTHM} needed to tell bursts from an even pace, so this letter is R by default for now.`,
    );
    const enough = readAxis("rhythm", axes({ burstShare: 0.9 }), DEFAULT_AXIS_THRESHOLDS, MIN_ACTIVE_DAYS_FOR_RHYTHM);
    expect(enough.letter).toBe("S");
    expect(enough.held).toBeUndefined();
    // The other axes ignore the day count.
    expect(readAxis("model", axes({ topTierShare: 0.9 }), DEFAULT_AXIS_THRESHOLDS, 1).held).toBeUndefined();
  });

  it("classifies a bursty person with too few active days as R", () => {
    // Ten sessions on one day and one on each of two others: a burst, if three days could show one.
    const sessions = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3].map((day) =>
      session({ startedAt: `2026-04-0${day}T10:00:00Z`, modelTier: "opus", userPrompts: 2 }),
    );
    const result = classifyProfile(computeProfileStats(sessions, "UTC"));
    expect(result.status === "classified" && result.code).toBe("HBDR");
    expect(result.status === "classified" && result.axes[3].held).toEqual({ activeDays: 3, needed: 10 });
  });
});
