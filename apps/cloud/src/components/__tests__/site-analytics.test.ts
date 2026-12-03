import { describe, expect, it } from "vitest";
import { tagProfileVisit } from "../site-analytics";

describe("tagProfileVisit", () => {
  it("counts a visit from a profile page under /from-profile, keeping the tag", () => {
    expect(
      tagProfileVisit({ type: "pageview", url: "https://membral.me/types/obds?utm_source=membral-profile" }),
    ).toEqual({ type: "pageview", url: "https://membral.me/from-profile/types/obds?utm_source=membral-profile" });
  });

  it("passes every other event through untouched", () => {
    const plain = { type: "pageview" as const, url: "https://membral.me/types/obds" };
    expect(tagProfileVisit(plain)).toBe(plain);
    const other = { type: "pageview" as const, url: "https://membral.me/types?utm_source=newsletter" };
    expect(tagProfileVisit(other)).toBe(other);
  });
});
