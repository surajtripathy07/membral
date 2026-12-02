// The share images `membral profile` writes next to the page: card.png, 1200 x 630 for X, LinkedIn and link
// previews, and story.png, 1080 x 1920 for stories. Each AI type has its own colour and a drawn emblem, one tile per
// letter, and the card shows the person's own hours as a chart with their counts in big numbers. Counts only, like the
// page: no name, no handle, nothing the person wrote.
import {
  compactNumber,
  dollars,
  EMBLEM_GAP,
  EMBLEM_LETTER,
  EMBLEM_TILE_RADIUS,
  getAiType,
  groupDigits,
  hourLabel,
  LOOK_INK,
  LOOK_INK2,
  LOOK_PAPER,
  letterMark,
  type MarkShape,
  type ProfileDocument,
  TOKEN_TIERS,
  TYPE_COLORS,
  typePalette,
} from "@membral/core";
import { encodePng } from "./card/png.js";
import { Canvas, type Contour, fitSize, hex, measure, type Rgb, type TextStyle, wrap } from "./card/raster.js";
import { REPO_URL, SHARE_COMMAND, shareCostLabel } from "./profile-page.js";

const REPO_LABEL = REPO_URL.replace(/^https:\/\//, "");

const PAPER = hex(LOOK_PAPER);
const INK = hex(LOOK_INK);
const INK2 = hex(LOOK_INK2);

/** The sixteen types' colours live in @membral/core, shared with the type pages on membral.me. */
export { TYPE_COLORS };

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
  /** The tokens at API list prices in dollars; 0 when the figure is left off (see shareCostLabel). */
  apiCostUsd: number;
  /** Top-level sessions started in each hour of the day, 0..23. */
  hours: number[];
  peakHour?: number;
}

/** What the cards show, or undefined when the profile has no AI type yet (too few sessions). */
export function cardFacts(doc: ProfileDocument): CardFacts | undefined {
  if (doc.classification.status !== "classified") return undefined;
  const type = getAiType(doc.classification.code);
  if (!type) return undefined;
  const tier = TOKEN_TIERS.find((t) => t.id === doc.tokenmaxxing.tier) ?? TOKEN_TIERS[0];
  const hours = Array.from({ length: 24 }, (_, h) => doc.stats.heatmap.reduce((sum, day) => sum + (day[h] ?? 0), 0));
  return {
    code: type.code,
    name: type.name,
    headline: type.headline,
    label: doc.window.year !== undefined ? `my ${doc.window.year} with AI agents` : "my AI type",
    tier: tier.name,
    topBadge: doc.badges[0]?.title,
    sessions: doc.stats.totals.topLevelSessions,
    tokens: doc.stats.totals.tokens,
    apiCostUsd: shareCostLabel(doc.stats) ? doc.stats.totals.apiCostUsd : 0,
    hours,
    peakHour: doc.stats.peakHour,
  };
}

// ---- colour and shapes --------------------------------------------------------

interface Theme {
  bg: Rgb;
  /** Tile and pill backgrounds, a step darker than bg. */
  shade: Rgb;
  /** Secondary text and quiet bars. */
  soft: Rgb;
  /** The code, the headline and the peak bar. */
  pop: Rgb;
  text: Rgb;
}

function theme(code: string): Theme {
  const p = typePalette(code);
  return { bg: hex(p.bg), shade: hex(p.shade), soft: hex(p.soft), pop: hex(p.pop), text: hex(p.text) };
}

