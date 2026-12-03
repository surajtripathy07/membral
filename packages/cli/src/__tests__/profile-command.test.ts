import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeProfileStats, earnedBadges, type SessionSummary } from "@membral/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFlags } from "../args.js";
import {
  CLIPBOARD_LINE,
  MTIME_SLACK_MS,
  parseProfileOptions,
  RECENT_DAYS_LEFT_OUT,
  recentFallbackNotice,
  runProfile,
  shouldOpenPage,
  startOfYearMs,
  summaryLines,
  windowNotice,
  windowSessions,
  windowStartBoundMs,
} from "../commands/profile.js";
import { browserOpener, openInBrowser } from "../open-browser.js";
import { readSessionSummaries } from "../profile-reader.js";
import { FIXTURE_SECRETS, writeDailySessions } from "./fixtures/profile-logs.js";

const NOW = new Date("2026-11-30T12:00:00Z");
const DAY = 86_400_000;

function summary(daysAgo: number, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: `s-${daysAgo}-${Math.random()}`,
    source: "claude-code",
    startedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
    modelTier: "opus",
    isSubAgent: false,
    userPrompts: 3,
    assistantTurns: 9,
    toolCalls: 4,
    extensions: { rb: 2 },
    tokens: { input: 10, output: 10, cacheRead: 70, cacheCreation: 10 },
    subAgentCount: 0,
    ...overrides,
  };
}

