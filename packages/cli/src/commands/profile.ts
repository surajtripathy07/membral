// `membral profile` — builds a public "AI profile" page from this machine's
// coding-agent logs: no account, no login, no setup, no network. Writes a
// self-contained index.html, a versioned profile.json (counts, shares and
// the AI type only) and two share images, card.png and story.png, to
// ~/.membral/profile, or --out.
//
// The import chain stays local on purpose: args, help, the profile reader
// (fs + the session parsers) and the page renderer. Nothing here reads
// credentials or builds an API client; a test walks the graph to keep it so.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildProfileDocument,
  computeProfileStats,
  getAiType,
  MIN_TOP_LEVEL_SESSIONS,
  type ProfileDocument,
  type SessionSummary,
} from "@membral/core";
import { type Flags, parseFlags, stringFlag } from "../args.js";
import { copyImageToClipboard, type ScreenContext, shouldCopyImage } from "../clipboard.js";
import { HELP } from "../help.js";
import { openInBrowser } from "../open-browser.js";
import { REPO_URL, renderProfilePage, shareLinks, shareText, typeUrl } from "../profile-page.js";
import { ProfileProgress, type ProgressOut } from "../profile-progress.js";
import {
  DEFAULT_CLAUDE_ROOT,
  type ReadSummariesOptions,
  type ReadSummariesResult,
  readSessionSummaries,
} from "../profile-reader.js";
import { renderShareCards } from "../share-card.js";
import type { Command } from "./types.js";

/** By default the last week is left out, so a public page can't show where someone is today. */
export const RECENT_DAYS_LEFT_OUT = 7;
const DAY_MS = 86_400_000;
const MAX_NAME_CHARS = 60;
const HANDLE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,38}$/;

export const defaultProfileDir = (): string => join(homedir(), ".membral", "profile");

export interface ProfileDeps {
  now?: () => Date;
  read?: (opts: ReadSummariesOptions) => Promise<ReadSummariesResult>;
  open?: (path: string) => void;
  log?: (line: string) => void;
  error?: (line: string) => void;
  /** Where --json writes; stdout by default. */
  print?: (text: string) => void;
  /** Where progress lines go; stderr by default, rewritten in place when it is a terminal. */
  progress?: ProgressOut;
  /** What decides whether the page opens by itself and the card goes on the clipboard; this process's by default. */
  openContext?: OpenContext;
  /** Puts the PNG at a path on the clipboard; true when it did. The real clipboard by default. */
  copyImage?: (path: string, ctx: OpenContext) => Promise<boolean>;
}

/** What `shouldOpenPage` reads to tell whether someone is at a screen that can show the page. */
export type OpenContext = ScreenContext;

