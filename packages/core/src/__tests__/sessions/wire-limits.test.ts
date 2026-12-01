import { describe, expect, it } from "vitest";
import { clampWireText } from "../../sessions/wire-limits.js";

describe("clampWireText", () => {
  it("returns text that fits unchanged", () => {
    expect(clampWireText("short", 100)).toBe("short");
    expect(clampWireText("x".repeat(100), 100)).toBe("x".repeat(100));
  });

  it("cuts long text to at most max chars with a visible marker", () => {
    const out = clampWireText("a".repeat(500), 200);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out).toMatch(/\n…\[truncated 364 chars by membral\]$/);
  });

  it("never ends the kept part on half of a surrogate pair", () => {
    const s = `${"a".repeat(135)}😀${"b".repeat(400)}`;
    const out = clampWireText(s, 200);
    const kept = out.slice(0, out.indexOf("\n…"));
    expect(kept.endsWith("a")).toBe(true);
    expect(kept.length).toBe(135);
  });
});