describe("parseProfileOptions", () => {
  const parse = (argv: string[]) => parseProfileOptions(parseFlags(argv));

  it("defaults to ~/.membral/profile, the system zone, all history and the recent week left out", () => {
    const opts = parse([]);
    if ("error" in opts) throw new Error(opts.error);
    expect(opts.out).toMatch(/\.membral[/\\]profile$/);
    expect(opts.timeZone).toBeTruthy();
    expect(opts.days).toBeUndefined();
    expect(opts.includeRecent).toBe(false);
    expect(opts.json).toBe(false);
    expect(opts.open).toBeUndefined();
    expect(opts.name).toBeUndefined();
    expect(opts.handle).toBeUndefined();
  });

  it("reads every flag", () => {
    const opts = parse([
      "--out",
      "/tmp/x",
      "--name",
      "Ada Example",
      "--handle",
      "@ada.example",
      "--tz",
      "Asia/Kolkata",
      "--days",
      "90",
      "--include-recent",
      "--open",
      "--json",
    ]);
    expect(opts).toMatchObject({
      out: resolve("/tmp/x"),
      name: "Ada Example",
      handle: "ada.example",
      timeZone: "Asia/Kolkata",
      days: 90,
      includeRecent: true,
      open: true,
      json: true,
    });
  });

  it.each([
    [["--tz", "Mars/Base"], /not an IANA time zone/],
    [["--days", "0"], /whole number/],
    [["--days", "2.5"], /whole number/],
    [["--handle", "no spaces please"], /--handle/],
    [["--handle", "<script>"], /--handle/],
    [["--name", "x".repeat(61)], /--name/],
    [["--out"], /--out needs a value/],
    [["--year"], /--year needs a value/],
    [["--year", "26"], /four-digit year/],
    [["--year", "2026.5"], /four-digit year/],
    [["--year", "2026", "--days", "30"], /can't be used together/],
  ])("rejects %j", (argv, message) => {
    const opts = parse(argv as string[]);
    expect("error" in opts && opts.error).toMatch(message as RegExp);
  });
});

describe("--year", () => {
  it("reads --no-open, and refuses it together with --open", () => {
    const parse = (argv: string[]) => parseProfileOptions(parseFlags(argv));
    expect(parse(["--no-open"])).toMatchObject({ open: false });
    expect(parse(["--no-copy"])).toMatchObject({ copy: false });
    expect(parse([])).toMatchObject({ copy: undefined });
    expect(parse(["--open"])).toMatchObject({ open: true });
    expect(parse(["--open", "--no-open"])).toEqual({ error: "--open and --no-open can't be used together" });
  });

  it("reads a four-digit year", () => {
    const opts = parseProfileOptions(parseFlags(["--year", "2026"]));
    expect("error" in opts ? opts.error : opts.year).toBe(2026);
  });

  it.each([
    ["UTC", "2026-01-01T00:00:00.000Z"],
    ["Asia/Kolkata", "2025-12-31T18:30:00.000Z"],
    ["America/New_York", "2026-01-01T05:00:00.000Z"],
    ["Pacific/Auckland", "2025-12-31T11:00:00.000Z"],
  ])("starts 2026 at local midnight in %s", (zone, iso) => {
    expect(new Date(startOfYearMs(2026, zone)).toISOString()).toBe(iso);
  });
});

describe("windowSessions", () => {
  const ten = Array.from({ length: 10 }, (_, i) => summary(10 + i));

  it("leaves out the last 7 days when enough older sessions remain, and their sub-agents with them", () => {
    const recent = summary(2, { id: "recent", subAgentCount: 1 });
    const kid = summary(2, { id: "kid", isSubAgent: true, parentId: "recent" });
    const w = windowSessions([...ten, recent, kid], { nowMs: NOW.getTime(), includeRecent: false });
    expect(w.topLevel).toBe(10);
    expect(w.sessions.map((s) => s.id)).not.toContain("recent");
    expect(w.sessions.map((s) => s.id)).not.toContain("kid");
    expect(w.recentDaysLeftOut).toBe(RECENT_DAYS_LEFT_OUT);
    expect(w.recentFallback).toBe(false);
  });

  it("leaves out this week's sub-agents of an older session that was resumed", () => {
    const old = summary(12, { id: "old", subAgentCount: 2 });
    const oldKid = summary(12, { id: "old-kid", isSubAgent: true, parentId: "old" });
    const newKid = summary(1, { id: "new-kid", isSubAgent: true, parentId: "old" });
    const w = windowSessions([...ten, old, oldKid, newKid], { nowMs: NOW.getTime(), includeRecent: false });
    const ids = w.sessions.map((s) => s.id);
    expect(ids).toContain("old-kid");
    expect(ids).not.toContain("new-kid");
  });

  it("recounts a parent's sub-agents from the ones kept, so this week's crew never counts", () => {
    // Twelve sessions 10..21 days old; the oldest sent out 60 sub-agents, all started today.
    const twelve = Array.from({ length: 12 }, (_, i) => summary(10 + i, { id: `p${i}` }));
    twelve[11] = { ...twelve[11], subAgentCount: 60 };
    const crew = Array.from({ length: 60 }, (_, i) =>
      summary(0, { id: `crew-${i}`, isSubAgent: true, parentId: "p11", modelTier: "haiku" }),
    );
    const all = [...twelve, ...crew];
    const w = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: false });
    expect(w.recentDaysLeftOut).toBe(RECENT_DAYS_LEFT_OUT);
    expect(w.sessions.filter((s) => s.isSubAgent)).toEqual([]);
    expect(w.sessions.find((s) => s.id === "p11")?.subAgentCount).toBe(0);
    expect(all.find((s) => s.id === "p11")?.subAgentCount).toBe(60); // the input is left as it was
    const stats = computeProfileStats(w.sessions, "UTC");
    expect(stats.totals.subAgents).toBe(0);
    expect(stats.records.mostSubAgentsInOneSession).toBe(0);
    expect(stats.axes.delegationShare).toBe(0);
    expect(stats.monthly.every((m) => m.subAgents === 0)).toBe(true);
    expect(earnedBadges(stats).map((b) => b.id)).not.toContain("big-crew");
  });

  it("keeps the old sub-agents of a resumed session and drops only this week's from its count", () => {
    const parent = summary(12, { id: "resumed", subAgentCount: 5 });
    const oldKids = [12, 11, 9].map((d, i) => summary(d, { id: `old-${i}`, isSubAgent: true, parentId: "resumed" }));
    const newKids = [3, 0].map((d, i) => summary(d, { id: `new-${i}`, isSubAgent: true, parentId: "resumed" }));
    const all = [...ten, parent, ...oldKids, ...newKids];
    const w = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: false });
    expect(w.sessions.find((s) => s.id === "resumed")?.subAgentCount).toBe(3);
    expect(w.sessions.filter((s) => s.isSubAgent).map((s) => s.id)).toEqual(["old-0", "old-1", "old-2"]);
    const stats = computeProfileStats(w.sessions, "UTC");
    expect(stats.totals.subAgents).toBe(3);
    expect(stats.records.mostSubAgentsInOneSession).toBe(3);
    expect(stats.axes.delegationShare).toBeCloseTo(1 / 11);
    // With the recent week in, all five count again.
    const every = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: true });
    expect(every.sessions.find((s) => s.id === "resumed")?.subAgentCount).toBe(5);
    expect(computeProfileStats(every.sessions, "UTC").totals.subAgents).toBe(5);
  });

  it("puts the recent week back when leaving it out would leave fewer than 10 sessions", () => {
    const w = windowSessions([...ten.slice(0, 9), summary(1)], { nowMs: NOW.getTime(), includeRecent: false });
    expect(w.topLevel).toBe(10);
    expect(w.recentDaysLeftOut).toBe(0);
    expect(w.recentFallback).toBe(true);
  });

  it("--include-recent keeps everything without calling it a fallback; --days trims the start", () => {
    const all = [...ten, summary(1), summary(400)];
    const w = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: true });
    expect(w.topLevel).toBe(12);
    expect(w.recentFallback).toBe(false);
    const recentYear = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: true, days: 365 });
    expect(recentYear.topLevel).toBe(11);
  });

  it("--days counts back from where the left-out week starts", () => {
    const all = [...ten, summary(35, { id: "d35" }), summary(40, { id: "d40" })];
    const w = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: false, days: 30 });
    const ids = w.sessions.map((s) => s.id);
    expect(ids).toContain("d35");
    expect(ids).not.toContain("d40");
    expect(w.recentDaysLeftOut).toBe(RECENT_DAYS_LEFT_OUT);
    const fromNow = windowSessions(all, { nowMs: NOW.getTime(), includeRecent: true, days: 30 });
    expect(fromNow.sessions.map((s) => s.id)).not.toContain("d35");
  });

  it("--days 3 reads the 3 days before the left-out week instead of always falling back", () => {
    const before = Array.from({ length: 10 }, (_, i) => summary(7.5 + i * 0.2));
    const w = windowSessions([...before, summary(1, { id: "recent" })], {
      nowMs: NOW.getTime(),
      includeRecent: false,
      days: 3,
    });
    expect(w.topLevel).toBe(10);
    expect(w.sessions.map((s) => s.id)).not.toContain("recent");
    expect(w.recentDaysLeftOut).toBe(RECENT_DAYS_LEFT_OUT);
    expect(w.recentFallback).toBe(false);
  });

  it("--days 3 falls back by adding the recent week to the 3 days before it, keeping those too", () => {
    const before = Array.from({ length: 9 }, (_, i) => summary(8 + i * 0.25));
    const recent = [summary(1, { id: "r1" }), summary(2, { id: "r2" })];
    const w = windowSessions([...before, ...recent], { nowMs: NOW.getTime(), includeRecent: false, days: 3 });
    expect(w.topLevel).toBe(11);
    expect(w.sessions.map((s) => s.id)).toEqual(expect.arrayContaining(["r1", "r2"]));
    expect(w.recentDaysLeftOut).toBe(0);
    expect(w.recentFallback).toBe(true);
  });

  it("--days 30 falls back by adding the recent week, never dropping the older sessions it counted", () => {
    const older = Array.from({ length: 9 }, (_, i) => summary(31 + (i * 5) / 8, { id: `old-${i}` }));
    const recent = [1, 2, 3].map((d) => summary(d, { id: `r${d}` }));
    const w = windowSessions([...older, ...recent], { nowMs: NOW.getTime(), includeRecent: false, days: 30 });
    expect(w.topLevel).toBe(12);
    expect(w.recentDaysLeftOut).toBe(0);
    expect(w.recentFallback).toBe(true);
  });

  it("does not call it a fallback when the last week had no sessions to put back", () => {
    const w = windowSessions(ten.slice(0, 5), { nowMs: NOW.getTime(), includeRecent: false });
    expect(w.topLevel).toBe(5);
    expect(w.recentFallback).toBe(false);
  });

  it("--year keeps only that year, and still leaves out the last 7 days of the current one", () => {
    const year = { fromMs: Date.UTC(2026, 0, 1), toMs: Date.UTC(2027, 0, 1) };
    const lastYear = summary(0, { id: "last-year", startedAt: "2025-12-31T23:30:00Z" });
    const w = windowSessions([...ten, summary(2, { id: "recent" }), lastYear], {
      nowMs: NOW.getTime(),
      year,
      includeRecent: false,
    });
    expect(w.topLevel).toBe(10);
    expect(w.sessions.map((s) => s.id)).not.toContain("last-year");
    expect(w.sessions.map((s) => s.id)).not.toContain("recent");
    expect(w.recentDaysLeftOut).toBe(RECENT_DAYS_LEFT_OUT);
  });

  it("--year reports only the days of the year that were cut, when the year ended inside the last week", () => {
    const year = { fromMs: Date.UTC(2026, 0, 1), toMs: Date.UTC(2027, 0, 1) };
    const w = windowSessions(
      Array.from({ length: 10 }, (_, i) => summary(10 + i)),
      { nowMs: Date.UTC(2027, 0, 3), year, includeRecent: false },
    );
    expect(w.recentDaysLeftOut).toBe(5);
  });

  it("--year for a year that is over keeps all of it, with no recent days left out", () => {
    const year = { fromMs: Date.UTC(2025, 0, 1), toMs: Date.UTC(2026, 0, 1) };
    const nye = summary(0, { startedAt: "2025-12-31T23:30:00Z" });
    const w = windowSessions([...ten, nye], { nowMs: Date.UTC(2026, 0, 20), year, includeRecent: false });
    expect(w.topLevel).toBe(1);
    expect(w.recentDaysLeftOut).toBe(0);
    expect(w.recentFallback).toBe(false);
  });

  it("drops sessions with an unreadable start time", () => {
    const w = windowSessions([summary(20, { startedAt: "nope" })], { nowMs: NOW.getTime(), includeRecent: true });
    expect(w.topLevel).toBe(0);
  });
});

