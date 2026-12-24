// Session-start self recall: when Claude Code compacts or resumes a session, its SessionStart hook asks for what that
// session already recorded, and this renders it as one line per record plus a footer that opens their sources.
// self-recall.ts reads and ranks the records; this file collapses, caps and renders them. prompt-recall.ts reuses its
// line, footer, dedupe and budget helpers.

import type { Db } from "@/lib/db/types";
import { ageText } from "@/lib/domain/age";
import { log } from "@/lib/log";
import { oneLine, sameThing } from "./dedupe";
import { safeSlice } from "./over-cap";
import { loadSessionSelfRecords, type SelfRecallTarget } from "./self-recall";
import { asOfDay } from "./serve-filter";
import type { ServedRecord } from "./verify";

/** Past it the answer is empty: the session start must not wait on this read. */
export const SELF_RECALL_BUDGET_MS = 1_500;
export const SELF_RECALL_MAX_RECORDS = 6;
/** Block cap at the 420-char line cut: 6 lines plus header and footer. Scaled by line_max / 420 (scaleTotal). */
export const SELF_RECALL_TOTAL_MAX_CHARS = 3_600;
export const SESSION_SELF_HEADER = "This session so far (from Membral; true when recorded, check live state yourself):";
/**
 * Line cut for a client that sent no `line_max` (an old CLI cuts every line at 420 chars, mid-URL): over it the age
 * goes first, then the URL, then the ref, and a text that alone still passes it is cut at a word boundary.
 */
export const RECORD_LINE_MAX_CHARS = 420;
/**
 * A new client's line, worst case: head (~65, with "as of" and age) + the record's full text (≤ 500,
 * MEMORY_TEXT_MAX_HARD) + ` (ref)` (~30) + ` (seen in N sessions)` (~25) + ` → url` (~100) = ~720.
 */
export const RECORD_LINE_MAX_CEILING = 720;
export const RECORD_LINE_MAX_FLOOR = 300;
export const RECORD_FOOTER_PREFIX = "Open a record's source: get_code_session ";
/** The footer stays under the CLI's 300-char line cut (preamble-hook.ts MAX_LINE_CHARS); entries past it become "…". */
export const RECORD_FOOTER_MAX_CHARS = 290;
const RECORD_FOOTER_MAX_ENTRIES = 5;

/** The request's `line_max`, clamped to the supported range; absent means an old client (420). */
export function resolveLineMax(lineMax: number | undefined | null): number {
  if (lineMax === undefined || lineMax === null || !Number.isFinite(lineMax)) return RECORD_LINE_MAX_CHARS;
  return Math.min(RECORD_LINE_MAX_CEILING, Math.max(RECORD_LINE_MAX_FLOOR, Math.round(lineMax)));
}

/** A block total scaled to the client's line cut: `base` at 420, proportionally more past it. */
export function scaleTotal(base: number, lineMax: number): number {
  return Math.round((base * lineMax) / RECORD_LINE_MAX_CHARS);
}

/**
 * `[decision · 2d ago · session abcd1234] <quote, else full text> (#ref) → https://…`. The record's quote (else text) is never cut (a cut
 * drops exactly the consequence a ruling states). Past RECORD_LINE_MAX_CHARS the URL is dropped first, then
 * the ref. Only text longer than the schema allows is cut, as a last resort. Pure.
 */
