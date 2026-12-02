import { buildProfileDocument, computeProfileStats, type ProfileStats, type SessionSummary } from "@membral/core";
import { describe, expect, it } from "vitest";
import {
  esc,
  growthHeading,
  heatHeading,
  heatWindow,
  mixHeading,
  renderProfilePage,
  typeUrl,
} from "../profile-page.js";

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

/** Twelve fictional delegating sessions across three months, three of each month's four on one day, plus sub-agents. */
function sessions(): SessionSummary[] {
  const out: SessionSummary[] = [];
  for (let i = 0; i < 12; i++) {
    const month = String(1 + Math.floor(i / 4)).padStart(2, "0");
    const day = i % 4 < 3 ? 2 : 10 + i;
    const parent = s(`2026-${month}-${String(day).padStart(2, "0")}T14:00:00Z`);
    out.push(parent);
    out.push(s(parent.startedAt, { isSubAgent: true, parentId: parent.id, modelTier: "haiku", subAgentCount: 0 }));
  }
  return out;
}

function doc(extra: { displayName?: string; handle?: string } = {}, list = sessions()) {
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
    expect(html).toContain(`href="${typeUrl("OBDS")}"`);
    expect(html).toContain("https://membral.me/types/obds");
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
    expect(html).toContain("100% of the sessions I start run on a top-tier model (Fable or Opus).");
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
