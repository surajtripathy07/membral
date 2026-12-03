import { describe, expect, it } from "vitest";
import { PROFILE_LINK_SOURCE, profileVisitUrl, tagProfileLink } from "../../profile/profile-link.js";

describe("tagProfileLink", () => {
  it("adds the profile utm_source to a membral.me link", () => {
    expect(tagProfileLink("https://membral.me/types/obds")).toBe(
      `https://membral.me/types/obds?utm_source=${PROFILE_LINK_SOURCE}`,
    );
    expect(tagProfileLink("https://membral.me")).toBe(`https://membral.me/?utm_source=${PROFILE_LINK_SOURCE}`);
  });

  it("replaces any utm_source already there", () => {
    expect(tagProfileLink("https://membral.me/types?utm_source=x")).toBe(
      `https://membral.me/types?utm_source=${PROFILE_LINK_SOURCE}`,
    );
  });
});

describe("profileVisitUrl", () => {
  const tag = `utm_source=${PROFILE_LINK_SOURCE}`;

  it("counts a tagged visit under /from-profile and keeps its query", () => {
    expect(profileVisitUrl(`https://membral.me/types/obds?${tag}`)).toBe(
      `https://membral.me/from-profile/types/obds?${tag}`,
    );
    expect(profileVisitUrl(`https://membral.me/?${tag}`)).toBe(`https://membral.me/from-profile?${tag}`);
  });

  it("leaves untagged, other-tagged and unparseable URLs alone", () => {
    expect(profileVisitUrl("https://membral.me/types/obds")).toBe("https://membral.me/types/obds");
    expect(profileVisitUrl("https://membral.me/types/obds?utm_source=x")).toBe(
      "https://membral.me/types/obds?utm_source=x",
    );
    expect(profileVisitUrl("not a url")).toBe("not a url");
  });

  it("does not prefix twice", () => {
    const once = profileVisitUrl(`https://membral.me/types?${tag}`);
    expect(profileVisitUrl(once)).toBe(once);
  });

  it("round-trips with tagProfileLink", () => {
    expect(profileVisitUrl(tagProfileLink("https://membral.me/types/hbdr"))).toBe(
      `https://membral.me/from-profile/types/hbdr?${tag}`,
    );
  });
});
