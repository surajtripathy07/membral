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

  it("looks types up by code in any case", () => {
    expect(getAiType("obds")?.name).toBe("The Conductor");
    expect(getAiType("HTLR")?.name).toBe("The Explorer");
    expect(getAiType("ZZZZ")).toBeUndefined();
  });
});
