// Linear-time scans for transcript and tool-output text.
//
// Session text is arbitrary and can be large, so a regex that backtracks over a long run
// (`open[\s\S]*?close` with many openings and no closing, or an anchored `x+$` on a long
// run of x) costs time quadratic in the text. Each helper here gives the same result as the
// regex it stands in for while looking at every character a bounded number of times.

function requireGlobal(re: RegExp, name: string): void {
  if (!re.global) throw new Error(`${name} must be a global regex`);
}

/**
 * Every `open … close` span replaced, left to right, as `text.replace(/open[\s\S]*?close/g, …)`
 * would. An opening with no closing after it ends the scan: no later opening can have one either.
 * Both regexes must be global and must not match the empty string. Openings must not overlap one
 * another: a regex retries from the next character after a failed opening, this scan does not.
 */
export function replaceSpans(
  text: string,
  open: RegExp,
  close: RegExp,
  replacement: (opening: RegExpExecArray) => string,
): string {
  requireGlobal(open, "open");
  requireGlobal(close, "close");
  let out = "";
  let cursor = 0;
  for (;;) {
    open.lastIndex = cursor;
    const o = open.exec(text);
    if (!o) break;
    close.lastIndex = o.index + o[0].length;
    const c = close.exec(text);
    if (!c) break;
    const end = c.index + c[0].length;
    if (end === o.index) throw new Error("replaceSpans: a span matched the empty string");
    out += text.slice(cursor, o.index) + replacement(o);
    cursor = end;
  }
  return out + text.slice(cursor);
}

/**
 * The first `field` match that starts inside the object an `objectOpen` match opens, before
 * the next `}`. Its groups are those `/<objectOpen>[^}]*?<field>/.exec(text)` captures; the match
 * itself is the field's, so its index and text are the field's, not the opener's. Both regexes must
 * be global, and openings must not overlap one another.
 */
export function fieldInObject(text: string, objectOpen: RegExp, field: RegExp): RegExpExecArray | null {
  requireGlobal(objectOpen, "objectOpen");
  requireGlobal(field, "field");
  // Openers come in increasing order, so the next `}` and the next field match found for one
  // opener stay valid for every later opener that starts before them.
  let brace = -1;
  let found: RegExpExecArray | null | undefined;
  objectOpen.lastIndex = 0;
  for (let o = objectOpen.exec(text); o; o = objectOpen.exec(text)) {
    const start = o.index + o[0].length;
    if (o[0] === "") objectOpen.lastIndex++;
    if (brace < start) {
      brace = text.indexOf("}", start);
      if (brace === -1) brace = text.length;
    }
    if (found === undefined || (found !== null && found.index < start)) {
      field.lastIndex = start;
      found = field.exec(text);
    }
    if (found === null) return null;
    if (found.index < brace) return found;
  }
  return null;
}

/** `s` without any trailing run of `chars`, as `s.replace(/[chars]+$/, "")`. */
export function trimTrailingChars(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s[end - 1])) end--;
  return s.slice(0, end);
}

/** `s` without any leading or trailing run of `chars`, as `s.replace(/^[chars]+|[chars]+$/g, "")`. */
export function trimChars(s: string, chars: string): string {
  let start = 0;
  while (start < s.length && chars.includes(s[start])) start++;
  return trimTrailingChars(s.slice(start), chars);
}

/** The run of ASCII digits `s` ends with, or undefined: `/(\d+)$/.exec(s)?.[1]`. */
export function trailingDigits(s: string): string | undefined {
  let start = s.length;
  while (start > 0 && s.charCodeAt(start - 1) >= 48 && s.charCodeAt(start - 1) <= 57) start--;
  return start === s.length ? undefined : s.slice(start);
}