export function renderRecordLine(r: ServedRecord, now: number, seenIn = 1, lineMax = RECORD_LINE_MAX_CHARS): string {
  const day = asOfDay(r.when);
  const head = `[${r.kind} · ${day ? `as of ${day} · ` : ""}${ageText(r.when, now)} · session ${r.session_id.slice(0, 8)}] `;
  // M2 (goal 2026-10-25 box 3.4): the verbatim quote is the receipt. It leads, framed as a citation, and the
  // extracted `text` follows in whatever room is left (a short user ruling alone would lose the decision).
  // A record with no quote (e.g. an imported one) renders its text as before.
  const quote = r.quote?.trim() ? oneLine(r.quote) : "";
  const fullText = oneLine(r.text);
  const ref = r.ref ? oneLine(r.ref) : "";
  const seen = seenIn > 1 ? ` (seen in ${seenIn} sessions)` : "";
  const url = r.ref_url ? ` → ${r.ref_url}` : "";
  // The URL outranks the relative age: when the full head pushes the line past the cap, the age goes first.
  const shortHead = `[${r.kind} · ${day ? `as of ${day} · ` : ""}session ${r.session_id.slice(0, 8)}] `;
  const candidates = (body: string): string[] => {
    const tail = ref && !body.includes(ref) ? ` (${ref})` : "";
    return [
      `${head}${body}${tail}${seen}${url}`,
      `${shortHead}${body}${tail}${seen}${url}`,
      `${head}${body}${tail}${seen}`,
      `${head}${body}${seen}`,
      `${head}${body}`,
    ];
  };
  const fit = (body: string): string | null => candidates(body).find((l) => l.length <= lineMax) ?? null;
  const cite = quote ? `said: "${quote}"` : "";
  const sep = " — ";
  const addText = fullText && fullText !== quote && !quote.includes(fullText);
  const text = cite || fullText;
  const full = cite && addText ? `${cite}${sep}${fullText}` : text;
  const whole = fit(full);
  if (whole) return whole;
  if (cite && addText) {
    // The quote fits without the text: append as much of the text as the room allows (word-cut, with an ellipsis).
    const base = fit(cite);
    if (base) {
      const room = lineMax - base.length - sep.length - 1;
      if (room >= 20) {
        const cut = safeSlice(fullText, room);
        const atWord = /\s/.test(fullText.charAt(cut.length)) ? cut : cut.replace(/\s*\S*$/, "");
        const part = (atWord || cut).trimEnd();
        const withText = fit(`${cite}${sep}${part}…`);
        if (withText) return withText;
      }
      return base;
    }
  }
  // The body alone passes the client's cut (a legacy client, quote over ~330): cut it at a word boundary and end
  // with a short open hint, so the line is whole rather than sliced mid-word or mid-URL by the client.
  const suffix = `… (open: ${r.session_id.slice(0, 8)})`;
  const room = lineMax - shortHead.length - suffix.length;
  const cut = safeSlice(text, Math.max(0, room));
  const atWord = /\s/.test(text.charAt(cut.length)) ? cut : cut.replace(/\s*\S*$/, "");
  return `${shortHead}${(atWord || cut).trimEnd()}${suffix}`;
}

/**
 * Collapses records that say the same thing, at serve time (recurs_of/supersedes links are mostly unset): each record
 * joins the first earlier group whose leader (its best-ranked member) passes sameThing with it. Each group takes its
 * best-ranked member's place and shows its newest member; `seenIn` maps that shown id to the group's distinct-session
 * count. Deterministic, pure.
 */
export function collapseDuplicates(records: readonly ServedRecord[]): {
  records: ServedRecord[];
  seenIn: Map<string, number>;
} {
  const groups: { members: ServedRecord[] }[] = [];
  for (const r of records) {
    // Complete linkage: a record joins only if it is the same thing as every member.
    const g = groups.find((x) => x.members.every((m) => sameThing(m, r)));
    if (g) g.members.push(r);
    else groups.push({ members: [r] });
  }
  const seenIn = new Map<string, number>();
  const out = groups.map((g) => {
    const newest = g.members.reduce((a, b) => (Date.parse(b.when) > Date.parse(a.when) ? b : a));
    // Members may already be collapsed records (rankAndServe): their own seen_in counts, not just themselves.
    const told = g.members.reduce((n, m) => n + (m.seen_in ?? 1), 0);
    const sessions = new Set([...g.members.map((m) => m.session_id)]).size;
    const total = Math.max(told, sessions);
    if (total > 1 || g.members.length > 1) seenIn.set(newest.id, total);
    else seenIn.set(newest.id, 1);
    return newest;
  });
  return { records: out, seenIn };
}

/**
 * `Open a record's source: get_code_session id=<full id> turn=<n>, id=<full id> turn=<n>`: each shown record's
 * (session, turn) once, in order. Entries that would push the line past RECORD_FOOTER_MAX_CHARS are dropped
 * from the end and replaced by "…". Pure.
 */