export interface ProfileOptions {
  out: string;
  name?: string;
  handle?: string;
  timeZone: string;
  days?: number;
  /** A calendar year in timeZone: the page becomes "my <year> with AI agents". */
  year?: number;
  includeRecent: boolean;
  /** --open (true), --no-open (false), or neither (undefined): open when someone is at a screen to see it. */
  open?: boolean;
  /** --no-copy (false) keeps card.png off the clipboard; otherwise it goes there when someone is at this screen. */
  copy?: boolean;
  json: boolean;
  /** Hidden, for tests and fixtures: read Claude Code logs from here (and skip opencode unless --opencode-root). */
  root?: string;
  opencodeRoot?: string;
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Parses and checks the flags; returns an error line instead of options when one is wrong. */
export function parseProfileOptions(flags: Flags): ProfileOptions | { error: string } {
  const name = stringFlag(flags, "name")?.trim();
  if (name !== undefined && (name.length === 0 || name.length > MAX_NAME_CHARS)) {
    return { error: `--name must be 1 to ${MAX_NAME_CHARS} characters` };
  }
  const handle = stringFlag(flags, "handle")?.replace(/^@/, "");
  if (handle !== undefined && !HANDLE.test(handle)) {
    return { error: "--handle may use letters, digits, _ . and - (up to 39 characters)" };
  }
  const timeZone = stringFlag(flags, "tz") ?? systemTimeZone();
  if (!isTimeZone(timeZone)) return { error: `--tz "${timeZone}" is not an IANA time zone (e.g. Europe/Berlin)` };
  const daysFlag = stringFlag(flags, "days");
  const days = daysFlag === undefined ? undefined : Number(daysFlag);
  if (days !== undefined && (!Number.isInteger(days) || days < 1)) {
    return { error: "--days must be a whole number of days, 1 or more" };
  }
  for (const key of ["out", "name", "handle", "tz", "days", "year", "root", "opencode-root"]) {
    if (flags[key] === true) return { error: `--${key} needs a value` };
  }
  const yearFlag = stringFlag(flags, "year");
  if (yearFlag !== undefined && !/^(19|20|21)\d\d$/.test(yearFlag)) {
    return { error: "--year must be a four-digit year, e.g. 2026" };
  }
  if (yearFlag !== undefined && days !== undefined) return { error: "--year and --days can't be used together" };
  if (flags.open !== undefined && flags["no-open"] !== undefined)
    return { error: "--open and --no-open can't be used together" };
  return {
    out: resolve(stringFlag(flags, "out") ?? defaultProfileDir()),
    name,
    handle,
    timeZone,
    days,
    year: yearFlag === undefined ? undefined : Number(yearFlag),
    includeRecent: flags["include-recent"] === true,
    open: flags.open === true ? true : flags["no-open"] === true ? false : undefined,
    copy: flags["no-copy"] === true ? false : undefined,
    json: flags.json === true,
    root: stringFlag(flags, "root"),
    opencodeRoot: stringFlag(flags, "opencode-root"),
  };
}

export interface WindowedSessions {
  sessions: SessionSummary[];
  topLevel: number;
  /** Days at the end left out (0 when the recent week is in). */
  recentDaysLeftOut: number;
  /** True when leaving the last week out left too few sessions, so it was put back. */
  recentFallback: boolean;
}

/**
 * Keeps top-level sessions inside the window, and the sub-agents of the ones kept. Each kept
 * parent's `subAgentCount` is recounted from the sub-agent rows kept with it, so the child rows
 * stay the one source of truth: a sub-agent left out of the window is left out of every count.
 * A sub-agent also has to start before the window ends: a week-old session resumed today must not
 * bring today's date into the page through its new sub-agents.
 */
function keepWindow(all: readonly SessionSummary[], fromMs: number | undefined, toMs: number | undefined) {
  const kept = new Set<string>();
  for (const s of all) {
    if (s.isSubAgent) continue;
    const at = Date.parse(s.startedAt);
    if (Number.isNaN(at) || (fromMs !== undefined && at < fromMs) || (toMs !== undefined && at >= toMs)) continue;
    kept.add(s.id);
  }
  const children = all.filter(
    (s) => s.isSubAgent && s.parentId !== undefined && kept.has(s.parentId) && !startsAtOrAfter(s, toMs),
  );
  const childCount = new Map<string, number>();
  for (const c of children) childCount.set(c.parentId!, (childCount.get(c.parentId!) ?? 0) + 1);
  const parents = all
    .filter((s) => !s.isSubAgent && kept.has(s.id))
    .map((s) => ({ ...s, subAgentCount: childCount.get(s.id) ?? 0 }));
  const sessions = [...parents, ...children];
  return { sessions, topLevel: kept.size };
}

function startsAtOrAfter(s: SessionSummary, toMs: number | undefined): boolean {
  if (toMs === undefined) return false;
  const at = Date.parse(s.startedAt);
  return !Number.isNaN(at) && at >= toMs;
}

/** Milliseconds between UTC and the wall clock of timeZone at `ms` (positive east of UTC). */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(ms / 1000) * 1000;
}

/** The instant 1 January of `year` begins in timeZone. */
export function startOfYearMs(year: number, timeZone: string): number {
  const wall = Date.UTC(year, 0, 1);
  let at = wall - zoneOffsetMs(wall, timeZone);
  at = wall - zoneOffsetMs(at, timeZone);
  return at;
}

/**
 * Applies --days or --year, and the recent-week rule. --days counts back from where the left-out week starts;
 * when the fallback puts that week back, it is added on top, so falling back never drops older sessions. Only
 * --include-recent counts --days back from now.
 */