function circle(cx: number, cy: number, r: number, reverse = false): Contour {
  const n = Math.max(24, Math.ceil(r * 1.5));
  const pts: Contour = [];
  for (let i = 0; i < n; i++) {
    const a = ((reverse ? -i : i) / n) * Math.PI * 2;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function ring(cx: number, cy: number, r: number, width: number): Contour[] {
  return [circle(cx, cy, r), circle(cx, cy, r - width, true)];
}

function roundRect(x: number, y: number, w: number, h: number, r: number): Contour {
  const rr = Math.min(r, w / 2, h / 2);
  const pts: Contour = [];
  const corners: [number, number, number][] = [
    [x + w - rr, y + rr, -Math.PI / 2],
    [x + w - rr, y + h - rr, 0],
    [x + rr, y + h - rr, Math.PI / 2],
    [x + rr, y + rr, Math.PI],
  ];
  const steps = Math.max(4, Math.ceil(rr / 2));
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = start + (i / steps) * (Math.PI / 2);
      pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
  }
  return pts;
}

/** One shape of a letter's mark (in a unit tile), as contours in a tile of side s at (x, y). */
function shapeContours(m: MarkShape, x: number, y: number, s: number): Contour[] {
  switch (m.kind) {
    case "circle":
      return [circle(x + m.cx * s, y + m.cy * s, m.r * s)];
    case "ring":
      return ring(x + m.cx * s, y + m.cy * s, m.r * s, m.width * s);
    case "rect":
      return [roundRect(x + m.x * s, y + m.y * s, m.w * s, m.h * s, m.r * s)];
    case "polygon":
      return [m.points.map(([px, py]) => [x + px * s, y + py * s] as [number, number])];
  }
}

/** The type's emblem: a 2 x 2 grid of tiles, one per letter, each with its letter in the corner. */
function emblem(c: Canvas, code: string, x: number, y: number, size: number, t: Theme): void {
  const gap = Math.round(size * EMBLEM_GAP);
  const tile = (size - gap) / 2;
  [...code].forEach((letter, i) => {
    const tx = x + (i % 2) * (tile + gap);
    const ty = y + Math.floor(i / 2) * (tile + gap);
    c.fill([roundRect(tx, ty, tile, tile, tile * EMBLEM_TILE_RADIUS)], t.shade);
    c.fill(
      letterMark(letter).flatMap((m) => shapeContours(m, tx, ty, tile)),
      t.text,
    );
    const style: TextStyle = { font: "mono", size: Math.round(tile * EMBLEM_LETTER.size) };
    c.text(letter, tx + tile * EMBLEM_LETTER.inset, ty + tile * EMBLEM_LETTER.baseline, style, t.soft);
  });
}

/** Sessions by hour of the day, the peak hour in the pop colour, with 12a / 6a / 12p / 6p under it. */
function hourChart(c: Canvas, f: CardFacts, x: number, y: number, w: number, h: number, labelSize: number, t: Theme) {
  const max = Math.max(1, ...f.hours);
  const step = w / 24;
  const bw = step * 0.62;
  f.hours.forEach((n, hour) => {
    const bh = Math.max(step * 0.3, (n / max) * h);
    const color = hour === f.peakHour ? t.pop : t.soft;
    c.fill([roundRect(x + hour * step + (step - bw) / 2, y + h - bh, bw, bh, Math.min(bw / 2, 4))], color);
  });
  const style: TextStyle = { font: "mono", size: labelSize };
  ["12a", "6a", "12p", "6p"].forEach((label, i) => {
    c.text(label, x + i * 6 * step + (step - measure(label, style)) / 2, y + h + labelSize * 1.6, style, t.soft);
  });
}

/** Rounded chips in a row; returns the x after the last one. */
function pills(c: Canvas, items: string[], x: number, y: number, size: number, t: Theme): number {
  const style: TextStyle = { font: "mono", size };
  const h = Math.round(size * 2);
  let at = x;
  for (const item of items) {
    const w = measure(item, style) + size * 1.6;
    c.fill([roundRect(at, y, w, h, h / 2)], t.shade);
    c.text(item, at + size * 0.8, y + h * 0.66, style, t.text);
    at += w + size * 0.6;
  }
  return at;
}

/**
 * Big numbers with small labels under them, in columns `colW` apart. Four don't fit, so the dollar figure takes the
 * peak hour's place; the hour chart's caption names the peak hour instead.
 */
function stats(c: Canvas, f: CardFacts, x: number, y: number, colW: number, size: number, t: Theme): void {
  const cells: [string, string][] = [
    [groupDigits(f.sessions), f.sessions === 1 ? "session" : "sessions"],
    [compactNumber(f.tokens), "tokens"],
  ];
  if (f.apiCostUsd > 0) cells.push([dollars(f.apiCostUsd), "est. at API prices"]);
  else if (f.peakHour !== undefined) cells.push([hourLabel(f.peakHour), "peak hour"]);
  cells.forEach(([value, label], i) => {
    c.text(value, x + i * colW, y, { font: "serif", size }, t.text);
    c.text(label, x + i * colW, y + size * 0.62, { font: "mono", size: Math.round(size * 0.34) }, t.soft);
  });
}

function wordmark(c: Canvas, x: number, top: number, size: number, t: Theme): void {
  const square = Math.round(size / 2);
  c.fillRect(x, top + Math.round(size * 0.34), square, square, t.pop);
  c.text(
    "membral",
    x + square + Math.round(size * 0.36),
    top + Math.round(size * 0.86),
    { font: "serif", size },
    t.text,
  );
}

function textRight(c: Canvas, str: string, x: number, y: number, style: TextStyle, color: Rgb): void {
  c.text(str, x - measure(str, style), y, style, color);
}

function chips(f: CardFacts): string[] {
  return [f.tier, f.topBadge].filter((s): s is string => Boolean(s));
}

// ---- the two cards --------------------------------------------------------------

/** 1200 x 630: type and numbers on the left, emblem and hours on the right, the command on a paper band. */
export function renderWideCard(f: CardFacts): Canvas {
  const W = 1200;
  const H = 630;
  const PAD = 64;
  const t = theme(f.code);
  const c = new Canvas(W, H, t.bg);
  wordmark(c, PAD, 40, 38, t);

  const left = 660;
  c.text(`[ ${f.label} ]`, PAD, 150, { font: "mono", size: 22 }, t.soft);
  c.text(f.code, PAD, 210, { font: "mono", size: 40, tracking: 10 }, t.pop);
  c.text(f.name, PAD, 292, { font: "serif", size: fitSize(f.name, { font: "serif", size: 86 }, left, 1, 52) }, t.text);
  const head: TextStyle = { font: "sans", size: fitSize(f.headline, { font: "sans", size: 28 }, left, 1, 18) };
  c.text(f.headline, PAD, 340, head, t.pop);
  stats(c, f, PAD, 430, 215, 54, t);
  pills(c, chips(f), PAD, 474, 18, t);

  const ex = 840;
  const size = 296;
  emblem(c, f.code, ex, 44, size, t);
  hourChart(c, f, ex, 382, size, 70, 15, t);
  const caption =
    f.apiCostUsd > 0 && f.peakHour !== undefined ? `my day · busiest at ${hourLabel(f.peakHour)}` : "my day";
  c.text(caption, ex, 368, { font: "mono", size: 15 }, t.soft);

  const band = 548;
  c.fillRect(0, band, W, H - band, PAPER);
  const lead = "Find yours: ";
  const leadStyle: TextStyle = { font: "sans", size: 28 };
  c.text(lead, PAD, band + 52, leadStyle, INK);
  c.text(SHARE_COMMAND, PAD + measure(lead, leadStyle), band + 52, { font: "mono", size: 27 }, t.bg);
  textRight(c, REPO_LABEL, W - PAD, band + 50, { font: "mono", size: 19 }, INK2);
  return c;
}

/** Story apps cover about the bottom 250 px of a 1080 x 1920 story with their own buttons; nothing to read goes there. */
export const STORY_COVERED_FROM = 1670;

/** 1080 x 1920, for stories. The command sits on a paper band whose text ends above the part a story app covers. */
export function renderStoryCard(f: CardFacts): Canvas {
  const W = 1080;
  const H = 1920;
  const PAD = 88;
  const inner = W - 2 * PAD;
  const t = theme(f.code);
  const c = new Canvas(W, H, t.bg);
  wordmark(c, PAD, 88, 56, t);
  c.text(`[ ${f.label} ]`, PAD, 280, { font: "mono", size: 30 }, t.soft);
  emblem(c, f.code, W - PAD - 340, 80, 340, t);

  c.text(f.code, PAD, 560, { font: "mono", size: 104, tracking: 14 }, t.pop);
  const titleStyle: TextStyle = { font: "serif", size: fitSize(f.name, { font: "serif", size: 116 }, inner, 2, 72) };
  const titleLines = wrap(f.name, titleStyle, inner);
  titleLines.forEach((line, i) => c.text(line, PAD, 690 + i * titleStyle.size * 1.04, titleStyle, t.text));
  let y = 690 + (titleLines.length - 1) * titleStyle.size * 1.04;
  const headStyle: TextStyle = { font: "sans", size: fitSize(f.headline, { font: "sans", size: 44 }, inner, 2, 30) };
  const headLines = wrap(f.headline, headStyle, inner);
  headLines.forEach((line, i) => c.text(line, PAD, y + 80 + i * headStyle.size * 1.3, headStyle, t.pop));
  y += 80 + (headLines.length - 1) * headStyle.size * 1.3;
  pills(c, chips(f), PAD, y + 40, 26, t);

  const chartTop = Math.max(1060, y + 170);
  const caption = f.peakHour !== undefined ? `my day · busiest at ${hourLabel(f.peakHour)}` : "my day";
  c.text(caption, PAD, chartTop - 22, { font: "mono", size: 26 }, t.soft);
  hourChart(c, f, PAD, chartTop, inner, 110, 22, t);
  stats(c, f, PAD, chartTop + 235, 300, 72, t);

  const band = 1450;
  c.fillRect(0, band, W, H - band, PAPER);
  c.text("Find yours", PAD, band + 76, { font: "sans", size: 40 }, INK);
  c.text(SHARE_COMMAND, PAD, band + 146, { font: "mono", size: 56 }, t.bg);
  c.text(REPO_LABEL, PAD, band + 200, { font: "mono", size: 28 }, INK2);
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
