import { describe, expect, it } from "vitest";
import { AI_AXES, AI_TYPE_CODES, AI_TYPES, getAiType } from "../../profile/types-catalog.js";

describe("AI type catalogue", () => {
  it("has sixteen types, one for every combination of the four axes", () => {
    const expected = new Set<string>();
    const [a, b, c, d] = AI_AXES;
    for (const w of [a.left.letter, a.right.letter])
      for (const x of [b.left.letter, b.right.letter])
        for (const y of [c.left.letter, c.right.letter])
          for (const z of [d.left.letter, d.right.letter]) expected.add(`${w}${x}${y}${z}`);
    expect(new Set(AI_TYPE_CODES)).toEqual(expected);
    expect(AI_TYPES).toHaveLength(16);
  });

  it("gives every type a unique name and pairings that exist", () => {
    expect(new Set(AI_TYPES.map((t) => t.name)).size).toBe(16);
    for (const t of AI_TYPES) {
      for (const pair of t.worksBestWith) {
        expect(getAiType(pair)).toBeDefined();
        expect(pair).not.toBe(t.code);
      }
    }
  });

  it("pairs each type with its full opposite and its opposite on sub-agents and model, both ways", () => {
    const flip: Record<string, string> = { O: "H", H: "O", B: "T", T: "B", D: "L", L: "D", S: "R", R: "S" };
    for (const t of AI_TYPES) {
      const [o, b, d, s] = t.code;
      const opposite = [o, b, d, s].map((l) => flip[l]).join("");
      const balance = `${flip[o]}${b}${flip[d]}${s}`;
      expect(t.worksBestWith).toEqual([opposite, balance]);
      for (const pair of t.worksBestWith) expect(getAiType(pair)?.worksBestWith).toContain(t.code);
    }
  });

  it("makes no claim the four counts cannot back", () => {
    const copy = AI_TYPES.flatMap((t) => [
      t.headline,
      t.tagline,
      t.persona,
      t.howYouWork,
      ...t.strengths,
      ...t.blindSpots,
      t.tip,
    ]);
    for (const line of copy) {
      expect(line).not.toMatch(
        /\bevery (single )?day\b|\bdaily\b|\bcheap|\bper dollar|\bhigh.quality|\bswarm\b|\bdeepest\b|\bquick model\b|\bmost of (your|them|it)\b|\bevenly\b|sub-agents on a/i,
      );
    }
  });

  it("looks types up by code in any case", () => {
    expect(getAiType("obds")?.name).toBe("The Conductor");
    expect(getAiType("HTLR")?.name).toBe("The Explorer");
    expect(getAiType("ZZZZ")).toBeUndefined();
  });
});
