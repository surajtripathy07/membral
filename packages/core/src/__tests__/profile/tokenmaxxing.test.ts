import { describe, expect, it } from "vitest";
import { readTokenmaxxing, TOKEN_TIERS, tokenScalePosition, tokenTier } from "../../profile/tokenmaxxing.js";

describe("tokenTier", () => {
  it("splits at 10M, 100M, 1B and 10B tokens a month", () => {
    expect(tokenTier(0).name).toBe("Sipper");
    expect(tokenTier(9_999_999).name).toBe("Sipper");
    expect(tokenTier(10_000_000).name).toBe("Regular");
    expect(tokenTier(100_000_000).name).toBe("Power user");
    expect(tokenTier(1_000_000_000).name).toBe("Tokenmaxxer");
    expect(tokenTier(9_999_999_999).name).toBe("Tokenmaxxer");
    expect(tokenTier(10_000_000_000).name).toBe("Token legend");
    expect(tokenTier(-5).name).toBe("Sipper");
  });

  it("gives every tier a first-person line", () => {
    expect(TOKEN_TIERS).toHaveLength(5);
    for (const tier of TOKEN_TIERS) expect(tier.line).toMatch(/^(I |AI agents are)/);
  });
});

describe("tokenScalePosition", () => {
  it("runs log 10 from 1M (0) to 100B (1), clamped", () => {
    expect(tokenScalePosition(0)).toBe(0);
    expect(tokenScalePosition(1e5)).toBe(0);
    expect(tokenScalePosition(1e6)).toBe(0);
    expect(tokenScalePosition(1e9)).toBeCloseTo(0.6);
    expect(tokenScalePosition(1e12)).toBe(1);
  });
});

describe("readTokenmaxxing", () => {
  it("reads the tier from the busiest month", () => {
    const t = readTokenmaxxing({
      records: {
        mostSubAgentsInOneSession: 0,
        longestStreakDays: 0,
        bestTokenMonth: { month: "2026-11", count: 3.1e9 },
      },
    });
    expect(t.tier.name).toBe("Tokenmaxxer");
    expect(t.month).toBe("2026-11");
    expect(t.monthTokens).toBe(3.1e9);
    expect(t.position).toBeCloseTo((Math.log10(3.1e9) - 6) / 5);
  });

  it("is a Sipper with no month when there are no tokens", () => {
    const t = readTokenmaxxing({ records: { mostSubAgentsInOneSession: 0, longestStreakDays: 0 } });
    expect(t).toEqual({ tier: TOKEN_TIERS[0], month: undefined, monthTokens: 0, position: 0 });
  });
});
