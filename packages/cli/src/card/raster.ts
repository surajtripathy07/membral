// A small RGB canvas for the share cards: filled outlines with anti-aliased
// edges, and text drawn from the glyph outlines in ./glyphs.ts. Just enough to
// draw rectangles and lines of text, so `membral profile` can write PNGs with
// no native image library and no font files.
//
// Fills use the signed-area accumulation method (as in font-rs): every edge
// adds its exact coverage to a buffer, and a running sum along each row turns
// that into how much of each pixel is inside the shape.

import { FONTS, type GlyphFont } from "./glyphs.js";

export type FontName = keyof typeof FONTS;
export type Rgb = readonly [number, number, number];
type Point = [number, number];
type Contour = Point[];

/** "#1c1a17" → [28, 26, 23]. */
export function hex(color: string): Rgb {
  const n = Number.parseInt(color.replace(/^#/, ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export class Canvas {
  readonly rgb: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
    background: Rgb,
  ) {
    this.rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) this.rgb.set(background, i * 3);
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb): void {
    this.fill([rectContour(x, y, w, h)], color);
  }

  /** Fills the contours (non-zero winding, same-direction overlaps saturate) with anti-aliased edges. */
  fill(contours: readonly Contour[], color: Rgb): void {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const c of contours) {
      for (const [x, y] of c) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const x0 = Math.max(0, Math.floor(minX));
    const y0 = Math.max(0, Math.floor(minY));
    const x1 = Math.min(this.width, Math.ceil(maxX));
    const y1 = Math.min(this.height, Math.ceil(maxY));
    if (x1 <= x0 || y1 <= y0) return;
    const w = x1 - x0;
    const h = y1 - y0;
    // Two spare columns per row: an edge on the right border writes one past it.
    const stride = w + 2;
    const acc = new Float32Array(stride * h);
    for (const c of contours) {
      for (let i = 0; i < c.length; i++) {
        const a = c[i];
        const b = c[(i + 1) % c.length];
        addLine(acc, stride, w, h, clampX(a[0] - x0, w), a[1] - y0, clampX(b[0] - x0, w), b[1] - y0);
      }
    }
    for (let row = 0; row < h; row++) {
      let sum = 0;
      for (let col = 0; col < w; col++) {
        sum += acc[row * stride + col];
        const cover = Math.min(1, Math.abs(sum));
        if (cover <= 0.001) continue;
        const i = ((y0 + row) * this.width + x0 + col) * 3;
        for (let k = 0; k < 3; k++)
          this.rgb[i + k] = Math.round(this.rgb[i + k] + (color[k] - this.rgb[i + k]) * cover);
      }
    }
  }

  /** Draws one line of text with its baseline at y; returns the width drawn. */
  text(str: string, x: number, y: number, opts: TextStyle, color: Rgb): number {
    const { contours, width } = textContours(str, x, y, opts);
    this.fill(contours, color);
    return width;
  }
}

export interface TextStyle {
  font: FontName;
  size: number;
  /** Extra space after each character, in pixels. */
  tracking?: number;
}

function clampX(x: number, w: number): number {
  return Math.min(w, Math.max(0, x));
}

/** Adds one edge's signed coverage to the accumulation buffer (coordinates already inside the box in x). */
function addLine(
  acc: Float32Array,
  stride: number,
  w: number,
  h: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  if (Math.abs(ay - by) < 1e-6) return;
  const dir = ay < by ? 1 : -1;
  const [px, py, qx, qy] = ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay];
  const dxdy = (qx - px) / (qy - py);
  let x = px;
  let yStart = Math.floor(py);
  if (py < 0) {
    x -= py * dxdy;
    yStart = 0;
  }
  const yEnd = Math.min(h, Math.ceil(qy));
  for (let y = yStart; y < yEnd; y++) {
    const line = y * stride;
    const dy = Math.min(y + 1, qy) - Math.max(y, py);
    const xNext = x + dxdy * dy;
    const d = dy * dir;
    const lo = Math.min(x, xNext);
    const hi = Math.max(x, xNext);
    const loFloor = Math.floor(lo);
    const loI = Math.min(w, loFloor);
    const hiCeil = Math.ceil(hi);
    const hiI = hiCeil;
    if (hiI <= loI + 1) {
      const mid = 0.5 * (x + xNext) - loFloor;
      acc[line + loI] += d - d * mid;
      acc[line + loI + 1] += d * mid;
    } else {
      const s = 1 / (hi - lo);
      const loF = lo - loFloor;
      const a0 = 0.5 * s * (1 - loF) * (1 - loF);
      const hiF = hi - hiCeil + 1;
      const am = 0.5 * s * hiF * hiF;
      acc[line + loI] += d * a0;
      if (hiI === loI + 2) {
        acc[line + loI + 1] += d * (1 - a0 - am);
      } else {
        const a1 = s * (1.5 - loF);
        acc[line + loI + 1] += d * (a1 - a0);
        for (let xi = loI + 2; xi < hiI - 1; xi++) acc[line + xi] += d * s;
        const a2 = a1 + (hiI - loI - 3) * s;
        acc[line + hiI - 1] += d * (1 - a2 - am);
      }
      acc[line + hiI] += d * am;
    }
    x = xNext;
  }
}

