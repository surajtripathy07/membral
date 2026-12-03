import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const seen: { beforeSend?: unknown }[] = [];
vi.mock("@vercel/analytics/next", () => ({
  Analytics: (props: { beforeSend?: unknown }) => {
    seen.push(props);
    return null;
  },
}));

const { SiteAnalytics, tagProfileVisit } = await import("../site-analytics");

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

describe("SiteAnalytics", () => {
  it("hands tagProfileVisit to Vercel Analytics as beforeSend", () => {
    renderToStaticMarkup(<SiteAnalytics />);
    expect(seen.at(-1)?.beforeSend).toBe(tagProfileVisit);
  });
});
