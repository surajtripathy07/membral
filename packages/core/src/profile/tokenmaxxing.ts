// Tokenmaxxing: a tier read from the tokens a person ran through their agents
// in their busiest calendar month. Each tier is ten times the last.

import type { ProfileStats } from "./stats.js";

export type TokenTierId = "sipper" | "regular" | "power-user" | "tokenmaxxer" | "token-legend";

export interface TokenTier {
  id: TokenTierId;
  name: string;
  /** Inclusive lower bound, tokens a month. */
  min: number;
  /** Exclusive upper bound; Infinity for the top tier. */
  max: number;
  /** The range in words, e.g. "10M to 100M". */
  range: string;
  /** One line, first person. */
  line: string;
}

export const TOKEN_TIERS: readonly TokenTier[] = [
  {
    id: "sipper",
    name: "Sipper",
    min: 0,
    max: 1e7,
    range: "under 10M",
    line: "I bring in an AI agent when a task calls for one.",
  },
  {
    id: "regular",
    name: "Regular",
    min: 1e7,
    max: 1e8,
    range: "10M to 100M",
    line: "AI agents are a regular part of my working month.",
  },
  {
    id: "power-user",
    name: "Power user",
    min: 1e8,
    max: 1e9,
    range: "100M to 1B",
    line: "I lean on AI agents for real work, most weeks.",
  },
  {
    id: "tokenmaxxer",
    name: "Tokenmaxxer",
    min: 1e9,
    max: 1e10,
    range: "1B to 10B",
    line: "I run AI agents hard: billions of tokens a month.",
  },
  {
    id: "token-legend",
    name: "Token legend",
    min: 1e10,
    max: Number.POSITIVE_INFINITY,
    range: "over 10B",
    line: "I run AI agents at the scale of a whole team.",
  },
] as const;

export function tokenTier(monthTokens: number): TokenTier {
  return TOKEN_TIERS.find((t) => monthTokens >= t.min && monthTokens < t.max) ?? TOKEN_TIERS[0];
}

// The scale on the page runs from 1M to 100B tokens a month, log 10.
const SCALE_MIN_LOG = 6;
const SCALE_MAX_LOG = 11;

/** 0..1 position of a monthly token count on the log scale under the tier bar. */
export function tokenScalePosition(monthTokens: number): number {
  if (monthTokens <= 0) return 0;
  const p = (Math.log10(monthTokens) - SCALE_MIN_LOG) / (SCALE_MAX_LOG - SCALE_MIN_LOG);
  return Math.min(1, Math.max(0, p));
}

export interface Tokenmaxxing {
  tier: TokenTier;
  /** "2026-11": the busiest calendar month; undefined with no tokens at all. */
  month?: string;
  monthTokens: number;
  position: number;
}

export function readTokenmaxxing(stats: Pick<ProfileStats, "records">): Tokenmaxxing {
  const best = stats.records.bestTokenMonth;
  const monthTokens = best?.count ?? 0;
  return { tier: tokenTier(monthTokens), month: best?.month, monthTokens, position: tokenScalePosition(monthTokens) };
}
