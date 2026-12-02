import { describe, expect, it } from "vitest";
import { addCost, priceOf, usageCost } from "../../profile/pricing.js";
import type { RawUsage } from "../../sessions/types.js";

const M = 1_000_000;

function usage(u: Partial<RawUsage>): RawUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, ...u };
}

describe("priceOf", () => {
  it("reads the family and version from every shape of model id a harness writes", () => {
    expect(priceOf("claude-opus-4-5-20251101")?.input).toBe(5);
    expect(priceOf("claude-opus-5-5")?.input).toBe(4);
    expect(priceOf("claude-opus-5-5[1m]")?.output).toBe(20);
    expect(priceOf("anthropic/claude-sonnet-4.5")?.input).toBe(3);
    expect(priceOf("us.anthropic.claude-opus-4-1-20250805-v1:0")?.input).toBe(15);
    expect(priceOf("claude-haiku-4-5-20251001")?.output).toBe(5);
    expect(priceOf("CLAUDE-FABLE-5-2")?.input).toBe(8);
  });

  it("reads the -4-0 aliases as Claude 4", () => {
    expect(priceOf("claude-opus-4-0")?.input).toBe(15);
    expect(priceOf("claude-sonnet-4-0")?.input).toBe(3);
  });

  it("never reads a date suffix as a minor version", () => {
    expect(priceOf("claude-opus-4-20250514")?.input).toBe(15);
    expect(priceOf("claude-sonnet-4-20250514")?.input).toBe(3);
  });

  it("has no price for other providers, retired Claude 3 ids or unknown versions", () => {
    expect(priceOf("gpt-5.4")).toBeUndefined();
    expect(priceOf("claude-3-5-sonnet-20241022")).toBeUndefined();
    expect(priceOf("claude-opus-9-9")).toBeUndefined();
    expect(priceOf(undefined)).toBeUndefined();
  });

  it("prices cache writes at 1.25x and 2x input and reads at each model's own rate", () => {
    expect(priceOf("claude-opus-4-8")).toEqual({
      input: 5,
      output: 25,
      cacheWrite5m: 6.25,
      cacheWrite1h: 10,
      cacheRead: 0.5,
    });
    expect(priceOf("claude-opus-5-5")?.cacheRead).toBeCloseTo(0.2, 12);
    expect(priceOf("claude-fable-5-1")?.cacheRead).toBeCloseTo(0.25, 12);
  });
});

describe("usageCost", () => {
  it("splits cache writes into the 5-minute and 1-hour prices", () => {
    const cost = usageCost(
      "claude-sonnet-4-6",
      usage({
        inputTokens: M,
        outputTokens: M,
        cacheReadInputTokens: 10 * M,
        cacheCreationInputTokens: 3 * M,
        cacheCreation1hInputTokens: M,
      }),
    );
    // 3 + 15 + 10 x 0.30 + 2 x 3.75 + 1 x 6
    expect(cost.usd).toBeCloseTo(34.5, 9);
    expect(cost.unpricedTokens).toBe(0);
  });

  it("doubles fast mode and adds 10% for US-only inference from Claude 4.6 on", () => {
    const u = usage({ outputTokens: M });
    expect(usageCost("claude-opus-5-5", u, { speed: "fast" }).usd).toBeCloseTo(40, 9);
    expect(usageCost("claude-opus-4-6", u, { inferenceGeo: "us" }).usd).toBeCloseTo(27.5, 9);
    expect(usageCost("claude-opus-4-5", u, { inferenceGeo: "us" }).usd).toBeCloseTo(25, 9);
    expect(usageCost("claude-opus-4-6", u, { speed: "standard", inferenceGeo: "global" }).usd).toBeCloseTo(25, 9);
    // Fast mode exists only on Fable and Mythos 5.2 and Opus 5.5 and 5; anything else is priced as standard.
    expect(usageCost("claude-opus-5", u, { speed: "fast" }).usd).toBeCloseTo(50, 9);
    expect(usageCost("claude-sonnet-5-5", u, { speed: "fast" }).usd).toBeCloseTo(10, 9);
  });

  it("uses Claude Haiku 5.5's long-prompt price for a request over 100,000 prompt tokens", () => {
    expect(usageCost("claude-haiku-5-5", usage({ inputTokens: 100_000 })).usd).toBeCloseTo(0.01, 9);
    expect(usageCost("claude-haiku-5-5", usage({ inputTokens: 50_000, cacheReadInputTokens: 60_000 })).usd).toBeCloseTo(
      (50_000 * 0.5 + 60_000 * 0.05) / M,
      12,
    );
    // A session's summed usage can't show one request over the threshold, so it gets the standard price.
    expect(usageCost("claude-haiku-5-5", usage({ inputTokens: M }), { summed: true }).usd).toBeCloseTo(0.1, 9);
  });

  it("counts the tokens of a model it can't price instead of guessing", () => {
    expect(usageCost("gpt-5.4", usage({ inputTokens: 7, outputTokens: 3 }))).toEqual({ usd: 0, unpricedTokens: 10 });
    expect(usageCost(undefined, usage({}))).toEqual({ usd: 0, unpricedTokens: 0 });
  });

  it("adds estimates bucket by bucket", () => {
    expect(addCost({ usd: 1.5, unpricedTokens: 2 }, { usd: 2, unpricedTokens: 3 })).toEqual({
      usd: 3.5,
      unpricedTokens: 5,
    });
  });
});
