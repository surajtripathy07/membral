import { describe, expect, it } from "vitest";
import { PROFILE_LINK_SOURCE, tagProfileLink } from "../../profile/profile-link.js";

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
