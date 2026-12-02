// Profile statistics: turns per-session counters into the figures a public
// AI profile shows (totals, a weekday x hour heatmap, a monthly series, model
// and language shares, records).
//
// Pure: no fs, no clock. The CLI's local reader builds SessionSummary[] from
// the coding-agent logs on disk (counts only, never text, paths or names) and
// hands them here. Every figure below is a count, a share or a date.

import type { CostEstimate } from "./pricing.js";

/** Claude model tiers, highest first (Fable sits above Opus), then everything else as "other". */
export type ModelTier = "fable" | "opus" | "sonnet" | "haiku" | "other";

export const MODEL_TIERS: readonly ModelTier[] = ["fable", "opus", "sonnet", "haiku", "other"];

/** The Claude tiers the Deep/Lean axis counts as top tier. Other providers' top models are in top-models.ts. */
export const TOP_MODEL_TIERS: readonly ModelTier[] = ["fable", "opus"];

/** Four-bucket token usage of one session. */
export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

/** One session, reduced to counters. Built by the CLI reader; nothing here can name a project or quote a prompt. */
export interface SessionSummary {
  /** Opaque id, only used to tie a sub-agent to its parent. Never written out. */
  id: string;
  /** Harness id: "claude-code" | "opencode" | ... */
  source: string;
  /** ISO timestamp of the first event. */
  startedAt: string;
  /** ISO timestamp of the last event; used for the overlap share. */
  endedAt?: string;
  modelTier: ModelTier;
  /**
   * On a top-tier model from any provider (top-models.ts). The reader sets it from the model id;
   * when absent, a Fable or Opus tier counts.
   */
  topTier?: boolean;
  isSubAgent: boolean;
  /** The parent session's `id`, on a sub-agent only. */
  parentId?: string;
  /** Prompts the person typed (harness echoes and summaries not counted). */
  userPrompts: number;
  /** Assistant turns: prose, thinking and tool calls. */
  assistantTurns: number;
  toolCalls: number;
  /** Files touched, counted by lower-case extension without the dot ("rb": 12). */
  extensions: Record<string, number>;
  tokens: TokenCounts;
  /** The tokens at API list prices (pricing.ts); absent when the reader didn't price them. */
  apiCost?: CostEstimate;
  /**
   * Sub-agents this session sent out: the number of its sub-agent rows (`parentId` === this `id`)
   * in the same list. The reader and the CLI's windowing keep the two in step.
   */
  subAgentCount: number;
}

export interface MonthPoint {
  /** "2026-09" in the profile's time zone. */
  month: string;
  sessions: number;
  subAgents: number;
  tokens: number;
}

export interface Share<K extends string = string> {
  key: K;
  count: number;
  /** 0..1 of the total the list was built from. */
  share: number;
}

export interface DayCount {
  /** "2026-09-14" in the profile's time zone. */
  date: string;
  count: number;
}

export interface ProfileRecords {
  mostSubAgentsInOneSession: number;
  /** Most top-level sessions started on one day. */
  biggestDay?: DayCount;
  /** Most consecutive calendar days with a top-level session. */
  longestStreakDays: number;
  /** Most tokens (all sessions) on one day. */
  bestTokenDay?: DayCount;
  /** Most tokens (all sessions) in one calendar month. */
  bestTokenMonth?: { month: string; count: number };
}

export interface ProfileTotals {
  /** All four buckets, sub-agents included. */
  tokens: number;
  cacheReadTokens: number;
  topLevelSessions: number;
  /** Sub-agents sent out by top-level sessions. */
  subAgents: number;
  toolCalls: number;
  userPrompts: number;
  assistantTurns: number;
  /** assistantTurns / userPrompts, 0 when no prompts. */
  aiTurnsPerPrompt: number;
  /** Calendar days with at least one top-level session. */
  activeDays: number;
  /** Days on which all sessions together used at least 100M tokens. */
  daysOver100MTokens: number;
  /** What the priced tokens would cost at API list prices, sub-agents included. An estimate, not a bill. */
  apiCostUsd: number;
  /** Tokens on models the price table doesn't list, left out of apiCostUsd. */
  unpricedTokens: number;
}

