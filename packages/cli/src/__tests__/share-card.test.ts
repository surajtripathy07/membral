import { inflateSync } from "node:zlib";
import { AI_TYPE_CODES, buildProfileDocument, computeProfileStats, type SessionSummary } from "@membral/core";
import { describe, expect, it } from "vitest";
import { crc32, encodePng } from "../card/png.js";
import { Canvas, fitSize, hex, measure, wrap } from "../card/raster.js";
import {
  cardFacts,
  renderShareCards,
  renderStoryCard,
  renderWideCard,
  STORY_COVERED_FROM,
  TYPE_COLORS,
} from "../share-card.js";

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
    extensions: { rb: 3 },
    tokens: { input: 1e6, output: 1e6, cacheRead: 2e8, cacheCreation: 1e6 },
    subAgentCount: 0,
    ...overrides,
  };
}

/** Twelve fictional sessions on twelve days in a row: enough for a type, and the On a roll badge first. */
function doc(count = 12, year?: number) {
  const list = Array.from({ length: count }, (_, i) => s(`2026-03-${String(1 + i).padStart(2, "0")}T23:00:00Z`));
  return buildProfileDocument(computeProfileStats(list, "UTC"), {
    generatedOn: "2026-11-30",
    recentDaysLeftOut: 7,
    year,
  });
}

/** Decodes the PNGs encodePng writes (RGB, 8-bit, filter byte per row) back to pixels. */
function decode(png: Buffer): { width: number; height: number; rgb: Uint8Array } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    const type = png.subarray(at + 4, at + 8).toString("ascii");
    expect(png.readUInt32BE(at + 8 + len)).toBe(crc32(png.subarray(at + 4, at + 8 + len)));
    if (type === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const rgb = new Uint8Array(width * height * 3);
  const row = width * 3;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    expect(filter).toBe(1);
    for (let i = 0; i < row; i++) {
      const left = i >= 3 ? rgb[y * row + i - 3] : 0;
      rgb[y * row + i] = (raw[y * (row + 1) + 1 + i] + left) & 0xff;
    }
  }
  return { width, height, rgb };
}

describe("encodePng", () => {
  it("round-trips pixels through a valid PNG", () => {
    const rgb = Uint8Array.from({ length: 4 * 3 * 3 }, (_, i) => (i * 37) % 256);
    const png = encodePng(4, 3, rgb);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(decode(png)).toEqual({ width: 4, height: 3, rgb });
  });

  it("refuses a buffer of the wrong size", () => {
    expect(() => encodePng(2, 2, new Uint8Array(5))).toThrow(/does not match/);
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });
});

describe("Canvas", () => {
  const at = (c: Canvas, x: number, y: number) => [...c.rgb.subarray((y * c.width + x) * 3, (y * c.width + x) * 3 + 3)];

  it("fills whole pixels solid and blends a half-covered edge", () => {
    const c = new Canvas(10, 4, hex("#ffffff"));
    c.fillRect(2, 0, 3.5, 4, hex("#000000"));
    expect(at(c, 1, 1)).toEqual([255, 255, 255]);
    expect(at(c, 3, 1)).toEqual([0, 0, 0]);
    expect(at(c, 5, 1)).toEqual([128, 128, 128]);
    expect(at(c, 6, 1)).toEqual([255, 255, 255]);
  });

  it("clips shapes that run off the canvas", () => {
    const c = new Canvas(4, 4, hex("#ffffff"));
    expect(() => c.fillRect(-5, -5, 20, 20, hex("#112233"))).not.toThrow();
    expect(at(c, 0, 0)).toEqual([0x11, 0x22, 0x33]);
    expect(at(c, 3, 3)).toEqual([0x11, 0x22, 0x33]);
  });

  it("draws text inside its measured width", () => {
    const c = new Canvas(200, 60, hex("#ffffff"));
    const style = { font: "sans" as const, size: 32 };
    const width = c.text("Hello", 10, 40, style, hex("#000000"));
    expect(width).toBeCloseTo(measure("Hello", style));
    let inked = 0;
    for (let x = 0; x < 200; x++) for (let y = 0; y < 60; y++) if (at(c, x, y)[0] < 128) inked++;
    expect(inked).toBeGreaterThan(100);
    for (let y = 0; y < 60; y++) expect(at(c, Math.ceil(10 + width) + 2, y)).toEqual([255, 255, 255]);
  });

  it("draws a character the fonts lack as a question mark", () => {
    const style = { font: "serif" as const, size: 20 };
    expect(measure("漢", style)).toBe(measure("?", style));
  });
});

describe("wrap and fitSize", () => {
  const style = { font: "sans" as const, size: 40 };

  it("breaks at spaces so each line fits", () => {
    const lines = wrap("I direct my AI agents, scene by scene, every day.", style, 400);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(measure(line, style)).toBeLessThanOrEqual(400);
    expect(lines.join(" ")).toBe("I direct my AI agents, scene by scene, every day.");
  });

  it("shrinks text until it fits the lines allowed, but not below the floor", () => {
    const size = fitSize("The Pair Programmer", { font: "serif", size: 96 }, 500, 1, 30);
    expect(size).toBeLessThan(96);
    expect(measure("The Pair Programmer", { font: "serif", size })).toBeLessThanOrEqual(500);
    expect(fitSize("The Pair Programmer", { font: "serif", size: 96 }, 10, 1, 30)).toBe(30);
  });
});