describe("windowNotice", () => {
  const ten = Array.from({ length: 10 }, (_, i) => summary(10 + i));
  const opts = { nowMs: NOW.getTime() };

  it("says how many sessions the left-out week holds, and how to put them back", () => {
    const all = [...ten, summary(1), summary(2), summary(3, { isSubAgent: true })];
    const w = windowSessions(all, { ...opts, includeRecent: false });
    expect(windowNotice(all, w, opts)).toBe(
      "The page counts 10 of the 12 sessions read. It leaves out 2 from the last 7 days, so a public page doesn't show your most recent week (--include-recent puts them back).",
    );
  });

  it("says nothing when the page counts every session read", () => {
    const all = [...ten, summary(1)];
    expect(windowNotice(all, windowSessions(all, { ...opts, includeRecent: true }), opts)).toBeUndefined();
    expect(windowNotice(ten, windowSessions(ten, { ...opts, includeRecent: false }), opts)).toBeUndefined();
  });

  it("names --days for sessions older than the window", () => {
    const all = [...ten, summary(1), summary(40), summary(50)];
    const w = windowSessions(all, { ...opts, includeRecent: false, days: 30 });
    expect(windowNotice(all, w, { ...opts, days: 30 })).toBe(
      "The page counts 10 of the 13 sessions read. It leaves out 1 from the last 7 days, so a public page doesn't show your most recent week (--include-recent puts them back), and 2 outside --days 30.",
    );
  });

  it("names the year for sessions outside --year, and counts the left-out week only inside that year", () => {
    const year = { fromMs: Date.UTC(2026, 0, 1), toMs: Date.UTC(2027, 0, 1) };
    const all = [...ten, summary(2), summary(0, { startedAt: "2025-12-31T23:30:00Z" })];
    const w = windowSessions(all, { ...opts, year, includeRecent: false });
    expect(windowNotice(all, w, { ...opts, year: 2026, yearEndMs: year.toMs })).toBe(
      "The page counts 10 of the 12 sessions read. It leaves out 1 from the last 7 days, so a public page doesn't show your most recent week (--include-recent puts them back), and 1 outside 2026.",
    );
  });

  it("names the year's last days when a --year page's year ended inside the left-out week", () => {
    const year = { fromMs: Date.UTC(2026, 0, 1), toMs: Date.UTC(2027, 0, 1) };
    const now = { nowMs: Date.UTC(2027, 0, 3) };
    const dec = Array.from({ length: 10 }, (_, i) => summary(0, { startedAt: `2026-12-${10 + i}T12:00:00Z` }));
    const all = [
      ...dec,
      summary(0, { startedAt: "2026-12-30T12:00:00Z" }),
      summary(0, { startedAt: "2027-01-02T12:00:00Z" }),
    ];
    const w = windowSessions(all, { ...now, year, includeRecent: false });
    expect(w.recentDaysLeftOut).toBe(5);
    expect(windowNotice(all, w, { ...now, year: 2026, yearEndMs: year.toMs })).toBe(
      "The page counts 10 of the 12 sessions read. It leaves out 1 from the last 5 days of 2026, so a public page doesn't show your most recent week (--include-recent puts them back), and 1 outside 2026.",
    );
  });

  it("counts sessions with no readable start time on their own, not against a window", () => {
    const all = [...ten, summary(1), summary(20, { startedAt: "nope" })];
    expect(windowNotice(all, windowSessions(all, { ...opts, includeRecent: true }), opts)).toBe(
      "The page counts 11 of the 12 sessions read. It leaves out 1 with no readable start time.",
    );
    const w = windowSessions(all, { ...opts, includeRecent: false, days: 30 });
    expect(windowNotice(all, w, { ...opts, days: 30 })).toBe(
      "The page counts 10 of the 12 sessions read. It leaves out 1 from the last 7 days, so a public page doesn't show your most recent week (--include-recent puts them back), and 1 with no readable start time.",
    );
  });

  it("does not count the week as left out once it fell back to including it", () => {
    const all = [...ten.slice(0, 9), summary(1), summary(400)];
    const w = windowSessions(all, { ...opts, includeRecent: false, days: 365 });
    expect(w.recentFallback).toBe(true);
    expect(windowNotice(all, w, { ...opts, days: 365 })).toBe(
      "The page counts 10 of the 11 sessions read. It leaves out 1 outside --days 365.",
    );
  });
});

