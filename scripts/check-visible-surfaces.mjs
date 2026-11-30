#!/usr/bin/env node
// scripts/check-visible-surfaces.mjs — a PR that changes what Membral does or shows must also update the copy that
// describes it (README, membral.me, the Glama listing and MCP tool text, CLI help), or say why no change is
// needed. The PR template's "Visible surfaces" section is where the author says which; this check reads the PR
// body (env PR_BODY) and fails when that section is missing, has no ticked box, and gives no reason.
//
// Usage: PR_BODY="$(cat body.md)" node scripts/check-visible-surfaces.mjs
// Exits 0 and prints "check-visible-surfaces: OK" when the section is filled in.

const HEADING = /^##\s+Visible surfaces\s*$/im;
const REASON = /^\s*No change needed because:[ \t]*(.*)$/im;

// Drop HTML comments the way GitHub hides them: repeat until none is left (removing one can join the pieces of
// another), then drop everything after a "<!--" that never closes.
export function stripComments(body) {
  let text = body ?? "";
  for (let prev = null; prev !== text; ) {
    prev = text;
    text = text.replace(/<!--[\s\S]*?-->/g, "");
  }
  const open = text.indexOf("<!--");
  return open === -1 ? text : text.slice(0, open);
}

export function checkVisibleSurfaces(body) {
  const text = stripComments(body);
  const start = text.search(HEADING);
  if (start === -1) return { ok: false, why: 'the PR body has no "## Visible surfaces" section' };
  const rest = text.slice(start).split("\n").slice(1).join("\n");
  const next = rest.search(/^##\s/m);
  const section = next === -1 ? rest : rest.slice(0, next);
  if (/^\s*[-*]\s+\[[xX]\]/m.test(section)) return { ok: true };
  const reason = section.match(REASON);
  if (reason && reason[1].trim().length > 0) return { ok: true };
  return {
    ok: false,
    why: 'tick each surface you updated, or fill in "No change needed because:" with the reason',
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = checkVisibleSurfaces(process.env.PR_BODY);
  if (result.ok) {
    console.log("check-visible-surfaces: OK");
  } else {
    console.error(`check-visible-surfaces: FAIL — ${result.why}.`);
    process.exit(1);
  }
}