describe("share cards", () => {
  it("show the type, tier, top badge and sessions, labelled by year when there is one", () => {
    const facts = cardFacts(doc())!;
    expect(facts).toMatchObject({ label: "my AI type", topBadge: "On a roll", sessions: 12 });
    expect(facts.code).toMatch(/^[OH][BT][DL][SR]$/);
    expect(facts.tier).toBe("Tokenmaxxer");
    expect(cardFacts(doc(12, 2026))?.label).toBe("my 2026 with AI agents");
  });

  it("are not made without an AI type", () => {
    expect(cardFacts(doc(4))).toBeUndefined();
    expect(renderShareCards(doc(4))).toBeUndefined();
  });

  it("render as 1200 x 630 and 1080 x 1920 PNGs in the type's colour, with the command on paper", () => {
    const d = doc();
    const cards = renderShareCards(d)!;
    const wide = decode(cards.card);
    const story = decode(cards.story);
    expect([wide.width, wide.height]).toEqual([1200, 630]);
    expect([story.width, story.height]).toEqual([1080, 1920]);
    const px = (img: { width: number; rgb: Uint8Array }, x: number, y: number) => [
      ...img.rgb.subarray((y * img.width + x) * 3, (y * img.width + x) * 3 + 3),
    ];
    const typeColor = hex(TYPE_COLORS[cardFacts(d)!.code][0]);
    expect(px(wide, 20, 20)).toEqual([...typeColor]);
    expect(px(story, 20, 20)).toEqual([...typeColor]);
    expect(px(wide, 20, 620)).toEqual([0xee, 0xf0, 0xeb]);
    expect(px(story, 20, 1900)).toEqual([0xee, 0xf0, 0xeb]);
  });

  it("give every one of the sixteen types its own colour", () => {
    expect(Object.keys(TYPE_COLORS).sort()).toEqual([...AI_TYPE_CODES].sort());
    expect(new Set(Object.values(TYPE_COLORS).map(([bg]) => bg)).size).toBe(16);
  });

  it("chart the sessions by hour and mark the peak", () => {
    const facts = cardFacts(doc())!;
    expect(facts.hours).toHaveLength(24);
    expect(facts.hours[23]).toBe(12);
    expect(facts.peakHour).toBe(23);
  });

  it("keep everything on a story above the part a story app covers", () => {
    const long = { ...cardFacts(doc())!, name: "The Pair Programmer", headline: "x ".repeat(80), tier: "Tokenmaxxer" };
    const c = renderStoryCard(long);
    let inked = 0;
    for (let i = STORY_COVERED_FROM * c.width * 3; i < c.rgb.length; i += 3) {
      if (c.rgb[i] !== 0xee || c.rgb[i + 1] !== 0xf0 || c.rgb[i + 2] !== 0xeb) inked++;
    }
    expect(inked).toBe(0);
  });

  it("draw every letter's tile, with no peak hour too", () => {
    const base = cardFacts(doc())!;
    for (const code of ["OBDS", "HTLR"]) {
      const facts = { ...base, code, hours: Array(24).fill(0), peakHour: undefined };
      expect(renderWideCard(facts).width).toBe(1200);
      expect(renderStoryCard(facts).height).toBe(1920);
    }
  });

  it("put the API-price estimate where the peak hour was, and leave the peak hour when there is none", () => {
    const priced = (usd: number) => s("2026-03-01T23:00:00Z", { apiCost: { usd, unpricedTokens: 0 } });
    const list = Array.from({ length: 12 }, () => priced(2.5));
    const d = buildProfileDocument(computeProfileStats(list, "UTC"), {
      generatedOn: "2026-11-30",
      recentDaysLeftOut: 7,
    });
    const facts = cardFacts(d)!;
    expect(facts.apiCostUsd).toBe(30);
    expect(cardFacts(doc())!.apiCostUsd).toBe(0);
    const without = { ...facts, apiCostUsd: 0 };
    expect(renderWideCard(facts).rgb).not.toEqual(renderWideCard(without).rgb);
    expect(renderStoryCard(facts).rgb).not.toEqual(renderStoryCard(without).rgb);
    // A wide dollar figure in the last column still ends before the emblem (wide card) and the margin (story).
    expect(64 + 2 * 215 + measure("$999K", { font: "serif", size: 54 })).toBeLessThan(840);
    expect(88 + 2 * 300 + measure("$999K", { font: "serif", size: 72 })).toBeLessThan(1080 - 88);
  });

  it("keep a long name and headline on the card", () => {
    const facts = { ...cardFacts(doc())!, name: "The Pair Programmer", headline: "x ".repeat(80) };
    expect(() => renderWideCard(facts)).not.toThrow();
    expect(() => renderStoryCard(facts)).not.toThrow();
  });
});