describe("windowStartBoundMs", () => {
  it("is never later than a top-level session windowSessions keeps", () => {
    let seed = 11;
    const r = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const year = { fromMs: startOfYearMs(2026, "UTC"), toMs: startOfYearMs(2027, "UTC") };
    const lastYear = { fromMs: startOfYearMs(2025, "UTC"), toMs: startOfYearMs(2026, "UTC") };
    for (let run = 0; run < 400; run++) {
      const all = Array.from({ length: Math.floor(r() * 30) }, () => summary(r() * 500));
      const opts = {
        nowMs: NOW.getTime(),
        includeRecent: r() < 0.5,
        ...(r() < 0.3 ? { year: r() < 0.5 ? year : lastYear } : r() < 0.7 ? { days: 1 + Math.floor(r() * 120) } : {}),
      };
      const bound = windowStartBoundMs(opts);
      const kept = windowSessions(all, opts).sessions.filter((s) => !s.isSubAgent);
      if (bound === undefined) continue;
      for (const s of kept) expect(Date.parse(s.startedAt)).toBeGreaterThanOrEqual(bound);
    }
  });

  it("is open-ended with no --days or --year", () => {
    expect(windowStartBoundMs({ nowMs: NOW.getTime(), includeRecent: false })).toBeUndefined();
  });
});

