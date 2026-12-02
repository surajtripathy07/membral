import { describe, expect, it } from "vitest";
import { isTopTierModel, TOP_TIER_FAMILIES, topTierFamilyNames } from "../../profile/top-models.js";

describe("isTopTierModel", () => {
  it.each([
    "claude-fable-5-2",
    "claude-opus-4-1-20250805",
    "anthropic/claude-opus-4",
    "gpt-5",
    "openai/gpt-5.1-codex",
    "gpt-5.2",
    "o3-pro",
    "google/gemini-2.5-pro",
    "gemini-3-pro-preview",
    "xai/grok-4",
  ])("counts %s as top tier", (id) => {
    expect(isTopTierModel(id)).toBe(true);
  });

  it.each([
    undefined,
    "",
    "claude-sonnet-4-5",
    "claude-haiku-4-5",
    "gpt-4o",
    "gpt-4.1",
    "gpt-5-mini",
    "openai/gpt-5-nano",
    "o3",
    "o4-mini",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "grok-3",
    "grok-4-fast-reasoning",
    "grok-code-fast-1",
    "acme/model-x",
  ])("does not count %s", (id) => {
    expect(isTopTierModel(id)).toBe(false);
  });

  it("names every family for the page copy", () => {
    const names = topTierFamilyNames();
    for (const f of TOP_TIER_FAMILIES) expect(names).toContain(f.label);
    expect(names).toMatch(/ and [^,]+$/);
  });
});
