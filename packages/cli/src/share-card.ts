// The share images `membral profile` writes next to the page: card.png, 1200 x 630 for X, LinkedIn and link
// previews, and story.png, 1080 x 1920 for stories. They carry the AI type, the token tier, the top badge and the
// command that makes one, in the membral.me share-card look (apps/cloud/src/app/types/og-card.tsx). Counts only,
// like the page: no name, no handle, nothing the person wrote.
import { compactNumber, getAiType, groupDigits, type ProfileDocument, TOKEN_TIERS } from "@membral/core";
import { encodePng } from "./card/png.js";
import { Canvas, fitSize, hex, measure, type Rgb, type TextStyle, wrap } from "./card/raster.js";

export const REPO_URL = "https://github.com/surajtripathy07/membral";
export const PROFILE_COMMAND = "npx membral profile";
const REPO_LABEL = REPO_URL.replace(/^https:\/\//, "");

// The membral.me share-image palette, as in apps/cloud/src/app/_landing/og/og-theme.ts.
const PAPER = hex("#eef0eb");
const INK = hex("#121410");
const INK2 = hex("#454940");
const RULE = hex("#c9ccc4");
const ACCENT = hex("#2338c8");

export interface CardFacts {
  code: string;
  name: string;
  headline: string;
  /** "my AI type", or "my 2026 with AI agents" for a --year page. */
  label: string;
  tier: string;
  topBadge?: string;
  sessions: number;
  tokens: number;
}

/** What the cards show, or undefined when the profile has no AI type yet (too few sessions). */
export function cardFacts(doc: ProfileDocument): CardFacts | undefined {
  if (doc.classification.status !== "classified") return undefined;
  const type = getAiType(doc.classification.code);
  if (!type) return undefined;
  const tier = TOKEN_TIERS.find((t) => t.id === doc.tokenmaxxing.tier) ?? TOKEN_TIERS[0];
  return {
    code: type.code,
    name: type.name,
    headline: type.headline,
    label: doc.window.year !== undefined ? `my ${doc.window.year} with AI agents` : "my AI type",
    tier: tier.name,
    topBadge: doc.badges[0]?.title,
    sessions: doc.stats.totals.topLevelSessions,
    tokens: doc.stats.totals.tokens,
  };
}

function plural(n: number, word: string): string {
  return `${groupDigits(n)} ${word}${n === 1 ? "" : "s"}`;
}

/** Draws text so that it ends at x. */
function textRight(c: Canvas, str: string, x: number, y: number, style: TextStyle, color: Rgb): void {
  c.text(str, x - measure(str, style), y, style, color);
}

function wordmark(c: Canvas, x: number, top: number, size: number): void {
  const square = Math.round(size / 2);
  c.fillRect(x, top + Math.round(size * 0.34), square, square, ACCENT);
  c.text("membral", x + square + Math.round(size * 0.36), top + Math.round(size * 0.86), { font: "serif", size }, INK);
}

/** Lines of wrapped text, baselines `lineHeight` apart from y; returns the last baseline. */
function lines(c: Canvas, text: string[], x: number, y: number, style: TextStyle, lineHeight: number, color: Rgb) {
  text.forEach((line, i) => c.text(line, x, y + i * lineHeight, style, color));
  return y + (text.length - 1) * lineHeight;
}

/** 1200 x 630, laid out like the membral.me type cards. */
export function renderWideCard(f: CardFacts): Canvas {
  const W = 1200;
  const H = 630;
  const PAD = 72;
  const inner = W - 2 * PAD;
  const c = new Canvas(W, H, PAPER);
  c.fillRect(0, 0, W, 10, INK);
  wordmark(c, PAD, 62, 44);
  textRight(c, `[ ${f.label} ]`, W - PAD, 102, { font: "mono", size: 24 }, INK2);

  c.text(f.code, PAD, 236, { font: "mono", size: 64, tracking: 8 }, ACCENT);
  const titleSize = fitSize(f.name, { font: "serif", size: 96 }, inner, 1, 60);
  c.text(f.name, PAD, 330, { font: "serif", size: titleSize }, INK);
  const headSize = fitSize(f.headline, { font: "sans", size: 32 }, inner, 1, 22);
  c.text(f.headline, PAD, 388, { font: "sans", size: headSize }, INK2);
  const facts = [f.tier, f.topBadge, plural(f.sessions, "session")].filter(Boolean).join("  ·  ");
  c.text(facts, PAD, 446, { font: "mono", size: 24 }, INK2);

  c.fillRect(PAD, 494, inner, 1, INK);
  const lead = "Find yours: ";
  const leadStyle: TextStyle = { font: "sans", size: 30 };
  c.text(lead, PAD, 552, leadStyle, INK);
  c.text(PROFILE_COMMAND, PAD + measure(lead, leadStyle), 552, { font: "mono", size: 28 }, ACCENT);
  textRight(c, REPO_LABEL, W - PAD, 550, { font: "mono", size: 20 }, INK2);
  return c;
}

/** 1080 x 1920, the same card stacked for stories. */
export function renderStoryCard(f: CardFacts): Canvas {
  const W = 1080;
  const H = 1920;
  const PAD = 88;
  const inner = W - 2 * PAD;
  const c = new Canvas(W, H, PAPER);
  c.fillRect(0, 0, W, 16, INK);
  wordmark(c, PAD, 110, 60);
  c.text(`[ ${f.label} ]`, PAD, 330, { font: "mono", size: 34 }, INK2);

  c.text(f.code, PAD, 560, { font: "mono", size: 168, tracking: 18 }, ACCENT);
  const titleStyle: TextStyle = { font: "serif", size: fitSize(f.name, { font: "serif", size: 132 }, inner, 2, 80) };
  const titleLines = wrap(f.name, titleStyle, inner);
  const titleEnd = lines(c, titleLines, PAD, 720, titleStyle, titleStyle.size * 1.04, INK);
  const headStyle: TextStyle = { font: "sans", size: 50 };
  const headEnd = lines(c, wrap(f.headline, headStyle, inner), PAD, titleEnd + 110, headStyle, 66, INK2);

  const rows: [string, string][] = [["Token tier", f.tier]];
  if (f.topBadge) rows.push(["Top badge", f.topBadge]);
  rows.push(["Sessions led", groupDigits(f.sessions)], ["Tokens", compactNumber(f.tokens)]);
  // Rows sit between the headline and the footer, which stays clear of the bottom 250 px a story app covers.
  const FOOTER_TOP = 1560;
  let y = Math.max(headEnd + 100, 1140);
  const rowH = Math.min(116, Math.floor((FOOTER_TOP - 24 - y) / rows.length));
  for (const [label, value] of rows) {
    c.fillRect(PAD, y, inner, 2, RULE);
    c.text(label, PAD, y + Math.round(rowH * 0.66), { font: "sans", size: 36 }, INK2);
    textRight(c, value, W - PAD, y + Math.round(rowH * 0.69), { font: "serif", size: Math.min(60, rowH - 32) }, INK);
    y += rowH;
  }

  c.fillRect(PAD, FOOTER_TOP, inner, 2, INK);
  c.text("Find yours", PAD, FOOTER_TOP + 80, { font: "sans", size: 40 }, INK);
  c.text(PROFILE_COMMAND, PAD, FOOTER_TOP + 146, { font: "mono", size: 52 }, ACCENT);
  c.text(REPO_LABEL, PAD, FOOTER_TOP + 204, { font: "mono", size: 28 }, INK2);
  return c;
}

export interface ShareCards {
  card: Buffer;
  story: Buffer;
}

/** Both share images as PNG bytes, or undefined when there is no AI type to show yet. */
export function renderShareCards(doc: ProfileDocument): ShareCards | undefined {
  const facts = cardFacts(doc);
  if (!facts) return undefined;
  const wide = renderWideCard(facts);
  const story = renderStoryCard(facts);
  return {
    card: encodePng(wide.width, wide.height, wide.rgb),
    story: encodePng(story.width, story.height, story.rgb),
  };
}