describe("runProfile", () => {
  let root: string;
  let out: string;
  let logs: string[];
  let errors: string[];
  let progress: string[];
  const fetchSpy = vi.fn(async () => {
    throw new Error("network is not allowed in membral profile");
  });
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "membral-profile-logs-"));
    out = mkdtempSync(join(tmpdir(), "membral-profile-out-"));
    logs = [];
    errors = [];
    progress = [];
    fetchSpy.mockClear();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  const run = (argv: string[], deps: Parameters<typeof runProfile>[1] = {}) =>
    runProfile(["--root", root, "--out", out, "--tz", "UTC", ...argv], {
      now: () => NOW,
      log: (l) => logs.push(l),
      error: (l) => errors.push(l),
      progress: { isTTY: false, write: (c) => progress.push(c) },
      openContext: { stdoutIsTTY: false, env: {}, platform: "darwin" },
      ...deps,
    });

  it("writes index.html and a versioned profile.json from fixture logs, with no network", async () => {
    writeDailySessions(root, NOW, 14, 10, { subAgents: 1 });
    const code = await run(["--name", "Ada Example", "--handle", "ada"]);
    expect(code).toBe(0);
    const html = readFileSync(join(out, "index.html"), "utf8");
    const doc = JSON.parse(readFileSync(join(out, "profile.json"), "utf8"));
    expect(doc.version).toBe(1);
    expect(doc.displayName).toBe("Ada Example");
    expect(doc.handle).toBe("ada");
    expect(doc.stats.totals.topLevelSessions).toBe(14);
    expect(doc.stats.totals.subAgents).toBe(14);
    expect(doc.classification.status).toBe("classified");
    expect(doc.window).toEqual({ recentDaysLeftOut: 7 });
    expect(html).toContain("Ada Example&#39;s AI profile");
    expect(html).toContain('<div class="handle">@ada · ');
    expect(html).not.toContain("membral.me/@");
    expect(logs[0]).toMatch(/^You're [OH][BT][DL][SR] · The /);
    expect(logs.some((l) => l.includes(join(out, "index.html")))).toBe(true);
    expect(logs.some((l) => l.includes(join(out, "card.png")) && l.includes(join(out, "story.png")))).toBe(true);
    expect(logs.at(-2)).toBe(
      "Membral is open source. If you liked this, a star helps: https://github.com/surajtripathy07/membral",
    );
    expect(logs.at(-1)).toBe(
      "Want your agents to pick up where your last session left off? Run `npx membral up` to set up Membral's memory on this machine.",
    );
    expect(logs.length).toBeLessThanOrEqual(10);
    // Not at a terminal, so the card stays off the clipboard; the share links print either way.
    expect(logs.some((l) => l.includes("clipboard"))).toBe(false);
    expect(logs.filter((l) => l.startsWith("Post it on ")).map((l) => l.split(":")[0])).toEqual([
      "Post it on LinkedIn",
      "Post it on X",
    ]);
    for (const [file, width, height] of [
      ["card.png", 1200, 630],
      ["story.png", 1080, 1920],
    ] as const) {
      const png = readFileSync(join(out, file));
      expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const secret of FIXTURE_SECRETS) {
      expect(html).not.toContain(secret);
      expect(JSON.stringify(doc)).not.toContain(secret);
    }
  });

  it("leaves the last 7 days out by default and keeps them with --include-recent", async () => {
    writeDailySessions(root, NOW, 12, 8); // 8..19 days ago
    writeDailySessions(root, NOW, 3, 1); // 1..3 days ago
    await run(["--json"], { print: () => {} });
    expect(JSON.parse(readFileSync(join(out, "profile.json"), "utf8")).stats.totals.topLevelSessions).toBe(12);
    await run(["--json", "--include-recent"], { print: () => {} });
    const doc = JSON.parse(readFileSync(join(out, "profile.json"), "utf8"));
    expect(doc.stats.totals.topLevelSessions).toBe(15);
    expect(doc.window.recentDaysLeftOut).toBe(0);
  });

  it("includes the recent week and says so on stderr when too few older sessions remain", async () => {
    writeDailySessions(root, NOW, 5, 10);
    writeDailySessions(root, NOW, 6, 1);
    expect(await run([])).toBe(0);
    expect(errors).toEqual([recentFallbackNotice()]);
    expect(recentFallbackNotice()).toBe(
      "Fewer than 10 sessions before the last 7 days, so the page includes them too.",
    );
    expect(logs.some((l) => l.startsWith("Fewer than"))).toBe(false);
    expect(logs[0]).toMatch(/^You're /);
  });

  it("--json still says the recent week was put back, on stderr, and keeps stdout pure JSON", async () => {
    writeDailySessions(root, NOW, 5, 10);
    writeDailySessions(root, NOW, 6, 1);
    const printed: string[] = [];
    expect(await run(["--json"], { print: (t) => printed.push(t) })).toBe(0);
    expect(errors).toEqual([recentFallbackNotice()]);
    expect(logs).toEqual([]);
    const doc = JSON.parse(printed.join(""));
    expect(doc.window.recentDaysLeftOut).toBe(0);
  });

  it("gives no fallback notice when all 5 sessions are older than the last week", async () => {
    writeDailySessions(root, NOW, 5, 10);
    expect(await run([])).toBe(0);
    expect(errors).toEqual([]);
  });

  it("says on stderr how many sessions the left-out week holds, and nothing when --include-recent keeps it", async () => {
    writeDailySessions(root, NOW, 12, 8);
    writeDailySessions(root, NOW, 3, 1);
    const notice =
      "The page counts 12 of the 15 sessions read. It leaves out 3 from the last 7 days, so a public page doesn't show your most recent week (--include-recent puts them back).";
    await run(["--json"], { print: () => {} });
    expect(errors).toEqual([notice]);
    await run(["--json", "--include-recent"], { print: () => {} });
    expect(errors).toEqual([notice]);
    await run([]);
    expect(errors).toEqual([notice, notice]);
  });

  it("writes a page that says there is not enough data yet under ten sessions", async () => {
    writeDailySessions(root, NOW, 4, 10);
    expect(await run([])).toBe(0);
    expect(logs[0]).toBe("Not enough sessions yet for an AI type (4 of 10); the page shows your counts so far.");
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).toContain("My AI type: not enough sessions yet");
    expect(html).toContain("My AI profile");
    expect(existsSync(join(out, "card.png"))).toBe(false);
    expect(logs.some((l) => l.startsWith("Images to post"))).toBe(false);
  });

  it("removes the images an earlier run left when this run has no AI type", async () => {
    writeDailySessions(root, NOW, 12, 400);
    writeDailySessions(root, NOW, 3, 10);
    expect(await run([])).toBe(0);
    expect(existsSync(join(out, "card.png"))).toBe(true);
    expect(existsSync(join(out, "story.png"))).toBe(true);
    expect(await run(["--year", "2026"])).toBe(0);
    expect(JSON.parse(readFileSync(join(out, "profile.json"), "utf8")).classification.status).toBe("not-enough-data");
    expect(existsSync(join(out, "card.png"))).toBe(false);
    expect(existsSync(join(out, "story.png"))).toBe(false);
  });

  it("--year makes the page about that year and leaves the rest of history out", async () => {
    writeDailySessions(root, NOW, 12, 10);
    writeDailySessions(root, NOW, 3, 400);
    expect(await run(["--year", "2026"])).toBe(0);
    const doc = JSON.parse(readFileSync(join(out, "profile.json"), "utf8"));
    expect(doc.window).toEqual({ year: 2026, recentDaysLeftOut: 7 });
    expect(doc.stats.totals.topLevelSessions).toBe(12);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("<title>My 2026 with AI agents: ");
    expect(await run(["--year", "2024"])).toBe(1);
    expect(errors.at(-1)).toBe("No Claude Code or opencode sessions in 2024, so there is nothing to show.");
  });

  it("--json prints profile.json to stdout instead of the friendly lines", async () => {
    writeDailySessions(root, NOW, 11, 10);
    const printed: string[] = [];
    expect(await run(["--json"], { print: (t) => printed.push(t) })).toBe(0);
    expect(JSON.parse(printed.join("")).version).toBe(1);
    expect(logs).toEqual([]);
  });

  it("opens the page by itself at a terminal and says so, but not with --json or --no-open", async () => {
    writeDailySessions(root, NOW, 14, 10);
    const tty = { stdoutIsTTY: true, env: {}, platform: "darwin" as const };
    const opened: string[] = [];
    expect(await run([], { open: (p) => opened.push(p), openContext: tty })).toBe(0);
    expect(opened).toEqual([join(out, "index.html")]);
    expect(logs).toContain(
      `Your page, opening in your browser now: ${join(out, "index.html")} (with profile.json next to it)`,
    );
    expect(logs.some((l) => l.includes(join(out, "card.png")))).toBe(true);
    await run(["--json"], { open: (p) => opened.push(p), openContext: tty, print: () => {} });
    await run(["--no-open"], { open: (p) => opened.push(p), openContext: tty });
    expect(opened).toHaveLength(1);
  });

  it("puts card.png on the clipboard at a terminal and says so, but not with --no-copy, --json or when piped", async () => {
    writeDailySessions(root, NOW, 14, 10);
    const tty = { stdoutIsTTY: true, env: {}, platform: "darwin" as const };
    const copied: string[] = [];
    const copyImage = async (p: string) => {
      copied.push(p);
      return true;
    };
    expect(await run([], { open: () => {}, openContext: tty, copyImage })).toBe(0);
    expect(copied).toEqual([join(out, "card.png")]);
    // the clipboard line comes right after the images line
    const images = logs.findIndex((l) => l.startsWith("Images to post"));
    expect(logs[images + 1]).toBe(CLIPBOARD_LINE);
    const x = logs.find((l) => l.startsWith("Post it on X: "));
    const url = new URL(x?.slice("Post it on X: ".length) ?? "");
    expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
    expect(url.searchParams.get("text")).toMatch(
      /^My AI type is [OH][BT][DL][SR], the .+: 14 sessions and .+ tokens \(about \$[\d.,]+[KM]? at API prices\) so far\. What's yours\? npx membral@latest profile$/,
    );
    expect(url.searchParams.get("url")).toMatch(/^https:\/\/membral\.me\/types\/[ohbtdlsr]{4}$/);
    expect(logs.at(-1)).toBe(
      "Want your agents to pick up where your last session left off? Run `npx membral up` to set up Membral's memory on this machine.",
    );

    logs = [];
    await run(["--no-copy"], { open: () => {}, openContext: tty, copyImage });
    await run(["--json"], { open: () => {}, openContext: tty, copyImage, print: () => {} });
    await run([], { open: () => {}, openContext: { ...tty, stdoutIsTTY: false }, copyImage });
    expect(copied).toHaveLength(1);
    expect(logs.some((l) => l.includes("clipboard"))).toBe(false);
  });

  it("says nothing about the clipboard when the copy fails", async () => {
    writeDailySessions(root, NOW, 14, 10);
    const tty = { stdoutIsTTY: true, env: {}, platform: "darwin" as const };
    expect(await run([], { open: () => {}, openContext: tty, copyImage: async () => false })).toBe(0);
    expect(logs.some((l) => l.includes("clipboard"))).toBe(false);
    expect(errors).toEqual([]);
  });

  it("puts the share images in the page it writes, the same bytes as card.png and story.png", async () => {
    writeDailySessions(root, NOW, 14, 10);
    expect(await run([])).toBe(0);
    const html = readFileSync(join(out, "index.html"), "utf8");
    for (const file of ["card.png", "story.png"]) {
      expect(html).toContain(`data:image/png;base64,${readFileSync(join(out, file)).toString("base64")}`);
    }
  });

  it("--open opens the written page; --days trims history", async () => {
    writeDailySessions(root, NOW, 11, 10);
    writeDailySessions(root, NOW, 3, 200);
    const opened: string[] = [];
    expect(await run(["--open", "--days", "60"], { open: (p) => opened.push(p) })).toBe(0);
    expect(opened).toEqual([join(out, "index.html")]);
    const doc = JSON.parse(readFileSync(join(out, "profile.json"), "utf8"));
    expect(doc.stats.totals.topLevelSessions).toBe(11);
    expect(doc.window.days).toBe(60);
  });

  it("writes nothing and exits 1 when there are no sessions", async () => {
    rmSync(out, { recursive: true, force: true });
    expect(await run([])).toBe(1);
    expect(errors.join("\n")).toContain("No Claude Code or opencode sessions found");
    expect(existsSync(join(out, "index.html"))).toBe(false);
    expect(await run(["--days", "5"])).toBe(1);
    expect(errors.at(-1)).toContain("in the last 5 days");
  });

  it("exits 1 on a bad flag before reading anything", async () => {
    const read = vi.fn();
    expect(await run(["--tz", "Nowhere/Land"], { read })).toBe(1);
    expect(read).not.toHaveBeenCalled();
  });

  it("never reads this machine's opencode store when a test --root is given", async () => {
    const read = vi.fn(async () => ({ sessions: [], skipped: 0, sources: [] }));
    await run([], { read });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ claudeRoot: root, opencodeRoot: null }));
  });

  it("says what it reads on the progress stream, never on stdout, and --json stdout stays pure JSON", async () => {
    writeDailySessions(root, NOW, 14, 10, { subAgents: 1 });
    let printed = "";
    const code = await run(["--json"], { print: (t) => (printed += t) });
    expect(code).toBe(0);
    expect(JSON.parse(printed).version).toBe(1);
    expect(logs).toEqual([]);
    expect(errors).toEqual([]);
    const text = progress.join("");
    expect(text).toContain(`Looking for Claude Code logs in ${root}…`);
    expect(text).toMatch(/Found 14 Claude Code sessions \(\d+ KB\) to read\./);
    expect(text).toContain("Reading Claude Code logs: 100% · 14 of 14 sessions");
    expect(text).toMatch(/Counted 14 sessions and 14 sub-agents from Claude Code in \d+s\./);
  });

  it("leaves logs last written a day or more before --days opens unread", async () => {
    writeDailySessions(root, NOW, 14, 10);
    let writtenSinceMs: number | undefined;
    const code = await run(["--days", "20"], {
      read: async (o) => {
        writtenSinceMs = o.writtenSinceMs;
        return { sessions: [summary(12)], skipped: 0, sources: ["claude-code"] };
      },
    });
    expect(code).toBe(0);
    const windowOpens = NOW.getTime() - (RECENT_DAYS_LEFT_OUT + 20) * DAY;
    expect(writtenSinceMs).toBe(windowOpens - MTIME_SLACK_MS);
    await run([], {
      read: async (o) => {
        writtenSinceMs = o.writtenSinceMs;
        return { sessions: [summary(12)], skipped: 0, sources: ["claude-code"] };
      },
    });
    expect(writtenSinceMs).toBeUndefined();
  });

  it("gives the same profile.json when logs carry their real write times as when none is skipped", async () => {
    writeDailySessions(root, NOW, 30, 1, { subAgents: 1 });
    // Give every log the mtime of its last event, as Claude Code leaves it, so the date skip has
    // something to skip: the oldest sessions end well before --days 10 opens.
    const stamp = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) stamp(p);
        else if (e.name.endsWith(".jsonl")) {
          const last = readFileSync(p, "utf8").trim().split("\n").at(-1) ?? "{}";
          const at = new Date(JSON.parse(last).timestamp ?? NOW);
          utimesSync(p, at, at);
        }
      }
    };
    stamp(root);
    const leftOut: number[] = [];
    await run(["--days", "10", "--json"], {
      print: () => {},
      read: (o) =>
        readSessionSummaries({
          ...o,
          progress: { ...o.progress, claudeFound: (f) => leftOut.push(f.leftOutByDate) },
        }),
    });
    const skipped = readFileSync(join(out, "profile.json"), "utf8");
    await run(["--days", "10", "--json"], {
      print: () => {},
      read: (o) => readSessionSummaries({ ...o, writtenSinceMs: undefined }),
    });
    const unskipped = readFileSync(join(out, "profile.json"), "utf8");
    expect(leftOut[0]).toBeGreaterThan(0);
    expect(skipped).toBe(unskipped);
  });

  it("ends the in-place progress line before printing a reader warning", async () => {
    const chunks: string[] = [];
    await run([], {
      progress: { isTTY: true, write: (c) => chunks.push(c) },
      error: (l) => chunks.push(`ERR:${l}`),
      read: async (o) => {
        o.progress?.claudeFound?.({ sessions: 2, bytes: 10, leftOutByDate: 0 });
        o.progress?.claudeRead?.({ sessions: 1, bytes: 5 });
        o.warn?.("skipped 1 Claude Code transcript(s) that could not be read");
        return { sessions: [], skipped: 1, sources: [] };
      },
    });
    const at = chunks.findIndex((c) => c.startsWith("ERR:  ! skipped 1"));
    expect(chunks[at - 1]).toBe("\n");
  });
});

