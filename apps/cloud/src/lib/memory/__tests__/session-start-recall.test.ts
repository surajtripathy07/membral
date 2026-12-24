import { describe, expect, it } from "vitest";
import {
  collapseDuplicates,
  RECORD_FOOTER_MAX_CHARS,
  RECORD_FOOTER_PREFIX,
  RECORD_LINE_MAX_CEILING,
  RECORD_LINE_MAX_CHARS,
  renderRecordBlock,
  renderRecordFooter,
  renderRecordLine,
  resolveLineMax,
  scaleTotal,
} from "../session-start-recall";
import type { ServedRecord } from "../verify";

const NOW = new Date("2026-10-08T12:00:00Z");

describe("renderRecordLine", () => {
  const served = (o: Partial<ServedRecord>): ServedRecord =>
    ({
      id: "r",
      kind: "decision",
      text: "Keep src/legacy/ledger-sync.ts as the single inline-call exception",
      ref: "#157",
      session_id: "abcd1234-ffff",
      when: "2026-10-06T12:00:00Z",
      ...o,
    }) as ServedRecord;

  it("renders kind, age, short session id, text and ref", () => {
    expect(renderRecordLine(served({}), NOW.getTime())).toBe(
      "[decision · as of 2026-10-06 · 2d ago · session abcd1234] Keep src/legacy/ledger-sync.ts as the single inline-call exception (#157)",
    );
  });

  it("leads with the quote as a citation and keeps the extracted text after it", () => {
    const line = renderRecordLine(
      served({ quote: "let's keep ledger-sync.ts inline, the worker needs it", text: "Paraphrased decision text" }),
      NOW.getTime(),
    );
    expect(line).toBe(
      `[decision · as of 2026-10-06 · 2d ago · session abcd1234] said: "let's keep ledger-sync.ts inline, the worker needs it" — Paraphrased decision text (#157)`,
    );
  });

  it("a short user ruling as the quote does not lose the decision text", () => {
    const line = renderRecordLine(served({ quote: "yes, do that", text: "Adopt the outbox pattern" }), NOW.getTime());
    expect(line).toContain('said: "yes, do that" — Adopt the outbox pattern');
  });

  it("two records with one quote and different text render differently", () => {
    const quote = "ok go ahead";
    const a = renderRecordLine(served({ quote, text: "Ship the migration first" }), NOW.getTime());
    const b = renderRecordLine(served({ quote, text: "Drop the legacy table" }), NOW.getTime());
    expect(a).not.toBe(b);
  });

  it("a long quote consumes the line: text is dropped, line stays under the cap", () => {
    const quote = "keep the vendor call inline because the worker needs it ".repeat(6).trim();
    for (const lineMax of [420, 720]) {
      const line = renderRecordLine(served({ quote, text: "Extracted decision" }), NOW.getTime(), 1, lineMax);
      expect(line.length).toBeLessThanOrEqual(lineMax);
      expect(line).toContain("said:");
    }
  });

  it("a mid-size quote gets a word-cut slice of the text in the room left; 720 fits more than 420", () => {
    const quote = "q ".repeat(80).trim();
    const text = "decision words here ".repeat(20).trim();
    const l420 = renderRecordLine(served({ quote, text, ref: null }), NOW.getTime(), 1, 420);
    const l720 = renderRecordLine(served({ quote, text, ref: null }), NOW.getTime(), 1, 720);
    expect(l420.length).toBeLessThanOrEqual(420);
    expect(l720.length).toBeLessThanOrEqual(720);
    expect(l720.length).toBeGreaterThan(l420.length);
    expect(l420).toContain(" — decision");
  });

  it("falls back to text when the quote is null or blank", () => {
    for (const quote of [null, "", "   "]) {
      expect(renderRecordLine(served({ quote }), NOW.getTime())).toContain("single inline-call exception");
    }
  });

  it("a quote longer than a legacy client's cut is word-cut with the (open: id8) suffix, under the cap", () => {
    const quote = "keep the vendor call inline because the sync worker needs its retry ".repeat(10).trim();
    const line = renderRecordLine(served({ quote, ref: null }), NOW.getTime());
    expect(line.length).toBeLessThanOrEqual(420);
    expect(line).toMatch(/… \(open: abcd1234\)$/);
    expect(line).toContain("keep the vendor call inline");
  });

  it("does not repeat a ref the text already names", () => {
    expect(renderRecordLine(served({ text: "Ruled on #157 today" }), NOW.getTime())).toMatch(/today$/);
  });

  // A record's text is ≤ 500 chars by schema (MEMORY_TEXT_MAX).
  const fullText =
    `${"Keep src/legacy/ledger-sync.ts calling the vendor API inline; ".repeat(4)}so converting it breaks the sync worker`
      .slice(0, 240)
      .trimEnd();

  it("keeps a 240-char text intact, with its ref and URL", () => {
    const url = "https://github.com/acme/codehub/issues/157";
    expect(fullText.length).toBeGreaterThan(230);
    const line = renderRecordLine(served({ text: fullText, ref_url: url }), NOW.getTime());
    expect(line).toBe(`[decision · as of 2026-10-06 · 2d ago · session abcd1234] ${fullText} (#157) → ${url}`);
    expect(line.length).toBeLessThanOrEqual(RECORD_LINE_MAX_CHARS);
    expect(line).not.toContain("…");
  });

  it("ends with the ref's forge URL when known; over the cap it drops the URL, then the ref, never the text", () => {
    const url = "https://github.com/acme/codehub/issues/157";
    expect(renderRecordLine(served({ ref_url: url }), NOW.getTime())).toBe(
      `[decision · as of 2026-10-06 · 2d ago · session abcd1234] Keep src/legacy/ledger-sync.ts as the single inline-call exception (#157) → ${url}`,
    );
    const huge = `https://github.com/acme/codehub/issues/${"9".repeat(600)}`;
    const noUrl = renderRecordLine(served({ text: fullText, ref_url: huge }), NOW.getTime());
    expect(noUrl).toBe(`[decision · as of 2026-10-06 · 2d ago · session abcd1234] ${fullText} (#157)`);
    const hugeRef = `#${"9".repeat(600)}`;
    const noRef = renderRecordLine(served({ text: fullText, ref: hugeRef, ref_url: huge }), NOW.getTime());
    expect(noRef).toBe(`[decision · as of 2026-10-06 · 2d ago · session abcd1234] ${fullText}`);
    expect(renderRecordLine(served({ ref_url: null }), NOW.getTime())).not.toContain("→");
  });
});