export function windowSessions(
  all: readonly SessionSummary[],
  opts: { nowMs: number; days?: number; year?: { fromMs: number; toMs: number }; includeRecent: boolean },
): WindowedSessions {
  const fromMs = (endMs: number) =>
    opts.year?.fromMs ?? (opts.days === undefined ? undefined : endMs - opts.days * DAY_MS);
  const endMs = opts.year?.toMs;
  const cutMs = opts.nowMs - RECENT_DAYS_LEFT_OUT * DAY_MS;
  if (endMs !== undefined && endMs <= cutMs) {
    return { ...keepWindow(all, fromMs(endMs), endMs), recentDaysLeftOut: 0, recentFallback: false };
  }
  let fellBack = false;
  if (!opts.includeRecent) {
    const older = keepWindow(all, fromMs(cutMs), cutMs);
    if (older.topLevel >= MIN_TOP_LEVEL_SESSIONS) {
      const left =
        endMs === undefined
          ? RECENT_DAYS_LEFT_OUT
          : Math.min(RECENT_DAYS_LEFT_OUT, Math.ceil((endMs - cutMs) / DAY_MS));
      return { ...older, recentDaysLeftOut: left, recentFallback: false };
    }
    fellBack = true;
  }
  const every = keepWindow(all, fromMs(fellBack ? cutMs : opts.nowMs), endMs);
  return {
    ...every,
    recentDaysLeftOut: 0,
    recentFallback: fellBack && every.sessions.some((s) => !s.isSubAgent && startsAtOrAfter(s, cutMs)),
  };
}

/**
 * The earliest instant windowSessions can keep a top-level session from, or undefined when it can keep
 * any. Every branch there starts --days back from the cut (or from now with --include-recent), or at
 * the start of --year.
 */
export function windowStartBoundMs(opts: {
  nowMs: number;
  days?: number;
  year?: { fromMs: number; toMs: number };
  includeRecent: boolean;
}): number | undefined {
  if (opts.year) return opts.year.fromMs;
  if (opts.days === undefined) return undefined;
  const endMs = opts.includeRecent ? opts.nowMs : opts.nowMs - RECENT_DAYS_LEFT_OUT * DAY_MS;
  return endMs - opts.days * DAY_MS;
}

/**
 * Slack between a session's first event timestamp and its file's modification time, for clocks that
 * disagree; a file is left unread only when it was last written this long before the window opens.
 */
export const MTIME_SLACK_MS = DAY_MS;