describe("summaryLines", () => {
  it("names the type, the page, hosting and that nothing left the machine", () => {
    const doc = {
      classification: { status: "classified", code: "HTLR", name: "The Explorer", axes: [] },
    } as unknown as Parameters<typeof summaryLines>[0];
    const lines = summaryLines(doc, "/p/index.html", { card: "/p/card.png", story: "/p/story.png" });
    expect(lines).toEqual([
      "You're HTLR · The Explorer: I explore with AI, one question at a time.",
      "Your page: /p/index.html (with profile.json next to it)",
      "Images to post: /p/card.png (1200x630) and /p/story.png (1080x1920, for stories)",
      "Host it anywhere: it is one file with no scripts and no outside requests.",
      "Nothing left this machine: counts only, read from your local agent logs.",
      "Membral is open source. If you liked this, a star helps: https://github.com/surajtripathy07/membral",
      "Want your agents to pick up where your last session left off? Run `npx membral up` to set up Membral's memory on this machine.",
    ]);
    expect(summaryLines(doc, "/p/index.html").some((l) => l.startsWith("Images to post"))).toBe(false);
  });

  it("adds the share links after the images, and ends with the star and then the setup line", () => {
    const doc = {
      classification: { status: "classified", code: "HTLR", name: "The Explorer", axes: [] },
    } as unknown as Parameters<typeof summaryLines>[0];
    const share = [
      { site: "LinkedIn", href: "https://www.linkedin.com/feed/?shareActive=true&text=a" },
      { site: "X", href: "https://x.com/intent/tweet?text=a&url=b" },
    ];
    const images = { card: "/p/card.png", story: "/p/story.png" };
    const lines = summaryLines(doc, "/p/index.html", images, { share });
    expect(lines.slice(2, 5)).toEqual([
      "Images to post: /p/card.png (1200x630) and /p/story.png (1080x1920, for stories)",
      "Post it on LinkedIn: https://www.linkedin.com/feed/?shareActive=true&text=a",
      "Post it on X: https://x.com/intent/tweet?text=a&url=b",
    ]);
    expect(lines.at(-2)).toMatch(/^Membral is open source\./);
    expect(lines.at(-1)).toBe(
      "Want your agents to pick up where your last session left off? Run `npx membral up` to set up Membral's memory on this machine.",
    );
    expect(lines.join("\n")).not.toContain("clipboard");
  });
});

