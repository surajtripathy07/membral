import { describe, expect, it } from "vitest";
import {
  emblemTiles,
  LOOK_INK,
  LOOK_PAPER,
  letterMark,
  mixColor,
  TYPE_COLORS,
  typePalette,
} from "../../profile/type-look.js";
import { AI_TYPE_CODES } from "../../profile/types-catalog.js";

describe("type look", () => {
  it("gives every type its own colour and a highlight", () => {
    expect(Object.keys(TYPE_COLORS).sort()).toEqual([...AI_TYPE_CODES].sort());
    expect(new Set(Object.values(TYPE_COLORS).map(([bg]) => bg)).size).toBe(16);
    for (const [bg, pop] of Object.values(TYPE_COLORS)) {
      expect(bg).toMatch(/^#[0-9a-f]{6}$/);
      expect(pop).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("mixes colours channel by channel, rounded", () => {
    expect(mixColor("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixColor("#2338c8", LOOK_INK, 0)).toBe("#2338c8");
    expect(mixColor("#2338c8", LOOK_INK, 1)).toBe(LOOK_INK);
  });

  it("derives a palette from the type's colours, and falls back for an unknown code", () => {
    const p = typePalette("OBDS");
    expect(p).toEqual({
      bg: "#2338c8",
      shade: mixColor("#2338c8", LOOK_INK, 0.3),
      soft: mixColor("#2338c8", LOOK_PAPER, 0.55),
      pop: "#ffd84a",
      text: LOOK_PAPER,
    });
    expect(typePalette("ZZZZ")).toEqual(p);
  });

  it("lays four tiles out two by two inside the unit square", () => {
    const tiles = emblemTiles("OTLR");
    expect(tiles.map((t) => t.letter).join("")).toBe("OTLR");
    expect(tiles[0]).toMatchObject({ x: 0, y: 0 });
    expect(tiles[1].y).toBe(0);
    expect(tiles[2].x).toBe(0);
    for (const t of tiles) {
      expect(t.x + t.side).toBeLessThanOrEqual(1 + 1e-9);
      expect(t.y + t.side).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("draws something for every letter, inside its tile, and a fallback for others", () => {
    for (const letter of "OHBTDLSR") {
      const shapes = letterMark(letter);
      expect(shapes.length).toBeGreaterThan(0);
      for (const m of shapes) {
        const box =
          m.kind === "polygon"
            ? m.points.flat()
            : m.kind === "rect"
              ? [m.x, m.y, m.x + m.w, m.y + m.h]
              : [m.cx - m.r, m.cy - m.r, m.cx + m.r, m.cy + m.r];
        for (const v of box) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(letterMark("?").length).toBe(5);
  });
});
