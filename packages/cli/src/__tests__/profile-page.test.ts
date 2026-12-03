import {
  buildProfileDocument,
  compactNumber,
  computeProfileStats,
  getAiType,
  type ProfileStats,
  type SessionSummary,
  shortDate,
} from "@membral/core";
import { describe, expect, it } from "vitest";
import {
  esc,
  growthHeading,
  heatHeading,
  heatWindow,
  mixHeading,
  pageTypeUrl,
  renderProfilePage,
  shareLinks,
  shareText,
  typeUrl,
} from "../profile-page.js";
import { cardFacts, renderShareCards } from "../share-card.js";

let n = 0;
function s(startedAt: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  n++;
  return {
    id: `s${n}`,
    source: "claude-code",
    startedAt,
    modelTier: "opus",
    isSubAgent: false,
    userPrompts: 2,
    assistantTurns: 10,
    toolCalls: 5,
    extensions: { rb: 3, ts: 1 },
    tokens: { input: 1e6, output: 1e6, cacheRead: 2e8, cacheCreation: 1e6 },
    subAgentCount: 2,
    ...overrides,
  };
}

/**
 * Twenty-four fictional delegating sessions across three months, five of each month's eight on one day and the
 * rest a day apiece (twelve active days, enough for the rhythm letter), plus sub-agents.
 */
function sessions(): SessionSummary[] {
  const out: SessionSummary[] = [];
  for (let i = 0; i < 24; i++) {
    const month = String(1 + Math.floor(i / 8)).padStart(2, "0");
    const day = i % 8 < 5 ? 2 : 10 + (i % 8);
    const parent = s(`2026-${month}-${String(day).padStart(2, "0")}T14:00:00Z`);
    out.push(parent);
    out.push(s(parent.startedAt, { isSubAgent: true, parentId: parent.id, modelTier: "haiku", subAgentCount: 0 }));
  }
  return out;
}

function doc(
  extra: { displayName?: string; handle?: string; recentDaysLeftOut?: number; year?: number } = {},
  list = sessions(),
) {
  return buildProfileDocument(computeProfileStats(list, "UTC"), {
    generatedOn: "2026-11-30",
    recentDaysLeftOut: 7,
    ...extra,
  });
}

describe("esc", () => {
  it("escapes the five HTML-significant characters", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(esc(42)).toBe("42");
  });
});

