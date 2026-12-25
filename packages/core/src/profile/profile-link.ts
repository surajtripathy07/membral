// Links from a `membral profile` page to membral.me carry one UTM tag, so a visit a
// profile page sends can be told apart. The page is opened from disk (file://), so a click sends no referrer: without the tag
// those visits look like typed-in traffic.

/** The utm_source value on every membral.me link a profile page carries. */
export const PROFILE_LINK_SOURCE = "membral-profile";

/** Adds the profile tag to a membral.me link from the profile page. */
export function tagProfileLink(url: string): string {
  const u = new URL(url);
  u.searchParams.set("utm_source", PROFILE_LINK_SOURCE);
  return u.toString();
}