/** Aggregate inputs of the four AI-type axes (see classify.ts). */
export interface AxisInputs {
  /** Share of top-level sessions that send out at least one sub-agent. */
  delegationShare: number;
  /** Median user prompts per top-level session. */
  medianPrompts: number;
  /** Share of top-level sessions on a top-tier model from any provider (top-models.ts). */
  topTierShare: number;
  /** Share of top-level sessions on the busiest 20% of active days. */
  burstShare: number;
}

export interface ProfileStats {
  /** IANA zone every day, hour and month below is read in. */
  timeZone: string;
  firstDay?: string;
  lastDay?: string;
  totals: ProfileTotals;
  /** [weekday 0=Mon..6=Sun][hour 0..23] → top-level sessions started. */
  heatmap: number[][];
  /** Every month from the first to the last, gaps filled with zeros. */
  monthly: MonthPoint[];
  /** Tier shares over every session, sub-agents included. */
  modelTiers: Share<ModelTier>[];
  /** Tier shares over top-level sessions only (the sessions the person started). */
  topLevelModelTiers: Share<ModelTier>[];
  /** Top five languages by files touched, then "Other" when anything is left. */
  languages: Share[];
  /** Programming languages touched at all, counted before the top-five cut (NOT_CODE_LANGUAGES left out). */
  codeLanguageCount: number;
  /** Harness shares over top-level sessions. */
  agents: Share[];
  /** Hour (0..23) with the most top-level sessions started. */
  peakHour?: number;
  /** Weekday (0=Mon..6=Sun) with the most top-level sessions started. */
  busiestWeekday?: number;
  /** Share of top-level sessions that start Monday to Friday. */
  weekdayShare: number;
  records: ProfileRecords;
  /** Share of top-level sessions whose run overlaps another top-level session. */
  overlapShare: number;
  axes: AxisInputs;
}

/** File extension → language name. Anything missing counts as "Other". */
export const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  rb: "Ruby",
  rake: "Ruby",
  erb: "Ruby",
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  go: "Go",
  rs: "Rust",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  swift: "Swift",
  c: "C",
  h: "C",
  cc: "C++",
  cpp: "C++",
  hpp: "C++",
  cs: "C#",
  php: "PHP",
  ex: "Elixir",
  exs: "Elixir",
  scala: "Scala",
  sql: "SQL",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  nix: "Nix",
  md: "Markdown",
  mdx: "Markdown",
  html: "HTML",
  css: "CSS",
  scss: "CSS",
  vue: "Vue",
  svelte: "Svelte",
  dart: "Dart",
  lua: "Lua",
  json: "JSON",
  yml: "YAML",
  yaml: "YAML",
  toml: "TOML",
  tf: "Terraform",
};

/** Languages that are not programming languages: they never count toward codeLanguageCount. */
export const NOT_CODE_LANGUAGES: ReadonlySet<string> = new Set([
  "Markdown",
  "JSON",
  "YAML",
  "TOML",
  "HTML",
  "CSS",
  "Other",
]);

export function languageOf(extension: string): string | undefined {
  return LANGUAGE_BY_EXTENSION[extension.toLowerCase().replace(/^\./, "")];
}

export function sessionTokens(t: TokenCounts): number {
  return t.input + t.output + t.cacheRead + t.cacheCreation;
}

interface LocalTime {
  /** "2026-09-14" */
  date: string;
  /** "2026-09" */
  month: string;
  /** 0=Mon..6=Sun */
  weekday: number;
  hour: number;
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Reads an instant's calendar date, weekday and hour in `timeZone`. Throws a RangeError on an unknown zone. */
export function makeLocalTimeReader(timeZone: string): (iso: string) => LocalTime | undefined {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  });
  return (iso) => {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return undefined;
    const parts: Record<string, string> = {};
    for (const p of fmt.formatToParts(ms)) parts[p.type] = p.value;
    const month = `${parts.year}-${parts.month}`;
    return {
      date: `${month}-${parts.day}`,
      month,
      weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
      hour: Number(parts.hour) % 24,
    };
  };
}

