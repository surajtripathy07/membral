// The linear-time scans that replace regexes CodeQL flagged as polynomial (js/polynomial-redos).
// Each replacement is checked against the regex it stands in for on seeded random text built from
// the tokens that matter to that regex, then timed on the input shape that made the regex quadratic.
import { describe, expect, it } from "vitest";
import { ownerTextOf, stripHarnessContext } from "../sessions/claude-code.js";
import { qualifiedMcpName } from "../sessions/codex.js";
import {
  CLOSED_LINE,
  FORGE_FAILED,
  itemUrlInResult,
  MERGED_LINE,
  mrUrlsInResult,
  parsePushResult,
  REOPENED_LINE,
  titleField,
  viewHeadRefNested,
} from "../sessions/forge-actions/results.js";
import { parseSlashCommandMessage } from "../sessions/forge-actions.js";
import { fieldInObject, replaceSpans, trailingDigits, trimChars, trimTrailingChars } from "../text-scan.js";

/** Deterministic random text: `count` strings, each up to `maxParts` tokens drawn from `parts`. */
function samples(parts: string[], count = 3000, maxParts = 14, seed = 7): string[] {
  // mulberry32: 32-bit integer arithmetic, so every part is reachable and the sequence doesn't repeat early.
  let s = seed >>> 0;
  const rand = (n: number) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n);
  };
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let t = "";
    for (let k = rand(maxParts + 1); k > 0; k--) t += parts[rand(parts.length)];
    out.push(t);
  }
  return out;
}

/** Fails when too few samples exercised the old regex, so a comparison can't pass by comparing nothing. */
function expectCoverage(hits: number, total: number): void {
  expect(hits, `only ${hits} of ${total} samples matched the old regex`).toBeGreaterThanOrEqual(
    Math.min(100, total / 20),
  );
}

/** Milliseconds `fn` takes. */
function timed(fn: () => unknown): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

// The old regexes, verbatim, as the reference behaviour.
const OLD = {
  pasted: /<pasted_content(?:\s+id="([^"]*)")?\s*>([\s\S]*?)<\/pasted_content(?:\s+id="[^"]*")?\s*>/g,
  reminder: /(^|\n)[ \t]*<system-reminder>[\s\S]*?<\/system-reminder>[ \t]*(?=\n|$)/g,
  headRef: /"head"\s*:\s*\{[^}]*?"ref"\s*:\s*"([^"]+)"/,
  itemUrl: /https?:\/\/[^\s"'<>)\]]+\/(?:-\/)?(?:merge_requests|pull|issues)\/\d+/,
  mrUrl: /https?:\/\/[^\s"'<>)\]]+\/(?:-\/)?(?:merge_requests|pull)\/(\d+)/g,
  title: /^title:\s*(.+)$/m,
  pushRef:
    /^\s*(?:[*+=\s-]\s+)?(?:\[(?!rejected|remote rejected)[^\]]+\]|[0-9a-f]+\.\.\.?[0-9a-f]+)\s+(\S+)\s+->\s+(\S+)/m,
  mcp: /^mcp__(.+?)__(.+)$/,
  pushRejected: /^\s*!\s+\[(?:rejected|remote rejected)\]|failed to push/m,
  pushDeleted: /^\s*-\s+\[deleted\]\s+(\S+)/m,
  merged: /^\s*(?:[✓✔]\s*)?(?:Squashed and merged|Rebased and merged|Merged)\b/im,
  closed: /^\s*(?:[✓✔]\s*)?Closed\b/im,
  reopened: /^\s*(?:[✓✔]\s*)?Reopened\b/im,
  forgeFailed:
    /^\s*(?:X|!|✗)\s|GraphQL:|not mergeable|^(?:error|fatal|failed)\b|could not|unable to|^Exit code [1-9]/im,
};

