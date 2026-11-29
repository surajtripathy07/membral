// clampWireText: the shared upload clamp. Pins current behaviour.
import { describe, expect, it } from "vitest";
import { clampWireText } from "../../sessions/wire-limits.js";

describe("clampWireText", () => {
  it("returns the input unchanged at or under the limit", () => {
    expect(clampWireText("", 10)).toBe("");
    expect(clampWireText("abc", 10)).toBe("abc");
    const exact = "x".repeat(100);
    expect(clampWireText(exact, 100)).toBe(exact);
  });

  it("cuts over-limit text, appends a visible marker, and stays within max", () => {
    const out = clampWireText("x".repeat(1000), 200);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.startsWith("x".repeat(136))).toBe(true);
    expect(out).toBe(`${"x".repeat(136)}\n…[truncated 864 chars by membral]`);
  });

  it("does not end the kept text on half of a surrogate pair", () => {
    // keep = 100 - 64 = 36; index 35 is the high surrogate of the emoji at 35..36.
    const s = `${"a".repeat(35)}😀${"b".repeat(100)}`;
    const out = clampWireText(s, 100);
    expect(out.startsWith(`${"a".repeat(35)}\n…[truncated `)).toBe(true);
    expect(out).toContain(`truncated ${s.length - 35} chars`);
    expect(out.length).toBeLessThanOrEqual(100);
  });

  it("keeps nothing but the marker when max is smaller than the marker reserve", () => {
    const out = clampWireText("y".repeat(50), 10);
    expect(out).toBe("\n…[truncated 50 chars by membral]");
  });
});
