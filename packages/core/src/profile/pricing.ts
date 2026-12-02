// What the tokens on a profile would cost at Anthropic's API list prices.
//
// An estimate, not a bill: most people run their agents on a subscription and
// pay nothing per token, and other platforms (Bedrock, Vertex) set their own
// prices. The table is baked in so `membral profile` stays offline; it is the
// first-party price list as read on API_PRICES_AS_OF. Models it doesn't list
// (other providers, retired Claude 3 models, unknown ids) are left out of the
// dollar figure and counted as unpriced tokens instead of guessed at.

import type { RawUsage } from "../sessions/types.js";

/** The day the table below was read from API_PRICES_SOURCE. */
export const API_PRICES_AS_OF = "2026-12-02";
export const API_PRICES_SOURCE = "https://platform.claude.com/docs/en/about-claude/pricing";

/** USD per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

type Family = "fable" | "mythos" | "opus" | "sonnet" | "haiku";

interface PriceRow {
  family: Family;
  /** "5.2", "4", ... matched against the version in the model id. */
  version: string;
  price: ModelPrice;
  /** Claude Haiku 5.5 charges more for a request whose prompt is over this many tokens. */
  longPrompt?: { over: number; price: ModelPrice };
  /** Has a fast mode, at FAST_MULTIPLIER times the price. */
  fast?: true;
}

/** Input and output; cache writes at 1.25x and 2x input, reads at `readRate` x input (0.1x unless the page says otherwise). */
function price(input: number, output: number, readRate = 0.1): ModelPrice {
  return { input, output, cacheWrite5m: input * 1.25, cacheWrite1h: input * 2, cacheRead: input * readRate };
}

const ROWS: readonly PriceRow[] = [
  { family: "fable", version: "5.2", price: price(8, 40, 0.025), fast: true },
  { family: "mythos", version: "5.2", price: price(8, 40, 0.025), fast: true },
  { family: "fable", version: "5.1", price: price(10, 50, 0.025) },
  { family: "mythos", version: "5.1", price: price(10, 50, 0.025) },
  { family: "fable", version: "5", price: price(10, 50) },
  { family: "mythos", version: "5", price: price(10, 50) },
  { family: "opus", version: "5.5", price: price(4, 20, 0.05), fast: true },
  { family: "opus", version: "5", price: price(5, 25), fast: true },
  { family: "opus", version: "4.8", price: price(5, 25) },
  { family: "opus", version: "4.7", price: price(5, 25) },
  { family: "opus", version: "4.6", price: price(5, 25) },
  { family: "opus", version: "4.5", price: price(5, 25) },
  { family: "opus", version: "4.1", price: price(15, 75) },
  { family: "opus", version: "4", price: price(15, 75) },
  { family: "sonnet", version: "5.5", price: price(2, 10, 0.05) },
  { family: "sonnet", version: "5", price: price(2, 10) },
  { family: "sonnet", version: "4.6", price: price(3, 15) },
  { family: "sonnet", version: "4.5", price: price(3, 15) },
  { family: "sonnet", version: "4", price: price(3, 15) },
  { family: "haiku", version: "5.5", price: price(0.1, 0.5), longPrompt: { over: 100_000, price: price(0.5, 2.5) } },
  { family: "haiku", version: "4.5", price: price(1, 5) },
];

/**
 * Fast mode doubles every price on the models that have it (a "fast" request on any other model is priced as
 * standard); US-only inference adds 10% on Claude 4.6 and later.
 */
const FAST_MULTIPLIER = 2;
const US_GEO_MULTIPLIER = 1.1;

// "claude-opus-4-5-20251101", "anthropic/claude-sonnet-4.5", "us.anthropic.claude-opus-4-1-20250805-v1:0",
// "claude-opus-5-5[1m]". The minor version is one or two digits, so a date suffix is never read as one.
const MODEL_ID = /claude-(fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:[-.](\d{1,2})(?!\d))?/;

function rowFor(model: string | undefined): PriceRow | undefined {
  const m = MODEL_ID.exec((model ?? "").toLowerCase());
  if (!m) return undefined;
  // "claude-opus-4-0" is the alias for Claude Opus 4.
  const version = m[3] === undefined || m[3] === "0" ? m[2] : `${m[2]}.${m[3]}`;
  return ROWS.find((r) => r.family === m[1] && r.version === version);
}

/** The list price for a model id, or undefined when the table doesn't have it. */
export function priceOf(model: string | undefined): ModelPrice | undefined {
  return rowFor(model)?.price;
}

/** All four buckets, the 1-hour cache writes inside cacheCreation. */
export function usageTokens(u: RawUsage): number {
  return u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
}

/** Dollars, with the tokens it could not put a price on. */
export interface CostEstimate {
  usd: number;
  unpricedTokens: number;
}

export const NO_COST: CostEstimate = { usd: 0, unpricedTokens: 0 };

export function addCost(a: CostEstimate, b: CostEstimate): CostEstimate {
  return { usd: a.usd + b.usd, unpricedTokens: a.unpricedTokens + b.unpricedTokens };
}

export interface RequestPricing {
  /** The response's `usage.speed`; "fast" doubles the price. */
  speed?: string;
  /** The response's `usage.inference_geo`; "us" adds 10% on Claude 4.6 and later. */
  inferenceGeo?: string;
  /**
   * The usage is a whole session's sum, not one request's. A sum can't tell whether any one prompt passed Claude
   * Haiku 5.5's long-prompt threshold, so the standard price is used.
   */
  summed?: boolean;
}

function geoApplies(row: PriceRow): boolean {
  const [major, minor = "0"] = row.version.split(".");
  return Number(major) > 4 || (Number(major) === 4 && Number(minor) >= 6);
}

/** The list price of one request, or of a session's summed usage (`summed`) when per-request usage isn't kept. */
export function usageCost(model: string | undefined, u: RawUsage, req: RequestPricing = {}): CostEstimate {
  const tokens = usageTokens(u);
  if (tokens === 0) return NO_COST;
  const row = rowFor(model);
  if (!row) return { usd: 0, unpricedTokens: tokens };
  const prompt = u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
  const p = row.longPrompt && !req.summed && prompt > row.longPrompt.over ? row.longPrompt.price : row.price;
  const write1h = Math.min(u.cacheCreation1hInputTokens ?? 0, u.cacheCreationInputTokens);
  const write5m = u.cacheCreationInputTokens - write1h;
  let usd =
    (u.inputTokens * p.input +
      u.outputTokens * p.output +
      u.cacheReadInputTokens * p.cacheRead +
      write5m * p.cacheWrite5m +
      write1h * p.cacheWrite1h) /
    1e6;
  if (req.speed === "fast" && row.fast) usd *= FAST_MULTIPLIER;
  if (req.inferenceGeo === "us" && geoApplies(row)) usd *= US_GEO_MULTIPLIER;
  return { usd, unpricedTokens: 0 };
}