describe("replaceSpans", () => {
  const pastedParts = ['<pasted_content id="a">', "<pasted_content>", "</pasted_content>", '</pasted_content id="a">'];
  const otherParts = ["x", " ", "\n", '"', "<", ">", "id="];

  it("removes pasted spans exactly as the lazy regex did", () => {
    const all = samples([...pastedParts, ...otherParts]);
    let hits = 0;
    for (const t of all) {
      const want = t.replace(OLD.pasted, " ");
      if (want !== t) hits++;
      const got = replaceSpans(
        t,
        /<pasted_content(?:\s+id="[^"]*")?\s*>/g,
        /<\/pasted_content(?:\s+id="[^"]*")?\s*>/g,
        () => " ",
      );
      expect(got, JSON.stringify(t)).toBe(want);
    }
    expectCoverage(hits, all.length);
  });

  it("stops at an opening with no closing even when a span hides inside it", () => {
    // The lazy regex retried from the next character and found the span inside the id; openings
    // that overlap are outside replaceSpans' contract, and this input is pinned so the choice is visible.
    const t = '<pasted_content id="<pasted_content>x</pasted_content>">';
    const open = /<pasted_content(?:\s+id="[^"]*")?\s*>/g;
    const close = /<\/pasted_content(?:\s+id="[^"]*")?\s*>/g;
    expect(replaceSpans(t, open, close, () => " ")).toBe(t);
    expect(t.replace(OLD.pasted, " ")).toBe('<pasted_content id=" ">');
  });

  it("removes whole-line system reminders exactly as the lazy regex did, keeping the line break", () => {
    const parts = ["<system-reminder>", "</system-reminder>", "\n", " ", "\t", "x", "\r"];
    const all = samples(parts);
    let hits = 0;
    for (const t of all) {
      const got = replaceSpans(
        t,
        /(^|\n)[ \t]*<system-reminder>/g,
        /<\/system-reminder>[ \t]*(?=\n|$)/g,
        (open) => open[1],
      );
      const want = t.replace(OLD.reminder, "$1");
      if (want !== t) hits++;
      expect(got, JSON.stringify(t)).toBe(want);
    }
    expectCoverage(hits, all.length);
  });

  it("refuses a non-global regex", () => {
    expect(() => replaceSpans("x", /x/, /y/g, () => "")).toThrow("global");
  });

  it("stays linear on many openings with no closing", () => {
    const pastes = "<pasted_content>".repeat(40_000);
    const reminders = "\n<system-reminder>".repeat(40_000);
    expect(timed(() => ownerTextOf(`hi ${pastes}`))).toBeLessThan(1000);
    expect(timed(() => stripHarnessContext(reminders))).toBeLessThan(1000);
  });
});