export function renderRecordFooter(records: readonly Pick<ServedRecord, "session_id" | "turn_idx">[]): string | null {
  const entries = [
    ...new Set(
      records
        .filter((r) => r.session_id)
        .map((r) => (Number.isInteger(r.turn_idx) ? `id=${r.session_id} turn=${r.turn_idx}` : `id=${r.session_id}`)),
    ),
  ].slice(0, RECORD_FOOTER_MAX_ENTRIES);
  if (entries.length === 0) return null;
  for (let n = entries.length; n > 0; n--) {
    const more = n < entries.length ? ", …" : "";
    const line = `${RECORD_FOOTER_PREFIX}${entries.slice(0, n).join(", ")}${more}`;
    if (line.length <= RECORD_FOOTER_MAX_CHARS) return line;
  }
  return null;
}

/**
 * Header, one line per record, footer. The last record is dropped while the block passes maxTotalChars. Pure.
 */
export function renderRecordBlock(
  records: readonly ServedRecord[],
  now: number,
  shape: { header: string; maxTotalChars: number; seenIn?: ReadonlyMap<string, number>; lineMax?: number },
): { lines: string[]; shown: ServedRecord[] } {
  let shown = [...records];
  for (;;) {
    const footer = renderRecordFooter(shown);
    const lines = [
      shape.header,
      ...shown.map((r) => renderRecordLine(r, now, shape.seenIn?.get(r.id) ?? 1, shape.lineMax)),
      ...(footer ? [footer] : []),
    ];
    if (shown.length <= 1 || lines.join("\n").length <= shape.maxTotalChars) return { lines, shown };
    shown = shown.slice(0, -1);
  }
}

export class BudgetExceeded extends Error {}

export function withBudget<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BudgetExceeded()), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The continued session's own records, deduplicated and capped at maxRecords, under one budget. Throws
 * BudgetExceeded past it; the callers turn that into an empty answer.
 */
export async function selfRecords(
  db: Db,
  userId: string,
  codeScopeId: string | null,
  target: SelfRecallTarget,
  budgetMs: number,
  maxRecords: number,
): Promise<{ found: boolean; records: ServedRecord[]; seenIn: Map<string, number> }> {
  const load = await withBudget(loadSessionSelfRecords(db, userId, codeScopeId, target), budgetMs);
  // One session restates a ruling across turns and sub-agents: same-thing records take one slot.
  const collapsed = collapseDuplicates(load.records);
  return { found: load.found, records: collapsed.records.slice(0, maxRecords), seenIn: collapsed.seenIn };
}

/**
 * The SessionStart (`compact`/`resume`) variant: the session's own records only, under the SESSION_SELF_HEADER, no
 * topic search (the preamble serves the repo's recent work beside it). Never throws: past the budget or on an error
 * it returns no lines.
 */
export async function buildSessionStartSelfRecall(
  db: Db,
  userId: string,
  codeScopeId: string | null,
  target: SelfRecallTarget,
  opts: { now?: Date; budgetMs?: number; lineMax?: number } = {},
): Promise<{
  lines: string[];
  record_ids: string[];
  skipped?: "no_session_records" | "not_uploaded" | "timeout" | "error";
}> {
  try {
    const self = await selfRecords(
      db,
      userId,
      codeScopeId,
      target,
      opts.budgetMs ?? SELF_RECALL_BUDGET_MS,
      SELF_RECALL_MAX_RECORDS,
    );
    if (self.records.length === 0) {
      return { lines: [], record_ids: [], skipped: self.found ? "no_session_records" : "not_uploaded" };
    }
    const lineMax = resolveLineMax(opts.lineMax);
    const { lines, shown } = renderRecordBlock(self.records, (opts.now ?? new Date()).getTime(), {
      header: SESSION_SELF_HEADER,
      maxTotalChars: scaleTotal(SELF_RECALL_TOTAL_MAX_CHARS, lineMax),
      seenIn: self.seenIn,
      lineMax,
    });
    return { lines, record_ids: shown.map((r) => r.id) };
  } catch (err) {
    log.warn("session-start self recall failed, served none", {
      user_id: userId,
      error: err instanceof BudgetExceeded ? "over budget" : err instanceof Error ? err.message : String(err),
    });
    return { lines: [], record_ids: [], skipped: err instanceof BudgetExceeded ? "timeout" : "error" };
  }
}