export function rectContour(x: number, y: number, w: number, h: number): Contour {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

// ---- text --------------------------------------------------------------------

type Parsed = { advance: number; contours: Contour[] };
const parsedCache = new Map<string, Parsed>();

/** Flattens one glyph outline at a given pixel scale, origin at the baseline, y down. */
function glyph(font: FontName, ch: string, scale: number): Parsed | undefined {
  const key = `${font}\u0000${scale}\u0000${ch}`;
  const hit = parsedCache.get(key);
  if (hit) return hit;
  const entry = FONTS[font].glyphs[ch];
  if (!entry) return undefined;
  const [advance, outline] = entry;
  const tokens = outline.split(" ");
  const contours: Contour[] = [];
  let cur: Contour = [];
  let px = 0;
  let py = 0;
  let i = 0;
  const num = () => Number(tokens[i++]);
  const pt = (): Point => {
    const gx = num() * scale;
    const gy = -num() * scale;
    return [gx, gy];
  };
  while (i < tokens.length) {
    const op = tokens[i++];
    if (op === "M") {
      if (cur.length > 1) contours.push(cur);
      [px, py] = pt();
      cur = [[px, py]];
    } else if (op === "L") {
      [px, py] = pt();
      cur.push([px, py]);
    } else if (op === "Q") {
      const [cx, cy] = pt();
      const [ex, ey] = pt();
      const n = steps(Math.hypot(cx - px, cy - py) + Math.hypot(ex - cx, ey - cy));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const u = 1 - t;
        cur.push([u * u * px + 2 * u * t * cx + t * t * ex, u * u * py + 2 * u * t * cy + t * t * ey]);
      }
      [px, py] = [ex, ey];
    } else if (op === "C") {
      const [c1x, c1y] = pt();
      const [c2x, c2y] = pt();
      const [ex, ey] = pt();
      const n = steps(
        Math.hypot(c1x - px, c1y - py) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(ex - c2x, ey - c2y),
      );
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const u = 1 - t;
        cur.push([
          u * u * u * px + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex,
          u * u * u * py + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey,
        ]);
      }
      [px, py] = [ex, ey];
    } else if (op === "Z") {
      if (cur.length > 1) contours.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) contours.push(cur);
  const parsed = { advance: advance * scale, contours };
  parsedCache.set(key, parsed);
  return parsed;
}

/** Line segments per curve: about one per 3 px of control polygon, at least 2. */
function steps(length: number): number {
  return Math.max(2, Math.min(48, Math.ceil(length / 3)));
}

function scaleOf(font: GlyphFont, size: number): number {
  return size / font.unitsPerEm;
}

/** A character the fonts don't hold is drawn as "?", so a card never fails on unusual input. */
function charOf(font: FontName, ch: string): string {
  return FONTS[font].glyphs[ch] ? ch : "?";
}

export function measure(str: string, opts: TextStyle): number {
  const scale = scaleOf(FONTS[opts.font], opts.size);
  let width = 0;
  const chars = [...str];
  for (const ch of chars) width += (FONTS[opts.font].glyphs[charOf(opts.font, ch)]?.[0] ?? 0) * scale;
  return width + (opts.tracking ?? 0) * Math.max(0, chars.length - 1);
}

function textContours(str: string, x: number, y: number, opts: TextStyle): { contours: Contour[]; width: number } {
  const scale = scaleOf(FONTS[opts.font], opts.size);
  const contours: Contour[] = [];
  let pen = x;
  const chars = [...str];
  chars.forEach((raw, i) => {
    const g = glyph(opts.font, charOf(opts.font, raw), scale);
    if (!g) return;
    for (const c of g.contours) contours.push(c.map(([gx, gy]) => [gx + pen, gy + y] as Point));
    pen += g.advance + (i < chars.length - 1 ? (opts.tracking ?? 0) : 0);
  });
  return { contours, width: pen - x };
}

/** Breaks text into lines no wider than maxWidth, at spaces; a single long word keeps its own line. */
export function wrap(str: string, opts: TextStyle, maxWidth: number): string[] {
  const words = str.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, opts) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The largest size, from `size` down to `min`, at which the text fits in `maxLines` lines of maxWidth. */
export function fitSize(str: string, opts: TextStyle, maxWidth: number, maxLines: number, min: number): number {
  for (let size = opts.size; size > min; size -= 2) {
    const style = { ...opts, size };
    const lines = wrap(str, style, maxWidth);
    if (lines.length <= maxLines && lines.every((l) => measure(l, style) <= maxWidth)) return size;
  }
  return min;
}