describe("fieldInObject", () => {
  it("finds the first field before the object's closing brace, as the lazy regex did", () => {
    const parts = ['"head"', ":", "{", "}", '"ref"', '"main"', '"', " ", "x", ",", '"head": {', '"ref": "'];
    const all = samples(parts, 4000);
    let hits = 0;
    for (const t of all) {
      const want = OLD.headRef.exec(t);
      if (want) hits++;
      // Only the field's groups carry over: the match itself starts at the field, not the opener.
      expect(viewHeadRefNested(t)?.[1], JSON.stringify(t)).toBe(want?.[1]);
    }
    expectCoverage(hits, all.length);
  });

  it("stays linear on many openings with no field", () => {
    const t = '"head": {'.repeat(40_000);
    expect(timed(() => fieldInObject(t, /"head"\s*:\s*\{/g, /"ref"\s*:\s*"([^"]+)"/g))).toBeLessThan(1000);
  });
});

describe("item URLs in tool output", () => {
  const parts = [
    "https://",
    "http://",
    "codehub.example",
    "/acme",
    "/-",
    "/merge_requests",
    "/pull",
    "/issues",
    "/",
    "12",
    "7",
    " ",
    ")",
    "x",
    "https://codehub.example/acme/-/merge_requests/",
    "http://h/o/r/pull/",
    "https://h/o/r/issues/",
  ];

  it("reads the first item URL and every MR URL as the regexes did", () => {
    const all = samples(parts, 4000);
    let hits = 0;
    for (const t of all) {
      const first = OLD.itemUrl.exec(t)?.[0];
      if (first) hits++;
      expect(itemUrlInResult(t), JSON.stringify(t)).toBe(first);
      const want = [...t.matchAll(OLD.mrUrl)].map((m) => ({ url: m[0], number: m[1], index: m.index }));
      expect(mrUrlsInResult(t), JSON.stringify(t)).toEqual(want);
    }
    expectCoverage(hits, all.length);
  });

  it("stays linear on a long run of scheme prefixes", () => {
    const t = "http://".repeat(30_000);
    expect(timed(() => mrUrlsInResult(t))).toBeLessThan(1000);
    expect(timed(() => itemUrlInResult(t))).toBeLessThan(1000);
  });
});

describe("titleField", () => {
  it("reads a view's title as `/^title:\\s*(.+)$/m` then trim did", () => {
    const all = samples(["title:", " ", "\t", "\n", "\r", "x", "y z"], 4000);
    let hits = 0;
    for (const t of all) {
      const want = OLD.title.exec(t)?.[1]?.trim();
      if (want !== undefined) hits++;
      expect(titleField(t), JSON.stringify(t)).toBe(want);
    }
    expectCoverage(hits, all.length);
  });

  it("stays linear on a long run of blanks after `title:`", () => {
    expect(timed(() => titleField(`title:${" ".repeat(60_000)}`))).toBeLessThan(1000);
  });
});

describe("parsePushResult", () => {
  it("finds the pushed ref line as the old regex did", () => {
    const parts = [
      " ",
      "\t",
      "\n",
      "*",
      "+",
      "-",
      "[new branch]",
      "[rejected]",
      "abc..def",
      "main",
      "->",
      "x",
      " main -> main",
      " x -> refs/heads/y\n",
    ];
    const all = samples(parts, 4000);
    let hits = 0;
    for (const t of all) {
      const old = OLD.pushRef.exec(t);
      if (old) hits++;
      const got = parsePushResult(t);
      expect(got.branch, JSON.stringify(t)).toBe(old?.[2]?.replace(/^refs\/heads\//, ""));
    }
    expectCoverage(hits, all.length);
  });

  it("no longer reads a ref bracket that spans two lines (git never prints one)", () => {
    expect(OLD.pushRef.exec("[new\nbranch] main -> main")?.[2]).toBe("main");
    expect(parsePushResult("[new\nbranch] main -> main").branch).toBeUndefined();
  });

  it("reads rejected and deleted lines as the old regexes did", () => {
    const parts = [
      " ",
      "\t",
      "\v",
      "\u00a0",
      "\ufeff",
      "\n",
      "\r",
      "\r\n",
      "\u2028",
      "!",
      "-",
      "[rejected]",
      "[deleted]",
      "main",
      "failed to push",
      "x",
    ];
    const all = samples(parts, 4000);
    let hits = 0;
    for (const t of all) {
      const rejected = OLD.pushRejected.test(t);
      const deleted = OLD.pushDeleted.exec(t)?.[1];
      if (rejected || deleted) hits++;
      const got = parsePushResult(t);
      expect(got.rejected, JSON.stringify(t)).toBe(rejected);
      expect(got.deleted, JSON.stringify(t)).toBe(deleted);
    }
    expectCoverage(hits, all.length);
  });

  it("stays linear on long runs of tabs, blank lines and open brackets", () => {
    expect(timed(() => parsePushResult(`\t${"\t".repeat(60_000)}x`))).toBeLessThan(1000);
    expect(timed(() => parsePushResult(`${"\n".repeat(60_000)}x`))).toBeLessThan(1000);
    expect(timed(() => parsePushResult(" \n".repeat(60_000)))).toBeLessThan(1000);
    expect(timed(() => parsePushResult("[\n".repeat(60_000)))).toBeLessThan(1000);
  });
});

describe("forge outcome lines", () => {
  const pairs = [
    [OLD.merged, MERGED_LINE],
    [OLD.closed, CLOSED_LINE],
    [OLD.reopened, REOPENED_LINE],
    [OLD.forgeFailed, FORGE_FAILED],
  ] as const;

  it("test the same text as the old line-start regexes", () => {
    const parts = [
      " ",
      "\t",
      "\f",
      "\u00a0",
      "\n",
      "\r",
      "\r\n",
      "\u2029",
      "✓",
      "Merged",
      "Closed",
      "Reopened",
      "X",
      "!",
      "error",
      "x",
    ];
    const all = samples(parts, 4000);
    for (const [old, now] of pairs) {
      let hits = 0;
      for (const t of all) {
        const want = old.test(t);
        if (want) hits++;
        expect(now.test(t), `${now} ${JSON.stringify(t)}`).toBe(want);
      }
      expectCoverage(hits, all.length);
    }
  });

  it("stay linear on a long run of blank lines", () => {
    const t = `${" \n".repeat(60_000)}y`;
    for (const [, now] of pairs) expect(timed(() => now.test(t))).toBeLessThan(1000);
  });
});

describe("qualifiedMcpName", () => {
  it("splits `mcp__<server>__<tool>` as the lazy regex did", () => {
    const all = samples(["mcp__", "__", "_", "a", "b", "\n"], 4000, 8);
    let hits = 0;
    for (const t of all) {
      const old = OLD.mcp.exec(t);
      if (old) hits++;
      expect(qualifiedMcpName(t), JSON.stringify(t)).toEqual(old ? { server: old[1], tool: old[2] } : null);
    }
    expectCoverage(hits, all.length);
  });

  it("stays linear on `mcp__a__a__a…`", () => {
    expect(timed(() => qualifiedMcpName(`mcp__${"a__".repeat(60_000)}\n`))).toBeLessThan(1000);
  });
});

describe("parseSlashCommandMessage", () => {
  it("still reads the skill and its args", () => {
    const parsed = parseSlashCommandMessage(
      "<command-name> /review </command-name><command-args>please look at !42</command-args>",
    );
    expect(parsed?.text).toBe("/review please look at !42");
  });

  it("stays linear on many unclosed tags", () => {
    const name = `<command-name>${" ".repeat(60_000)}`;
    const args = `<command-name>/x</command-name>${"<command-args>".repeat(30_000)}`;
    expect(timed(() => parseSlashCommandMessage(name))).toBeLessThan(1000);
    expect(timed(() => parseSlashCommandMessage(args))).toBeLessThan(1000);
  });
});

describe("trim helpers", () => {
  it("match the anchored regexes they replace", () => {
    const all = samples(["/", ".", ")", "]", ";", "a", "1", "22"], 3000, 8);
    expect(new Set(all).size).toBeGreaterThan(1000);
    for (const t of all) {
      expect(trimTrailingChars(t, ".,;:)]")).toBe(t.replace(/[.,;:)\]]+$/, ""));
      expect(trimTrailingChars(t, "/")).toBe(t.replace(/\/+$/, ""));
      expect(trimChars(t, "/")).toBe(t.replace(/^\/+|\/+$/g, ""));
      expect(trailingDigits(t)).toBe(/(\d+)$/.exec(t)?.[1]);
    }
  });

  it("stay linear on a long run that does not end the string", () => {
    const slashes = `${"/".repeat(100_000)}x`;
    expect(timed(() => trimChars(slashes, "/"))).toBeLessThan(1000);
    expect(timed(() => trailingDigits(`${"1".repeat(100_000)}x`))).toBeLessThan(1000);
  });
});