/** Days since the epoch for a "YYYY-MM-DD" date, for streaks. */
function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function increment(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/** Entries sorted by count (then key) descending, each with its share of `total` (defaults to the sum). */
export function toShares<K extends string>(counts: Map<K, number>, total?: number): Share<K>[] {
  const sum = total ?? [...counts.values()].reduce((a, b) => a + b, 0);
  return [...counts.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([key, count]) => ({ key, count, share: sum > 0 ? count / sum : 0 }));
}

function argMax(values: readonly number[]): number | undefined {
  let best: number | undefined;
  for (let i = 0; i < values.length; i++) {
    if (values[i] > 0 && (best === undefined || values[i] > values[best])) best = i;
  }
  return best;
}

function maxEntry(map: Map<string, number>): DayCount | undefined {
  let best: DayCount | undefined;
  for (const [date, count] of map) {
    if (!best || count > best.count || (count === best.count && date < best.date)) best = { date, count };
  }
  return best;
}

/** Longest run of consecutive calendar days in `dates`. */
export function longestStreak(dates: Iterable<string>): number {
  const days = [...new Set(dates)].map(dayNumber).sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/** Every "YYYY-MM" from `first` to `last` inclusive. */
export function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split("-").map(Number);
  const [ly, lm] = last.split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Share of sessions whose [start, end] run overlaps at least one other session's. */
export function overlapShare(sessions: readonly Pick<SessionSummary, "startedAt" | "endedAt">[]): number {
  const runs = sessions
    .map((s) => {
      const start = Date.parse(s.startedAt);
      const end = s.endedAt ? Date.parse(s.endedAt) : start;
      return { start, end: Number.isNaN(end) ? start : Math.max(start, end) };
    })
    .filter((r) => !Number.isNaN(r.start))
    .sort((a, b) => a.start - b.start);
  if (runs.length === 0) return 0;
  const overlapping = new Array<boolean>(runs.length).fill(false);
  let latestEnd = runs[0].end;
  for (let j = 1; j < runs.length; j++) {
    if (runs[j].start < latestEnd) overlapping[j] = true;
    if (runs[j].start < runs[j - 1].end) overlapping[j - 1] = true;
    latestEnd = Math.max(latestEnd, runs[j].end);
  }
  return overlapping.filter(Boolean).length / runs.length;
}

/** Share of `perDay` counts that sit on the busiest 20% of days (at least one day). */
export function busiestFifthShare(perDay: readonly number[]): number {
  const total = perDay.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  const top = Math.max(1, Math.ceil(perDay.length * 0.2));
  const sorted = [...perDay].sort((a, b) => b - a);
  return sorted.slice(0, top).reduce((a, b) => a + b, 0) / total;
}

const TOP_LANGUAGES = 5;
const DAY_100M = 100_000_000;

function languageShares(sessions: readonly SessionSummary[]): { languages: Share[]; codeLanguageCount: number } {
  const counts = new Map<string, number>();
  let other = 0;
  for (const s of sessions) {
    for (const [ext, n] of Object.entries(s.extensions)) {
      const lang = languageOf(ext);
      if (lang) increment(counts, lang, n);
      else other += n;
    }
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0) + other;
  const ranked = toShares(counts, total);
  const codeLanguageCount = ranked.filter((l) => !NOT_CODE_LANGUAGES.has(l.key)).length;
  const top = ranked.slice(0, TOP_LANGUAGES);
  const rest = ranked.slice(TOP_LANGUAGES).reduce((a, b) => a + b.count, 0) + other;
  if (rest > 0) top.push({ key: "Other", count: rest, share: total > 0 ? rest / total : 0 });
  return { languages: top, codeLanguageCount };
}

function emptyHeatmap(): number[][] {
  return Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
}

/**
 * Aggregates per-session counters into ProfileStats, reading every day, hour
 * and month in `timeZone` (an IANA name; an unknown one throws a RangeError).
 * Sub-agents add to tokens, tool calls, turns, languages and model shares;
 * only top-level sessions (the ones the person started) count as sessions,
 * fill the heatmap and feed the axes.
 */
export function computeProfileStats(sessions: readonly SessionSummary[], timeZone: string): ProfileStats {
  const localTime = makeLocalTimeReader(timeZone);
  const heatmap = emptyHeatmap();
  const topLevel: SessionSummary[] = [];
  const topLevelPerDay = new Map<string, number>();
  const tokensPerDay = new Map<string, number>();
  const monthTotals = new Map<string, MonthPoint>();
  const tiers = new Map<ModelTier, number>();
  const topTiers = new Map<ModelTier, number>();
  const agents = new Map<string, number>();
  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const prompts: number[] = [];
  let tokens = 0;
  let cacheRead = 0;
  let apiCostUsd = 0;
  let unpricedTokens = 0;
  let subAgents = 0;
  let toolCalls = 0;
  let userPrompts = 0;
  let assistantTurns = 0;
  let mostSubAgents = 0;
  let delegating = 0;
  let onTopTier = 0;

  const monthPoint = (month: string): MonthPoint => {
    let point = monthTotals.get(month);
    if (!point) {
      point = { month, sessions: 0, subAgents: 0, tokens: 0 };
      monthTotals.set(month, point);
    }
    return point;
  };

  for (const s of sessions) {
    const at = localTime(s.startedAt);
    if (!at) continue;
    const used = sessionTokens(s.tokens);
    tokens += used;
    cacheRead += s.tokens.cacheRead;
    apiCostUsd += s.apiCost?.usd ?? 0;
    unpricedTokens += s.apiCost ? s.apiCost.unpricedTokens : used;
    toolCalls += s.toolCalls;
    assistantTurns += s.assistantTurns;
    increment(tiers, s.modelTier);
    increment(tokensPerDay, at.date, used);
    const point = monthPoint(at.month);
    point.tokens += used;
    if (s.isSubAgent) continue;

    topLevel.push(s);
    userPrompts += s.userPrompts;
    prompts.push(s.userPrompts);
    subAgents += s.subAgentCount;
    point.sessions++;
    point.subAgents += s.subAgentCount;
    mostSubAgents = Math.max(mostSubAgents, s.subAgentCount);
    if (s.subAgentCount > 0) delegating++;
    increment(topTiers, s.modelTier);
    if (s.topTier ?? TOP_MODEL_TIERS.includes(s.modelTier)) onTopTier++;
    increment(agents, s.source);
    increment(topLevelPerDay, at.date);
    heatmap[at.weekday][at.hour]++;
    hours[at.hour]++;
    weekdays[at.weekday]++;
  }

  const days = [...topLevelPerDay.keys()].sort();
  const months = [...monthTotals.keys()].sort();
  const monthly = months.length > 0 ? monthRange(months[0], months[months.length - 1]).map(monthPoint) : [];
  const bestMonth = monthly.reduce<MonthPoint | undefined>((b, m) => (!b || m.tokens > b.tokens ? m : b), undefined);
  const topCount = topLevel.length;

  return {
    timeZone,
    firstDay: days[0],
    lastDay: days[days.length - 1],
    totals: {
      tokens,
      cacheReadTokens: cacheRead,
      topLevelSessions: topCount,
      subAgents,
      toolCalls,
      userPrompts,
      assistantTurns,
      aiTurnsPerPrompt: userPrompts > 0 ? assistantTurns / userPrompts : 0,
      activeDays: days.length,
      daysOver100MTokens: [...tokensPerDay.values()].filter((t) => t >= DAY_100M).length,
      apiCostUsd,
      unpricedTokens,
    },
    heatmap,
    monthly,
    modelTiers: toShares(tiers),
    topLevelModelTiers: toShares(topTiers),
    ...languageShares(sessions),
    agents: toShares(agents),
    peakHour: argMax(hours),
    busiestWeekday: argMax(weekdays),
    weekdayShare: topCount > 0 ? weekdays.slice(0, 5).reduce((a, b) => a + b, 0) / topCount : 0,
    records: {
      mostSubAgentsInOneSession: mostSubAgents,
      biggestDay: maxEntry(topLevelPerDay),
      longestStreakDays: longestStreak(days),
      bestTokenDay: maxEntry(tokensPerDay),
      bestTokenMonth:
        bestMonth && bestMonth.tokens > 0 ? { month: bestMonth.month, count: bestMonth.tokens } : undefined,
    },
    overlapShare: overlapShare(topLevel),
    axes: {
      delegationShare: topCount > 0 ? delegating / topCount : 0,
      medianPrompts: median(prompts),
      topTierShare: topCount > 0 ? onTopTier / topCount : 0,
      burstShare: busiestFifthShare([...topLevelPerDay.values()]),
    },
  };
}