describe("renderProfilePage", () => {
  it("says when the history starts, except on a --year page where the window starts it", () => {
    const stats = computeProfileStats(sessions(), "UTC");
    const base = { generatedOn: "2026-11-30", recentDaysLeftOut: 7 };
    expect(renderProfilePage(buildProfileDocument(stats, base))).toContain("using AI agents since");
    expect(renderProfilePage(buildProfileDocument(stats, { ...base, year: 2026 }))).not.toContain(
      "using AI agents since",
    );
  });

  it("renders a classified profile like the membral.me mock-up, all inline", () => {
    const html = renderProfilePage(doc({ displayName: "Ada Example", handle: "ada" }));
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<h1>I build with a crew of AI agents</h1>");
    expect(html).toContain("My AI type: OBDS, The Conductor");
    // Links to membral.me from the page carry the profile tag, so the site can count the visits they send.
    expect(html).toContain('href="https://membral.me/types/obds?utm_source=membral-profile"');
    expect(html).toContain(`href="${pageTypeUrl("OBDS")}"`);
    expect(html).toContain('href="https://membral.me/?utm_source=membral-profile">Membral</a>');
    expect(html).toContain('href="https://membral.me/types?utm_source=membral-profile">membral.me/types</a>');
    for (const a of html.match(/href="https:\/\/membral\.me[^"]*"/g) ?? [])
      expect(a).toContain("utm_source=membral-profile");
    expect(html).toContain("My AI big three");
    expect(html).toContain("Badges earned");
    expect(html).toContain("Counts only, never what I wrote. Made with");
    expect(html).toContain("membral.me/types</a>");
    expect(html).toContain('<meta property="og:title" content="Ada Example&#39;s AI profile: OBDS · The Conductor">');
    // The handle is plain text: no page is hosted under it yet.
    expect(html).toContain('<div class="handle">@ada · ');
    expect(html).not.toContain("membral.me/@");
    expect(html).not.toContain("og:url");
    expect(html).toContain("prefers-color-scheme:dark");
    // Self-contained: no scripts, no stylesheets or fonts from elsewhere, no images.
    expect(html).not.toMatch(/<script|<link|@import|<img|url\(/i);
    for (const url of html.match(/https?:\/\/[^\s"'<)]+/g) ?? []) {
      expect(url).toMatch(/^https:\/\/(membral\.me(\/|$)|github\.com\/surajtripathy07\/membral$)/);
    }
    expect(html).toContain('<a href="https://github.com/surajtripathy07/membral">star it on GitHub</a>');
  });

  it("embeds the share images near the top, with downloads and plain share links, and still no scripts", () => {
    const d = doc({ displayName: "Ada Example" });
    const cards = renderShareCards(d);
    if (!cards) throw new Error("expected share cards for a classified profile");
    const html = renderProfilePage(d, cards);
    const card = `data:image/png;base64,${cards.card.toString("base64")}`;
    const story = `data:image/png;base64,${cards.story.toString("base64")}`;
    // Each image shows inline and downloads from the same embedded bytes, so the page works moved or hosted alone.
    expect(html).toContain(`<img src="${card}" width="1200" height="630"`);
    expect(html).toContain(`<a href="${card}" download="membral-card.png">`);
    expect(html).toContain(`<img src="${story}" width="1080" height="1920"`);
    expect(html).toContain(`<a href="${story}" download="membral-story.png">`);
    expect(html.indexOf("Share it")).toBeLessThan(html.indexOf("My AI type: OBDS"));
    expect(html).toContain(
      "the link shows your type's card. To post your own card instead, download it and attach it.",
    );
    expect(html).not.toMatch(/<script|<link|@import|url\(/i);
    // Nothing loads from elsewhere: every image is embedded, and the only outside addresses are links.
    for (const src of html.match(/<img src="[^"]*"/g) ?? []) expect(src).toMatch(/^<img src="data:image\/png;base64,/);
    const sites = ["www.linkedin.com", "x.com", "bsky.app", "www.threads.net", "www.facebook.com"];
    for (const site of sites) expect(html).toContain(`href="https://${site}/`);
    for (const a of html.match(/<a href="https:\/\/(?!membral\.me|github\.com)[^"]*"[^>]*>/g) ?? []) {
      expect(a).toContain('target="_blank" rel="noopener"');
    }
  });

  it("shows no share section without images or without an AI type", () => {
    expect(renderProfilePage(doc())).not.toContain("Share it");
    const few = doc({}, sessions().slice(0, 6));
    expect(renderShareCards(few)).toBeUndefined();
    expect(renderProfilePage(few, { card: new Uint8Array([1]), story: new Uint8Array([2]) })).not.toContain("Share it");
  });

  it("fills each share link with the words and the type page, escaped once for the URL and once for HTML", () => {
    const text = "My AI type: OBDS, The Conductor. I run a crew & ship";
    const url = typeUrl("OBDS");
    const links = Object.fromEntries(shareLinks(text, url).map((l) => [l.site, new URL(l.href)]));
    expect(links.X.searchParams.get("text")).toBe(text);
    expect(links.X.searchParams.get("url")).toBe(url);
    expect(links.LinkedIn.searchParams.get("text")).toBe(`${text} ${url}`);
    expect(links.LinkedIn.searchParams.get("shareActive")).toBe("true");
    expect(links.Bluesky.searchParams.get("text")).toBe(`${text} ${url}`);
    expect(links.Threads.searchParams.get("text")).toBe(`${text} ${url}`);
    expect(links.Facebook.searchParams.get("u")).toBe(url);
    const d = doc();
    const html = renderProfilePage(d, renderShareCards(d));
    expect(html).toContain(esc(`https://x.com/intent/tweet?text=${encodeURIComponent(shareText(d) ?? "")}&url=`));
    expect(html).toContain("&amp;url=https%3A%2F%2Fmembral.me%2Ftypes%2Fobds");
    // A post's link stays untagged: its visitors come from someone else's post, not from a profile page.
    expect(html).not.toMatch(/utm_source%3D/);
  });

  it("share text carries the type, sessions and tokens and the command, and nothing without a type", () => {
    const d = doc();
    const t = d.stats.totals;
    expect(shareText(d)).toBe(
      `My AI type is OBDS, the Conductor: ${t.topLevelSessions.toLocaleString("en-US")} sessions and ${compactNumber(t.tokens)} tokens so far. What's yours? npx membral@latest profile`,
    );
    expect(shareText(doc({}, sessions().slice(0, 6)))).toBeUndefined();
  });

  it("says under the stat row and in the footer that the last week is left out, and only when it is", () => {
    const html = renderProfilePage(doc());
    expect(html).toContain(
      '<p class="note figsnote">These counts leave out the last 7 days, so the page doesn&#39;t show my most recent week.</p>',
    );
    expect(html).toContain(" The last 7 days are left out.");
    const all = renderProfilePage(doc({ recentDaysLeftOut: 0 }));
    expect(all).not.toContain('figsnote">');
    expect(all).not.toContain("left out.");
    const yearEnded = renderProfilePage(doc({ recentDaysLeftOut: 5, year: 2026 }));
    expect(yearEnded).toContain("These counts leave out the last 5 days of 2026,");
    expect(yearEnded).toContain(" The last 5 days of 2026 are left out.");
    expect(renderProfilePage(doc({ recentDaysLeftOut: 7, year: 2026 }))).toContain(" The last 7 days are left out.");
    const one = renderProfilePage(doc({ recentDaysLeftOut: 1 }));
    expect(one).toContain("These counts leave out the last day,");
    expect(one).toContain(" The last day is left out.");
  });

  it("shows the tokens at API list prices, says it is an estimate, and puts it in the share text", () => {
    const priced = sessions().map((x) => ({ ...x, apiCost: { usd: 1_000, unpricedTokens: 0 } }));
    const d = doc({}, priced);
    const html = renderProfilePage(d);
    expect(html).toContain(
      '<p class="figcost">Those tokens would cost about <b>$48K</b> at API list prices, as an estimate.</p>',
    );
    expect(html).toContain("<b>$48K</b><span>estimated at API list prices</span>");
    expect(html).toContain(`at Anthropic&#39;s API list prices as of ${shortDate(d.apiPricesAsOf)}`);
    expect(html).toContain("It is not a bill: on a subscription the tokens cost nothing extra");
    expect(html).not.toContain("no Anthropic list price");
    expect(shareText(d)).toContain(" tokens (about $48K at API prices) so far.");

    expect(renderProfilePage(doc())).not.toContain('<p class="figcost">');
    const some = sessions().map((x, i) => ({ ...x, apiCost: { usd: 1_000, unpricedTokens: i === 0 ? 50e6 : 0 } }));
    expect(renderProfilePage(doc({}, some))).toContain(
      "at API list prices, as an estimate, not counting models with no list price.</p>",
    );
    const half = sessions().map((x, i) => ({ ...x, apiCost: { usd: 10, unpricedTokens: i % 2 ? 203e6 : 0 } }));
    expect(renderProfilePage(doc({}, half))).toContain(
      "It leaves out the 50% of tokens on models with no Anthropic list price, such as other providers&#39; models.",
    );
  });

  it("keeps the dollar figure off the share text and cards when most tokens have no list price", () => {
    const most = sessions().map((x, i) => ({ ...x, apiCost: { usd: 10, unpricedTokens: i % 4 ? 203e6 : 0 } }));
    const d = doc({}, most);
    expect(renderProfilePage(d)).toContain("estimated at API list prices");
    expect(shareText(d)).not.toContain("$");
    expect(cardFacts(d)?.apiCostUsd).toBe(0);
  });

  it("shows no dollar figure when nothing could be priced", () => {
    const d = doc();
    expect(d.stats.totals.apiCostUsd).toBe(0);
    const html = renderProfilePage(d);
    expect(html).not.toContain("API list prices");
    expect(shareText(d)).not.toContain("$");
  });

  it("says My AI profile and shows no handle when none is given", () => {
    const html = renderProfilePage(doc());
    expect(html).toContain('<p class="who">My AI profile</p>');
    expect(html).not.toContain("membral.me/@");
    expect(html).not.toContain("og:url");
  });

  it("escapes the display name and every other string", () => {
    const html = renderProfilePage(doc({ displayName: `<script>alert("x")</script>` }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39;s AI profile");
  });

  it("explains the missing type below ten sessions and still shows the counts", () => {
    const html = renderProfilePage(doc({}, sessions().slice(0, 6)));
    expect(html).toContain("My AI type: not enough sessions yet");
    expect(html).toContain("so far there are 3");
    expect(html).toContain("<h1>I build with AI agents</h1>");
    expect(html).not.toContain('class="t me"');
  });

  it("says in the year, not so far, for an unclassified --year page", () => {
    const stats = computeProfileStats(sessions().slice(0, 6), "UTC");
    const base = { generatedOn: "2026-11-30", recentDaysLeftOut: 7 };
    const year = renderProfilePage(buildProfileDocument(stats, { ...base, year: 2025 }));
    expect(year).toContain("in 2025");
    expect(year).not.toContain("so far");
    expect(renderProfilePage(buildProfileDocument(stats, base))).toContain("so far");
  });

  it("handles a profile with no token counts and a long history", () => {
    const zero = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 };
    const list = Array.from({ length: 14 }, (_, i) =>
      s(`${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-05T10:00:00Z`, { tokens: zero }),
    );
    const html = renderProfilePage(doc({}, list));
    expect(html).toContain("Sipper: no token counts yet");
    expect(html).not.toContain('class="pin"');
    expect(html).toContain("Jan ’26");
    expect(html).toContain("Counts from Jan 5, 2025 to Feb 5, 2026, times in UTC.");
  });

  it("reads a GPT-5 user as Deep and says so under the model rows", () => {
    const list = Array.from({ length: 12 }, (_, i) =>
      s(`2026-05-${String(1 + i).padStart(2, "0")}T10:00:00Z`, { modelTier: "other", topTier: true, subAgentCount: 0 }),
    );
    const d = doc({}, list);
    expect(d.classification.status === "classified" && d.classification.code[2]).toBe("D");
    expect(renderProfilePage(d)).toContain(
      "Other is every model outside Claude, and sessions with no model on record. Counting the top models of other labs too, 100% of the sessions I start run on a top-tier model.",
    );
  });

  it("says when the rhythm letter is R by default, and keeps the tagline out of the description", () => {
    const list = Array.from({ length: 12 }, (_, i) =>
      s(`2026-05-0${1 + (i % 3)}T1${i % 10}:00:00Z`, { subAgentCount: 0 }),
    );
    const d = doc({}, list);
    const html = renderProfilePage(d);
    expect(d.classification.status === "classified" && d.classification.code[3]).toBe("R");
    expect(html).toContain("This page counts sessions on 3 days, fewer than the 10 needed");
    expect(html).toContain('aria-label="Regular by default, too few days to read"');
    const type = getAiType(d.classification.status === "classified" ? d.classification.code : "");
    expect(html).not.toContain(type?.tagline ?? "unreachable");
  });

  it("reads a Fable user as Deep, names Fable as the Sun and calls it all Claude", () => {
    const list = Array.from({ length: 12 }, (_, i) =>
      s(`2026-05-${String(1 + i).padStart(2, "0")}T10:00:00Z`, { modelTier: "fable", subAgentCount: 0 }),
    );
    const d = doc({}, list);
    if (d.classification.status !== "classified") throw new Error("expected a type");
    expect(d.classification.code[2]).toBe("D");
    expect(d.bigThree.sun?.value).toBe("Fable");
    const heading = mixHeading(d.stats);
    expect(heading).toBe("Mostly Ruby, all Claude");
    expect(heading).not.toMatch(/mix of models|Other/);
    const html = renderProfilePage(d);
    expect(html).toContain("<b>Fable</b>");
    expect(html).toContain(
      "100% of the sessions I start run on a top-tier model, such as Fable, Opus, GPT-5 or Gemini Pro.",
    );
    expect(html).not.toContain("a mix of models");
    expect(html).not.toMatch(/<span>Other<\/span>/);
  });

  it("holds only counts: nothing from a session beyond its numbers can reach the page", () => {
    const html = renderProfilePage(doc());
    // The document carries no ids, so neither does the page.
    expect(html).not.toMatch(/\bs\d+\b/);
  });
});

describe("headings", () => {
  const base = (sessionsList: SessionSummary[]): ProfileStats => computeProfileStats(sessionsList, "UTC");

  it("heatWindow picks the 16 hours with the most sessions, wrapping midnight", () => {
    const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
    expect(heatWindow(grid)).toBe(8);
    grid[0][2] = 5;
    grid[0][3] = 5;
    const start = heatWindow(grid);
    const hours = Array.from({ length: 16 }, (_, i) => (start + i) % 24);
    expect(hours).toContain(2);
    expect(hours).toContain(3);
  });

  it("heatHeading names the busiest weekday and part of the day", () => {
    expect(heatHeading(base([s("2026-03-02T14:00:00Z")]))).toBe("Busiest on Monday afternoons");
    expect(heatHeading(base([s("2026-03-03T07:00:00Z")]))).toBe("Busiest on Tuesday mornings");
    expect(heatHeading(base([s("2026-03-04T19:00:00Z")]))).toBe("Busiest on Wednesday evenings");
    expect(heatHeading(base([s("2026-03-05T23:00:00Z")]))).toBe("Busiest on Thursday nights");
    expect(heatHeading(base([]))).toBe("No sessions in this window yet");
  });

  it("growthHeading finds when agents became a crew, else the busiest month", () => {
    const quiet = { subAgentCount: 0 };
    const helpers = [s("2026-01-05T10:00:00Z", quiet), s("2026-01-06T10:00:00Z", quiet)];
    const crew = s("2026-03-05T10:00:00Z", { subAgentCount: 5 });
    expect(growthHeading(base([...helpers, crew]))).toBe("Agents went from helpers to a crew in March");
    expect(growthHeading(base(helpers))).toBe("My busiest month was January");
    expect(growthHeading(base([crew]))).toBe("A crew of agents from the first month");
    expect(growthHeading(base([]))).toBe("Sessions each month");
  });

  it("mixHeading reads the top language and how much is Claude", () => {
    expect(mixHeading(base([s("2026-01-05T10:00:00Z")]))).toBe("Mostly Ruby, all Claude");
    const mixed = [s("2026-01-05T10:00:00Z", { modelTier: "other", extensions: {} })];
    expect(mixHeading(base(mixed))).toBe("A mix of models");
    const some = [
      s("2026-01-05T10:00:00Z"),
      s("2026-01-05T10:00:00Z"),
      s("2026-01-05T10:00:00Z", { modelTier: "other" }),
    ];
    expect(mixHeading(base(some))).toBe("Mostly Ruby, mostly Claude");
    const fable = [s("2026-01-05T10:00:00Z", { modelTier: "fable" })];
    expect(mixHeading(base(fable))).toBe("Mostly Ruby, all Claude");
    expect(mixHeading(base([]))).toBe("What my agents work in");
  });
});