function todayIn(timeZone: string, now: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Said on stderr when the page counts fewer sessions than were read, so the two numbers on screen agree: the
 * recent week left out (and how to put it back), sessions outside --days or --year, and sessions with no
 * readable start time.
 */
export function windowNotice(
  all: readonly SessionSummary[],
  windowed: WindowedSessions,
  opts: { nowMs: number; days?: number; year?: number; yearEndMs?: number },
): string | undefined {
  const top = all.filter((s) => !s.isSubAgent);
  if (windowed.topLevel >= top.length) return undefined;
  const n = (k: number) => k.toLocaleString("en-US");
  const days = windowed.recentDaysLeftOut;
  const cutMs = opts.nowMs - RECENT_DAYS_LEFT_OUT * DAY_MS;
  const recent =
    days > 0 ? top.filter((s) => startsAtOrAfter(s, cutMs) && !startsAtOrAfter(s, opts.yearEndMs)).length : 0;
  const undated = top.filter((s) => Number.isNaN(Date.parse(s.startedAt))).length;
  const outside = top.length - windowed.topLevel - recent - undated;
  const parts: string[] = [];
  if (recent > 0) {
    const ofYear = opts.year !== undefined && days < RECENT_DAYS_LEFT_OUT ? ` of ${opts.year}` : "";
    parts.push(
      `${n(recent)} from the last ${days === 1 ? "day" : `${days} days`}${ofYear}, so a public page doesn't show your most recent week (--include-recent puts them back)`,
    );
  }
  if (outside > 0) {
    const window = opts.year !== undefined ? `${opts.year}` : opts.days !== undefined ? `--days ${opts.days}` : "";
    parts.push(window ? `${n(outside)} outside ${window}` : `${n(outside)} others`);
  }
  if (undated > 0) parts.push(`${n(undated)} with no readable start time`);
  return `The page counts ${n(windowed.topLevel)} of the ${n(top.length)} sessions read. It leaves out ${parts.join(", and ")}.`;
}

/** Said on stderr, with or without --json, when the recent week had to be put back in. */
export function recentFallbackNotice(): string {
  return `Fewer than ${MIN_TOP_LEVEL_SESSIONS} sessions before the last ${RECENT_DAYS_LEFT_OUT} days, so the page includes them too.`;
}

/** What else the summary reports: the page opening in the browser, and where to post it. */
export interface SummaryExtras {
  opening?: boolean;
  share?: { site: string; href: string }[];
}

/** Printed right after the images line once card.png is on the clipboard. */
export const CLIPBOARD_LINE = "card.png is on your clipboard too: paste it straight into your post.";

/**
 * The friendly lines printed after the page is written; `images` when the share images were written too. The
 * clipboard line is not here: it is printed after the images line once the copy has finished, so the rest shows
 * at once even when a clipboard tool is slow.
 */
/** The last line of a profile run: the step from a one-off profile to memory for the agents it counted. */
export const SETUP_LINE =
  "Want your agents to pick up where your last session left off? Run `npx membral up` to set up Membral's memory on this machine.";

export function summaryLines(
  doc: ProfileDocument,
  htmlPath: string,
  images?: { card: string; story: string },
  { opening = false, share = [] }: SummaryExtras = {},
): string[] {
  const lines: string[] = [];
  const c = doc.classification;
  const type = c.status === "classified" ? getAiType(c.code) : undefined;
  if (c.status === "classified" && type) {
    lines.push(`You're ${type.code} · ${type.name}: ${type.headline}`);
  } else if (c.status === "not-enough-data") {
    lines.push(
      `Not enough sessions yet for an AI type (${c.topLevelSessions} of ${c.needed}); the page shows your counts so far.`,
    );
  }
  lines.push(
    opening
      ? `Your page, opening in your browser now: ${htmlPath} (with profile.json next to it)`
      : `Your page: ${htmlPath} (with profile.json next to it)`,
  );
  if (images) lines.push(`Images to post: ${images.card} (1200x630) and ${images.story} (1080x1920, for stories)`);
  for (const l of share) lines.push(`Post it on ${l.site}: ${l.href}`);
  lines.push("Host it anywhere: it is one file with no scripts and no outside requests.");
  lines.push("Nothing left this machine: counts only, read from your local agent logs.");
  lines.push(`Membral is open source. If you liked this, a star helps: ${REPO_URL}`);
  lines.push(SETUP_LINE);
  return lines;
}

/**
 * Whether to open the page in the browser. --open and --no-open decide; otherwise it opens only when a person is
 * likely at a screen to see it: not with --json (its output is for a program), not when stdout is piped or
 * redirected, not in CI, and not over SSH or on a Linux machine with no display, where a browser would open on
 * another screen or not at all.
 */
export function shouldOpenPage(opts: Pick<ProfileOptions, "open" | "json">, ctx: OpenContext): boolean {
  if (opts.open !== undefined) return opts.open;
  if (opts.json || !ctx.stdoutIsTTY) return false;
  const env = ctx.env;
  if (env.CI) return false;
  const display = Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY)
    return ctx.platform !== "darwin" && ctx.platform !== "win32" && display;
  if (ctx.platform !== "darwin" && ctx.platform !== "win32") return display;
  return true;
}

