// profile.json: everything a public AI profile shows, as counts, shares and
// the classification. Versioned so membral.me can read files written by older
// CLIs. Holds no names other than the optional display name and handle the
// person typed themselves.

import { type Badge, earnedBadges } from "./badges.js";
import { type BigThree, readBigThree } from "./big-three.js";
import {
  type AxisReading,
  type AxisThresholds,
  type Classification,
  classifyProfile,
  DEFAULT_AXIS_THRESHOLDS,
} from "./classify.js";
import { API_PRICES_AS_OF } from "./pricing.js";
import type { ProfileStats } from "./stats.js";
import { readTokenmaxxing, type TokenTierId } from "./tokenmaxxing.js";

export const PROFILE_DOCUMENT_VERSION = 1;

export interface ProfileDocument {
  version: typeof PROFILE_DOCUMENT_VERSION;
  /** "YYYY-MM-DD" the file was made, in the profile's time zone. */
  generatedOn: string;
  displayName?: string;
  handle?: string;
  /** The window the counts cover. */
  window: { days?: number; year?: number; recentDaysLeftOut: number };
  thresholds: AxisThresholds;
  classification:
    | { status: "classified"; code: string; name: string; axes: AxisReading[] }
    | { status: "not-enough-data"; topLevelSessions: number; needed: number };
  tokenmaxxing: { tier: TokenTierId; month?: string; monthTokens: number };
  /** "YYYY-MM-DD" of the API price list behind stats.totals.apiCostUsd. */
  apiPricesAsOf: string;
  badges: Badge[];
  bigThree: BigThree;
  stats: ProfileStats;
}

export interface BuildProfileOptions {
  generatedOn: string;
  displayName?: string;
  handle?: string;
  days?: number;
  /** The calendar year the counts cover, for a "my 2026 with AI agents" page. */
  year?: number;
  recentDaysLeftOut: number;
  thresholds?: AxisThresholds;
}

function documentClassification(c: Classification): ProfileDocument["classification"] {
  if (c.status === "not-enough-data") return c;
  return {
    status: "classified",
    code: c.code,
    name: c.type.name,
    axes: c.axes.map((a) => ({
      id: a.id,
      letter: a.letter,
      side: a.side,
      value: a.value,
      threshold: a.threshold,
      position: a.position,
      // A held reading keeps its measured value, which can sit on the S side: read `held` before `value`.
      ...(a.held ? { held: { ...a.held } } : {}),
      ...(a.close ? { close: true } : {}),
    })),
  };
}

/** Classification, tokenmaxxing tier, badges and big three, read once from the stats. */
export function buildProfileDocument(stats: ProfileStats, opts: BuildProfileOptions): ProfileDocument {
  const thresholds = opts.thresholds ?? DEFAULT_AXIS_THRESHOLDS;
  const tokens = readTokenmaxxing(stats);
  const doc: ProfileDocument = {
    version: PROFILE_DOCUMENT_VERSION,
    generatedOn: opts.generatedOn,
    window: { recentDaysLeftOut: opts.recentDaysLeftOut },
    thresholds: { ...thresholds },
    classification: documentClassification(classifyProfile(stats, thresholds)),
    tokenmaxxing: { tier: tokens.tier.id, month: tokens.month, monthTokens: tokens.monthTokens },
    apiPricesAsOf: API_PRICES_AS_OF,
    badges: earnedBadges(stats),
    bigThree: readBigThree(stats),
    stats,
  };
  if (opts.days !== undefined) doc.window.days = opts.days;
  if (opts.year !== undefined) doc.window.year = opts.year;
  if (opts.displayName) doc.displayName = opts.displayName;
  if (opts.handle) doc.handle = opts.handle;
  return doc;
}
