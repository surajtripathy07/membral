// How each AI type looks: its colours and the emblem drawn for its four letters.
//
// Shared by the share images `membral profile` writes (packages/cli/src/share-card.ts, which rasterises the shapes)
// and the public /types pages on membral.me (which draw the same shapes as SVG), so a type's page and the card people
// share are the same picture. Pure data and arithmetic: no runtime dependencies.

import type { AiTypeCode } from "./types-catalog.js";

/** The page and card paper, ink and secondary ink, matching the `.landing` tokens on membral.me. */
export const LOOK_PAPER = "#eef0eb";
export const LOOK_INK = "#121410";
export const LOOK_INK2 = "#454940";

/** One colour per AI type, dark enough to carry paper-coloured text, and a bright highlight that stands out on it. */
export const TYPE_COLORS: Readonly<Record<AiTypeCode, readonly [background: string, highlight: string]>> = {
  OBDS: ["#2338c8", "#ffd84a"],
  OBDR: ["#3b2fa8", "#ffd84a"],
  OBLS: ["#6a2bb0", "#ffd84a"],
  OBLR: ["#8e2a9e", "#ffd84a"],
  OTDS: ["#a8246a", "#9ff0ff"],
  OTDR: ["#b8283f", "#9ff0ff"],
  OTLS: ["#b73b22", "#9ff0ff"],
  OTLR: ["#a35213", "#9ff0ff"],
  HBDS: ["#7d630b", "#c9f6ff"],
  HBDR: ["#56700f", "#ffe98a"],
  HBLS: ["#2b7327", "#ffe066"],
  HBLR: ["#13704f", "#ffe066"],
  HTDS: ["#0e6f70", "#ffe066"],
  HTDR: ["#14668d", "#ffd84a"],
  HTLS: ["#1d58aa", "#ffd84a"],
  HTLR: ["#2d4766", "#ffd84a"],
};

export interface TypePalette {
  /** The type's colour: the card and page background. */
  bg: string;
  /** Tile and pill backgrounds, a step darker than bg. */
  shade: string;
  /** Secondary text and quiet bars. */
  soft: string;
  /** The code, the headline and the peak bar. */
  pop: string;
  /** Main text, paper-coloured. */
  text: string;
}

function rgbOf(color: string): [number, number, number] {
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(rgb: readonly number[]): string {
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** `a` moved `t` of the way towards `b`, rounded to whole channel values. */
export function mixColor(a: string, b: string, t: number): string {
  const ra = rgbOf(a);
  const rb = rgbOf(b);
  return hexOf(ra.map((v, k) => Math.round(v + (rb[k] - v) * t)));
}

/** The five colours a type's card and page are drawn in. An unknown code falls back to OBDS. */
export function typePalette(code: string): TypePalette {
  const [bg, pop] = TYPE_COLORS[code as AiTypeCode] ?? TYPE_COLORS.OBDS;
  return { bg, shade: mixColor(bg, LOOK_INK, 0.3), soft: mixColor(bg, LOOK_PAPER, 0.55), pop, text: LOOK_PAPER };
}

/**
 * One filled shape of a letter's mark, in a unit tile: (0, 0) is the tile's top left and 1 its side. A ring is the
 * band between radius r and r - width.
 */
export type MarkShape =
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "ring"; cx: number; cy: number; r: number; width: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number; r: number }
  | { kind: "polygon"; points: readonly (readonly [number, number])[] };

/** The mark for one letter of a code, in a unit tile. */
export function letterMark(letter: string): MarkShape[] {
  const bar = (x: number, y: number, w: number, h: number): MarkShape => ({ kind: "rect", x, y, w, h, r: h / 2 });
  const column = (i: number, h: number): MarkShape => ({
    kind: "rect",
    x: 0.19 + i * 0.13,
    y: 0.78 - h,
    w: 0.08,
    h,
    r: 0.03,
  });
  switch (letter) {
    case "O": {
      // a three by three grid of dots: a crew
      const out: MarkShape[] = [];
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) out.push({ kind: "circle", cx: 0.5 + i * 0.22, cy: 0.5 + j * 0.22, r: 0.075 });
      return out;
    }
    case "H":
      return [{ kind: "circle", cx: 0.5, cy: 0.5, r: 0.27 }];
    case "B":
      return [{ kind: "rect", x: 0.2, y: 0.36, w: 0.6, h: 0.28, r: 0.06 }];
    case "T":
      return [0.6, 0.42, 0.54, 0.32].map((w, i) => bar(0.2, 0.23 + i * 0.16, w, 0.075));
    case "D":
      return [
        { kind: "ring", cx: 0.5, cy: 0.5, r: 0.31, width: 0.06 },
        { kind: "ring", cx: 0.5, cy: 0.5, r: 0.19, width: 0.06 },
        { kind: "circle", cx: 0.5, cy: 0.5, r: 0.07 },
      ];
    case "L": {
      // two play triangles: fast forward
      const h = 0.25;
      const tri = (tx: number): MarkShape => ({
        kind: "polygon",
        points: [
          [tx, 0.5 - h],
          [tx + h * 1.05, 0.5],
          [tx, 0.5 + h],
        ],
      });
      return [tri(0.5 - h * 1.1), tri(0.5 + h * 0.02)];
    }
    case "S":
      return [0.58, 0.14, 0.1, 0.46, 0.12].map((h, i) => column(i, h));
    default:
      return [0, 1, 2, 3, 4].map((i) => column(i, 0.28));
  }
}

/** A type's emblem is a 2 x 2 grid of tiles, one per letter in reading order, in a unit square: the gap between tiles
 *  as a share of the square, and each tile's corner radius and corner letter as shares of the tile. */
export const EMBLEM_GAP = 0.04;
export const EMBLEM_TILE_RADIUS = 0.12;
export const EMBLEM_LETTER = { inset: 0.08, baseline: 0.2, size: 0.13 } as const;

/** Each letter's tile in a unit-square emblem: its top left corner and side. */
export function emblemTiles(code: string): { letter: string; x: number; y: number; side: number }[] {
  const side = (1 - EMBLEM_GAP) / 2;
  return [...code].map((letter, i) => ({
    letter,
    x: (i % 2) * (side + EMBLEM_GAP),
    y: Math.floor(i / 2) * (side + EMBLEM_GAP),
    side,
  }));
}