/** Runs `membral profile`. A --root without --opencode-root reads no opencode store, so a test root never reaches this machine's. */
export async function runProfile(rest: string[], deps: ProfileDeps = {}): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const parsed = parseProfileOptions(parseFlags(rest));
  if ("error" in parsed) {
    error(parsed.error);
    return 1;
  }
  const opts = parsed;
  const now = (deps.now ?? (() => new Date()))();
  const read = deps.read ?? readSessionSummaries;
  const year =
    opts.year === undefined
      ? undefined
      : { fromMs: startOfYearMs(opts.year, opts.timeZone), toMs: startOfYearMs(opts.year + 1, opts.timeZone) };
  const boundMs = windowStartBoundMs({
    nowMs: now.getTime(),
    days: opts.days,
    year,
    includeRecent: opts.includeRecent,
  });
  const progress = new ProfileProgress(
    deps.progress ?? {
      isTTY: process.stderr.isTTY === true,
      get columns() {
        return process.stderr.columns;
      },
      write: (chunk) => process.stderr.write(chunk),
    },
  );
  const claudeRoot = opts.root ?? DEFAULT_CLAUDE_ROOT();
  progress.looking(claudeRoot);
  const result = await read({
    claudeRoot,
    opencodeRoot: opts.opencodeRoot ?? (opts.root !== undefined ? null : undefined),
    warn: (m) => {
      progress.endLine();
      error(`  ! ${m}`);
    },
    writtenSinceMs: boundMs === undefined ? undefined : boundMs - MTIME_SLACK_MS,
    progress,
  });
  const windowed = windowSessions(result.sessions, {
    nowMs: now.getTime(),
    days: opts.days,
    year,
    includeRecent: opts.includeRecent,
  });
  if (windowed.topLevel === 0) {
    error(
      opts.year !== undefined
        ? `No Claude Code or opencode sessions in ${opts.year}, so there is nothing to show.`
        : opts.days === undefined
          ? "No Claude Code or opencode sessions found on this machine yet, so there is nothing to show."
          : `No Claude Code or opencode sessions in the last ${opts.days} days, so there is nothing to show.`,
    );
    return 1;
  }

  const stats = computeProfileStats(windowed.sessions, opts.timeZone);
  const doc = buildProfileDocument(stats, {
    generatedOn: todayIn(opts.timeZone, now),
    displayName: opts.name,
    handle: opts.handle,
    days: opts.days,
    year: opts.year,
    recentDaysLeftOut: windowed.recentDaysLeftOut,
  });
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  const htmlPath = join(opts.out, "index.html");
  mkdirSync(opts.out, { recursive: true });
  const cards = renderShareCards(doc);
  writeFileSync(htmlPath, renderProfilePage(doc, cards));
  writeFileSync(join(opts.out, "profile.json"), json);
  const cardPath = join(opts.out, "card.png");
  const storyPath = join(opts.out, "story.png");
  const images = cards ? { card: cardPath, story: storyPath } : undefined;
  if (cards) {
    writeFileSync(cardPath, cards.card);
    writeFileSync(storyPath, cards.story);
  } else {
    rmSync(cardPath, { force: true });
    rmSync(storyPath, { force: true });
  }

  const ctx: OpenContext = deps.openContext ?? {
    stdoutIsTTY: process.stdout.isTTY === true,
    env: process.env,
    platform: process.platform,
  };
  const open = shouldOpenPage(opts, ctx);
  if (windowed.recentFallback) error(recentFallbackNotice());
  const notice = windowNotice(result.sessions, windowed, {
    nowMs: now.getTime(),
    days: opts.days,
    year: opts.year,
    yearEndMs: year?.toMs,
  });
  if (notice) error(notice);
  if (opts.json) {
    (deps.print ?? ((t: string) => process.stdout.write(t)))(json);
  } else {
    const copying =
      images !== undefined && shouldCopyImage(opts, ctx)
        ? (deps.copyImage ?? copyImageToClipboard)(images.card, ctx)
        : Promise.resolve(false);
    const text = shareText(doc);
    const code = doc.classification.status === "classified" ? doc.classification.code : undefined;
    const share =
      text && code ? shareLinks(text, typeUrl(code)).filter((l) => l.site === "LinkedIn" || l.site === "X") : [];
    const lines = summaryLines(doc, htmlPath, images, { opening: open, share });
    // Everything up to the images prints at once; the clipboard line follows them once the copy is done.
    const at = lines.findIndex((l) => l.startsWith("Images to post")) + 1 || lines.length;
    for (const line of lines.slice(0, at)) log(line);
    if (await copying) log(CLIPBOARD_LINE);
    for (const line of lines.slice(at)) log(line);
  }
  if (open) (deps.open ?? openInBrowser)(htmlPath);
  return 0;
}

export const profileCommand: Command = {
  name: "profile",
  async run(rest) {
    const code = await runProfile(rest);
    if (code !== 0) process.exitCode = code;
  },
  help: HELP.profile,
};
