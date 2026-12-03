"use client";

import { profileVisitUrl } from "@membral/core/profile-link";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Page-view counting for the hosted site. A visit from a `membral profile` page carries utm_source=membral-profile;
 * it is counted under /from-profile/... so it shows as its own row in the Pages panel, which drops the query and is
 * on every Vercel plan (the UTM panel needs the Web Analytics Plus add-on). Nothing else about the event changes.
 */
export function tagProfileVisit(event: BeforeSendEvent): BeforeSendEvent {
  const url = profileVisitUrl(event.url);
  return url === event.url ? event : { ...event, url };
}

export function SiteAnalytics() {
  return <Analytics beforeSend={tagProfileVisit} />;
}