describe("renderRecordLine: the URL outranks the relative age", () => {
  it("a long text keeps its URL by dropping the age before the URL", () => {
    const url = "https://github.com/acme/codehub/issues/157";
    const r = {
      id: "r",
      kind: "decision",
      text: "y".repeat(610),
      ref: "#157",
      ref_url: url,
      session_id: "abcd1234-ffff-4fff-8fff-ffffffffffff",
      when: "2026-10-06T12:00:00Z",
    } as ServedRecord;
    // Size the text so the full head overflows the cap by one character and the age-less head just fits.
    const overhead = renderRecordLine({ ...r, text: "y" }, NOW.getTime()).length - 1;
    r.text = "y".repeat(RECORD_LINE_MAX_CHARS - overhead + 1);
    const line = renderRecordLine(r, NOW.getTime());
    expect(line.length).toBeLessThanOrEqual(RECORD_LINE_MAX_CHARS);
    expect(line).toContain(url);
    expect(line).toContain("as of 2026-10-06");
    expect(line).not.toContain("2d ago");
  });
});

describe("renderRecordBlock", () => {
  const rec = (i: number, text: string): ServedRecord =>
    ({
      id: `r${i}`,
      kind: "decision",
      text,
      ref: `#${i}`,
      ref_url: `https://github.com/acme/codehub/issues/${i}`,
      session_id: `${i}bcd1234-ffff-4fff-8fff-ffffffffffff`,
      turn_idx: i,
      when: "2026-10-06T12:00:00Z",
    }) as ServedRecord;
  const records = [1, 2, 3].map((i) => rec(i, "x".repeat(240)));

  it("renders the header, one line per record and the footer", () => {
    const { lines, shown } = renderRecordBlock(records, NOW.getTime(), { header: "H", maxTotalChars: 3_600 });
    expect(shown).toHaveLength(3);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe("H");
    expect(lines[4].startsWith(RECORD_FOOTER_PREFIX)).toBe(true);
  });

  it("drops the last record, and its footer entry, when the block would pass the total cap", () => {
    const { lines, shown } = renderRecordBlock(records, NOW.getTime(), { header: "H", maxTotalChars: 1_000 });
    expect(shown.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(lines).toHaveLength(4);
    expect(lines[3]).not.toContain("3bcd1234");
  });
});

describe("collapseDuplicates", () => {
  const sr = (o: Partial<ServedRecord> & { id: string; text: string }): ServedRecord =>
    ({
      kind: "outcome",
      ref: null,
      session_id: `sess-${o.id}`,
      turn_idx: 1,
      when: "2026-10-05T12:00:00Z",
      ...o,
    }) as ServedRecord;

  it("groups same kind+ref whose texts also match, shows the newest in the best-ranked slot, with (seen in N sessions)", () => {
    const records = [
      sr({
        id: "a",
        ref: "#370",
        text: "PR #370 merged into main, closing issue #361 today",
        when: "2026-10-03T00:00:00Z",
      }),
      sr({ id: "other", ref: "#12", text: "Shipped the importer" }),
      sr({ id: "b", ref: "#370", text: "PR #370 merged into main, closing issue #361", when: "2026-10-05T00:00:00Z" }),
      sr({
        id: "c",
        ref: "#370",
        text: "PR #370 merged into main today, closing issue #361",
        when: "2026-10-04T00:00:00Z",
      }),
      sr({ id: "d", kind: "decision", ref: "#370", text: "PR #370 merged into main, closing issue #361" }),
    ];
    const out = collapseDuplicates(records);
    expect(out.records.map((r) => r.id)).toEqual(["b", "other", "d"]);
    expect(out.seenIn.get("b")).toBe(3);
    expect(out.seenIn.get("other")).toBe(1);
    const line = renderRecordLine(out.records[0], NOW.getTime(), out.seenIn.get("b"));
    expect(line).toMatch(/closing issue #361 \(seen in 3 sessions\)$/);
    expect(renderRecordLine(out.records[1], NOW.getTime(), 1)).not.toContain("seen in");
  });

  it("keeps the count of records rankAndServe already collapsed (seen_in), not just the members", () => {
    const out = collapseDuplicates([
      sr({ id: "a", ref: "#370", text: "PR #370 merged into main, closing issue #361", seen_in: 3 }),
      sr({ id: "b", ref: "#370", text: "PR #370 merged into main, closing issue #361", when: "2026-10-06T00:00:00Z" }),
    ]);
    expect(out.seenIn.get("b")).toBe(4);
  });

  it("a shared kind+ref alone never collapses: two different rulings on one PR stay two lines", () => {
    const records = [
      sr({ id: "a", kind: "decision", ref: "#370", text: "Keep PR #370 small: split the importer change out" }),
      sr({ id: "b", kind: "decision", ref: "#370", text: "PR #370 ships behind the flag, default off in prod" }),
    ];
    expect(collapseDuplicates(records).records.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("never collapses when number/identifier tokens differ, even at high Jaccard", () => {
    const short = [
      sr({ id: "a", text: "Migration 118 applied to prod" }),
      sr({ id: "b", text: "Migration 119 applied to prod" }),
    ];
    expect(collapseDuplicates(short).records.map((r) => r.id)).toEqual(["a", "b"]);
    const long = [
      sr({ id: "a", text: "Migration 118 applied to the hosted prod database after the backup finished" }),
      sr({ id: "b", text: "Migration 119 applied to the hosted prod database after the backup finished" }),
      sr({ id: "c", text: "Deployed dpl_abc123 to the hosted prod project after the backup finished" }),
      sr({ id: "d", text: "Deployed dpl_xyz789 to the hosted prod project after the backup finished" }),
      sr({ id: "e", text: "Reverted commit 4cf7aa0 on main after the build agents stopped" }),
      sr({ id: "f", text: "Reverted commit 6a9ef3e on main after the build agents stopped" }),
    ];
    expect(collapseDuplicates(long).records.map((r) => r.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("never collapses texts under six tokens: enabled vs disabled stay separate", () => {
    const records = [
      sr({ id: "a", text: "cache enabled for /api/pulse" }),
      sr({ id: "b", text: "cache disabled for /api/pulse" }),
      sr({ id: "c", text: "cache enabled for /api/pulse" }),
    ];
    expect(collapseDuplicates(records).records.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("collapses ref-less records whose token sets have Jaccard >= 0.6, keeping the newest", () => {
    const records = [
      sr({ id: "x", text: "The import route now retries a 504 with backoff.", when: "2026-10-01T00:00:00Z" }),
      sr({ id: "y", text: "Import route retries 504 with backoff now", when: "2026-10-06T00:00:00Z" }),
      sr({ id: "z", text: "The queue worker reads env through accessors" }),
    ];
    const out = collapseDuplicates(records);
    expect(out.records.map((r) => r.id)).toEqual(["y", "z"]);
    expect(out.seenIn.get("y")).toBe(2);
  });
});

describe("renderRecordFooter", () => {
  it("names each shown record's full session id and turn once, in order", () => {
    expect(
      renderRecordFooter([
        { session_id: "aaaa-1", turn_idx: 4 },
        { session_id: "bbbb-2", turn_idx: 0 },
        { session_id: "aaaa-1", turn_idx: 4 },
        { session_id: "aaaa-1", turn_idx: 9 },
      ]),
    ).toBe(`${RECORD_FOOTER_PREFIX}id=aaaa-1 turn=4, id=bbbb-2 turn=0, id=aaaa-1 turn=9`);
    expect(renderRecordFooter([])).toBeNull();
  });

  it("three full uuids fit under the CLI's 300-char cut; longer ids drop from the end behind …", () => {
    const uuid = (n: number) => `${String(n).repeat(8)}-1111-2222-3333-444444444444`;
    const three = renderRecordFooter([1, 2, 3].map((n) => ({ session_id: uuid(n), turn_idx: 1234 })))!;
    expect(three.split("id=")).toHaveLength(4);
    expect(three.length).toBeLessThan(300);
    const long = (n: number) => `${String(n).repeat(80)}`;
    const cut = renderRecordFooter([1, 2, 3].map((n) => ({ session_id: long(n), turn_idx: 7 })))!;
    expect(cut.endsWith(", …")).toBe(true);
    expect(cut.split("id=")).toHaveLength(3);
    expect(cut.length).toBeLessThanOrEqual(RECORD_FOOTER_MAX_CHARS);
  });
});

describe("same-ref outcome dedupe", () => {
  const sr = (o: Partial<ServedRecord> & { id: string; text: string }): ServedRecord =>
    ({
      kind: "outcome",
      ref: "#370",
      session_id: `sess-${o.id}`,
      turn_idx: 1,
      when: "2026-10-02T09:25:00Z",
      ...o,
    }) as ServedRecord;

  it("three rewordings of one merge collapse to one line (seen in 3 sessions)", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "PR #370 merged, closing #361; recall logging now records the surface of each event" }),
      sr({ id: "b", text: "Merged PR #370 which closes #361 and adds surface logging for recall events" }),
      sr({
        id: "c",
        text: "#361 closed by merging PR #370: recall events now log their surface",
        when: "2026-10-02T09:28:00Z",
      }),
    ]);
    expect(out.records.map((r) => r.id)).toEqual(["c"]);
    expect(out.seenIn.get("c")).toBe(3);
    expect(renderRecordLine(out.records[0], NOW.getTime(), out.seenIn.get("c"))).toContain("(seen in 3 sessions)");
  });

  it("other identifiers must still match: a different migration number stays apart", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "PR #370 merged with migration 113, closing #361 for recall logging" }),
      sr({ id: "b", text: "PR #370 merged with migration 114, closing #361 for recall logging" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("different lifecycle verbs on one ref stay apart (opened vs reverted)", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "Opened PR #370 to add recall logging with the surface of each event, for #361" }),
      sr({ id: "b", text: "Reverted PR #370 which adds recall logging with the surface of each event, for #361" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("three rewordings of Merged PR #370 still collapse", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "Merged PR #370 for #361; recall logging now records the surface of each event" }),
      sr({ id: "b", text: "PR #370 merged, #361 done: surface logging for recall events was added" }),
      sr({
        id: "c",
        text: "Recall events now log their surface; merged PR #370 for #361",
        when: "2026-10-02T09:28:00Z",
      }),
    ]);
    expect(out.records).toHaveLength(1);
  });

  it("decisions on one ref keep the 0.6 bar", () => {
    const out = collapseDuplicates([
      sr({ id: "a", kind: "decision", text: "PR #370 merged, closing #361; recall logging records the surface" }),
      sr({ id: "b", kind: "decision", text: "Merged PR #370 which closes #361 and adds surface logging for recall" }),
    ]);
    expect(out.records).toHaveLength(2);
  });
});

describe("verb-subset dedupe", () => {
  const sr = (o: Partial<ServedRecord> & { id: string; text: string }): ServedRecord =>
    ({
      kind: "outcome",
      ref: "#370",
      session_id: `sess-${o.id}`,
      turn_idx: 1,
      when: "2026-10-02T09:25:00Z",
      ...o,
    }) as ServedRecord;

  it("{merge} and {merge, deploy} on one ref collapse", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "PR #370 merged, closing #361; migration 113 applied with surface logging at 4f00d12" }),
      sr({
        id: "b",
        text: "PR #370 merged for #361: migration 113 applied, 4f00d12 deployed to prod",
        when: "2026-10-02T09:28:00Z",
      }),
    ]);
    expect(out.records.map((r) => r.id)).toEqual(["b"]);
    expect(out.seenIn.get("b")).toBe(2);
  });

  // Containment 4/10 = 0.4 (Jaccard would be 4/17); identifiers {#361} within {#361, 113, 4f00d12}.
  it("same-ref outcomes: a subset identifier set collapses ({} vs {113, 4f00d12})", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "PR #370 merged, closing #361: logs preamble recall events with a surface field" }),
      sr({
        id: "b",
        text: "PR #370 merged for #361: migration 113 applied, 4f00d12 deployed to prod",
        when: "2026-10-02T09:28:00Z",
      }),
    ]);
    expect(out.records.map((r) => r.id)).toEqual(["b"]);
    expect(renderRecordLine(out.records[0], NOW.getTime(), out.seenIn.get("b"))).toContain("(seen in 2 sessions)");
  });

  it("same-ref outcomes: disjoint identifiers stay apart (migration 118 vs 119)", () => {
    const out = collapseDuplicates([
      sr({ id: "a", ref: "#500", text: "Migration 118 applied to prod after backup" }),
      sr({ id: "b", ref: "#500", text: "Migration 119 applied to prod after backup" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("{open} and {revert} on one ref stay apart", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "Opened PR #370 to add recall logging with the surface of each event, for #361" }),
      sr({ id: "b", text: "Reverted PR #370 which adds recall logging with the surface of each event, for #361" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("{merge, revert} and {merge, deploy} stay apart (each has a verb the other lacks)", () => {
    const out = collapseDuplicates([
      sr({ id: "a", text: "PR #370 merged for #361 then reverted: surface logging for recall events at 4f00d12" }),
      sr({ id: "b", text: "PR #370 merged for #361 then deployed: surface logging for recall events at 4f00d12" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("{merge} vs {merge, revert} stay apart (a reversal is never absorbed)", () => {
    const out = collapseDuplicates([
      sr({ id: "a", ref: "#12", text: "PR #12 merged into main after review approval" }),
      sr({ id: "b", ref: "#12", text: "PR #12 merged into main then reverted after review found a regression" }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("a decision and its reversal stay apart ({} vs {revert})", () => {
    const out = collapseDuplicates([
      sr({
        id: "a",
        kind: "decision",
        ref: undefined,
        text: "Keep the thirty day extraction recency window for every backfill run",
      }),
      sr({
        id: "b",
        kind: "decision",
        ref: undefined,
        text: "Reverted the thirty day extraction recency window for every backfill run",
      }),
    ]);
    expect(out.records).toHaveLength(2);
  });

  it("environment words differ: staging vs production stay apart", () => {
    const out = collapseDuplicates([
      sr({ id: "a", ref: "#12", text: "Deployed #12 to staging after checks" }),
      sr({ id: "b", ref: "#12", text: "Deployed #12 to production after checks" }),
    ]);
    expect(out.records).toHaveLength(2);
  });
});

describe("line_max: legacy and new clients", () => {
  const url = "https://github.com/acme/codehub/pull/1234";
  const r500 = {
    id: "r",
    kind: "decision",
    text: `${"Keep the inline vendor call in the sync worker; ".repeat(12)}`.slice(0, 500).trimEnd(),
    ref: "#1234",
    ref_url: url,
    session_id: "abcd1234-ffff-4fff-8fff-ffffffffffff",
    when: "2026-10-06T12:00:00Z",
  } as ServedRecord;

  it("a legacy request (no line_max) never yields a line over 420 or a half URL for a 500-char record", () => {
    const line = renderRecordLine(r500, NOW.getTime());
    expect(line.length).toBeLessThanOrEqual(420);
    if (line.includes("→")) expect(line).toContain(` → ${url}`);
    expect(line).toMatch(/… \(open: abcd1234\)$/);
    // A 300-char record with a URL fits whole by dropping the URL, never by slicing it.
    const mid = renderRecordLine({ ...r500, text: r500.text.slice(0, 300) }, NOW.getTime());
    expect(mid.length).toBeLessThanOrEqual(420);
    if (mid.includes("→")) expect(mid).toContain(` → ${url}`);
  });

  it("the word-boundary cut never splits a surrogate pair", () => {
    const text = `${"a".repeat(380)}😀${"b".repeat(50)}`;
    for (let n = 0; n < 40; n++) {
      const line = renderRecordLine({ ...r500, text: text.slice(n) }, NOW.getTime());
      expect(line).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(line.length).toBeLessThanOrEqual(420);
    }
  });

  it("a new request (line_max 720) keeps the whole 500-char text, ref and URL", () => {
    const line = renderRecordLine(r500, NOW.getTime(), 1, 720);
    expect(line.length).toBeLessThanOrEqual(RECORD_LINE_MAX_CEILING);
    expect(line).toContain(r500.text);
    expect(line).toContain(url);
  });

  it("clamps line_max and scales block totals from the legacy 3,000 / 3,600", () => {
    expect(resolveLineMax(undefined)).toBe(420);
    expect(resolveLineMax(100)).toBe(300);
    expect(resolveLineMax(9000)).toBe(720);
    expect(scaleTotal(3_000, 420)).toBe(3_000);
    expect(scaleTotal(3_000, 720)).toBe(5_143);
  });
});
