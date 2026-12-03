// Links from a `membral profile` page to membral.me carry one UTM tag, so the site can count the visits a
// profile page sends it. The page is opened from disk (file://), so a click sends no referrer: without the tag
// those visits look like typed-in traffic.

/** The utm_source value on every membral.me link a profile page carries. */
export const PROFILE_LINK_SOURCE = "membral-profile";

/** The path prefix a tagged visit is counted under in the site's page-view stats, e.g. /from-profile/types/obds. */
export const PROFILE_VISIT_PREFIX = "/from-profile";

/** Adds the profile tag to a membral.me link from the profile page. */
export function tagProfileLink(url: string): string {
  const u = new URL(url);
  u.searchParams.set("utm_source", PROFILE_LINK_SOURCE);
  return u.toString();
}

/**
 * The URL a page view is counted under. A tagged visit moves under PROFILE_VISIT_PREFIX, so the page-view stats
 * (which list pages without their query) show profile visits as their own rows on every analytics plan; the query
 * stays, so a plan that reads UTM tags still sees it. Any other URL, or one that does not parse, comes back as is.
 */
export function profileVisitUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.searchParams.get("utm_source") !== PROFILE_LINK_SOURCE) return url;
  if (u.pathname === PROFILE_VISIT_PREFIX || u.pathname.startsWith(`${PROFILE_VISIT_PREFIX}/`)) return url;
  u.pathname = u.pathname === "/" ? PROFILE_VISIT_PREFIX : `${PROFILE_VISIT_PREFIX}${u.pathname}`;
  return u.toString();
}