describe("shouldOpenPage", () => {
  const at = (over: Partial<Parameters<typeof shouldOpenPage>[1]> = {}) => ({
    stdoutIsTTY: true,
    env: {},
    platform: "darwin" as NodeJS.Platform,
    ...over,
  });
  const auto = { open: undefined, json: false };

  it("opens by itself at a terminal on a Mac, on Windows and on a Linux desktop", () => {
    expect(shouldOpenPage(auto, at())).toBe(true);
    expect(shouldOpenPage(auto, at({ platform: "win32" }))).toBe(true);
    expect(shouldOpenPage(auto, at({ platform: "linux", env: { DISPLAY: ":0" } }))).toBe(true);
    expect(shouldOpenPage(auto, at({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }))).toBe(true);
  });

  it("stays shut with --json, when piped, in CI, over SSH and on a Linux machine with no display", () => {
    expect(shouldOpenPage({ open: undefined, json: true }, at())).toBe(false);
    expect(shouldOpenPage(auto, at({ stdoutIsTTY: false }))).toBe(false);
    expect(shouldOpenPage(auto, at({ env: { CI: "true" } }))).toBe(false);
    expect(shouldOpenPage(auto, at({ env: { SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" } }))).toBe(false);
    expect(shouldOpenPage(auto, at({ platform: "win32", env: { SSH_TTY: "/dev/pts/1" } }))).toBe(false);
    expect(shouldOpenPage(auto, at({ platform: "linux" }))).toBe(false);
  });

  it("opens over SSH on Linux only with a forwarded display", () => {
    expect(shouldOpenPage(auto, at({ platform: "linux", env: { SSH_CLIENT: "x", DISPLAY: "localhost:10.0" } }))).toBe(
      true,
    );
  });

  it("does what --open and --no-open say, whatever else holds", () => {
    expect(shouldOpenPage({ open: true, json: true }, at({ stdoutIsTTY: false, env: { CI: "1" } }))).toBe(true);
    expect(shouldOpenPage({ open: false, json: false }, at())).toBe(false);
  });
});

describe("openInBrowser", () => {
  const path = "C:\\Users\\a&b\\profile\\index.html";

  it.each([
    ["darwin", "open"],
    ["win32", "explorer.exe"],
    ["linux", "xdg-open"],
    ["freebsd", "xdg-open"],
  ] as const)("on %s runs %s with the path as its one argument", (platform, cmd) => {
    expect(browserOpener(path, platform)).toEqual([cmd, [path]]);
  });

  it("never goes through cmd or a shell", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const [cmd, args] = browserOpener(path, platform);
      expect(cmd).not.toMatch(/^(cmd|sh|bash|powershell)(\.exe)?$/i);
      expect(args).not.toContain("/c");
    }
    const run = vi.fn(() => ({ on: vi.fn(), unref: vi.fn() }));
    openInBrowser(path, run as never);
    expect(run).toHaveBeenCalledWith(
      expect.any(String),
      [path],
      expect.objectContaining({ shell: false, detached: true }),
    );
  });

  it("swallows a launcher that throws", () => {
    const run = vi.fn(() => {
      throw new Error("ENOENT");
    });
    expect(() => openInBrowser("/tmp/x.html", run as never)).not.toThrow();
  });
});

// The command must work with no account and no network: nothing it imports
// may read credentials, build an API client or open a socket.
describe("profile import chain", () => {
  const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const FORBIDDEN_MODULES = [
    "credentials",
    "code-session-upload",
    "lib/api-client",
    "device-auth",
    "login-command",
    "cli-config",
    "questionnaire",
    "known-sessions",
  ];
  const FORBIDDEN_BUILTINS = ["node:http", "node:https", "node:net", "node:tls", "node:dgram"];

  function walk(file: string, seen: Set<string>): void {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
      const spec = m[1];
      if (spec.startsWith(".")) walk(resolve(dirname(file), spec.replace(/\.js$/, ".ts")), seen);
      else seen.add(spec);
    }
  }

  it("reaches no auth, upload or network module", () => {
    const seen = new Set<string>();
    walk(join(SRC, "commands", "profile.ts"), seen);
    const local = [...seen].filter((s) => s.startsWith(SRC)).map((s) => s.slice(SRC.length + 1).replace(/\.ts$/, ""));
    expect(local).toEqual(
      expect.arrayContaining(["commands/profile", "profile-reader", "profile-page", "args", "help"]),
    );
    for (const name of FORBIDDEN_MODULES) expect(local).not.toContain(name);
    for (const builtin of FORBIDDEN_BUILTINS) expect(seen.has(builtin)).toBe(false);
    expect(seen.has("fetch")).toBe(false);
  });
});
