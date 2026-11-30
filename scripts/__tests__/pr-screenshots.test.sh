#!/usr/bin/env bash
# scripts/__tests__/pr-screenshots.test.sh — route detection and the PR comment of scripts/pr-screenshots.mjs.
# Route detection runs against this checkout's apps/cloud/src; the report runs on fake image files.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
fail() { echo "FAIL: $*" >&2; exit 1; }

routes() {
  node --input-type=module -e '
    import { routesFor } from "./scripts/pr-screenshots.mjs";
    process.stdout.write(JSON.stringify(routesFor(process.argv.slice(1))));
  ' "$@"
}

# The landing's content module renders on the landing page.
out="$(routes apps/cloud/src/app/_landing/content.ts)"
echo "$out" | jq -e '.routes | index("/")' >/dev/null || fail "content.ts should map to / (got $out)"
# A page file maps to its own route, with route groups dropped.
out="$(routes 'apps/cloud/src/app/(dashboard)/pulse/page.tsx')"
[ "$(echo "$out" | jq -c .routes)" = '["/pulse"]' ] || fail "pulse page (got $out)"
# API routes, tests and files outside apps/cloud/src are not pages.
out="$(routes apps/cloud/src/app/api/mcp/route.ts apps/cloud/src/app/_landing/sections.test.tsx package.json)"
[ "$(echo "$out" | jq -c .routes)" = '[]' ] || fail "non-pages should give no routes (got $out)"
# The global stylesheet gets the landing and the sign-in page.
out="$(routes apps/cloud/src/app/globals.css)"
[ "$(echo "$out" | jq -c .routes)" = '["/","/login"]' ] || fail "globals.css (got $out)"
# A route group's layout counts for every page under it, not for "/".
out="$(routes 'apps/cloud/src/app/(dashboard)/layout.tsx')"
echo "$out" | jq -e '(.routes | index("/pulse")) and ((.routes | index("/")) | not)' >/dev/null \
  || fail "(dashboard)/layout should map to its pages (got $out)"
# The middleware renders no page of its own; it is listed to check by hand.
out="$(routes apps/cloud/src/middleware.ts)"
echo "$out" | jq -e '.routes == [] and (.skipped | index("middleware (redirects may differ)"))' >/dev/null \
  || fail "middleware should be noted (got $out)"

# Report: only pages whose images differ are shown; the rest get one line each.
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/b" "$T/a"
printf x > "$T/b/home-desktop.jpg"; printf y > "$T/a/home-desktop.jpg"
printf z > "$T/b/home-phone.jpg"; printf z > "$T/a/home-phone.jpg"
printf q > "$T/b/compare-desktop.jpg"; printf q > "$T/a/compare-desktop.jpg"
printf n > "$T/a/new-desktop.jpg"
echo '{"captured":[],"redirected":[],"missing":["/new"]}' > "$T/b/result.json"
echo '{"captured":[],"redirected":[{"route":"/pulse","to":"/login"}],"failed":[{"route":"/proof","view":"desktop","error":"x"}]}' > "$T/a/result.json"
echo '{"routes":["/","/compare","/pulse","/new","/proof"],"skipped":["share image"]}' > "$T/r.json"
md="$(node scripts/pr-screenshots.mjs report "$T/b" "$T/a" "$T/pub" https://example.test/p "$T/r.json")"
echo "$md" | head -1 | grep -qx '<!-- pr-screenshots -->' || fail "comment must start with the marker"
echo "$md" | grep -q '^### `/`$' || fail "changed page / should get a section"
echo "$md" | grep -q 'Look the same: `/compare`.' || fail "unchanged page should get the same-line"
echo "$md" | grep -q 'Need sign-in, not captured: `/pulse`.' || fail "redirected page should be listed"
echo "$md" | grep -q 'Failed to capture (see the workflow log): `/proof`.' || fail "failed page should be listed"
echo "$md" | grep -q 'Check by hand: share image.' || fail "noted change should be listed"
echo "$md" | grep -A4 '^### `/new`$' | grep -q '| new page |' || fail "a page missing before is a new page"
[ -f "$T/pub/after/home-desktop.jpg" ] && [ -f "$T/pub/before/home-phone.jpg" ] || fail "changed images not copied"
[ ! -e "$T/pub/after/compare-desktop.jpg" ] || fail "unchanged images must not be published"
# No routes: the comment says so, so an earlier comment on the PR doesn't go stale.
echo '{"routes":[],"skipped":[]}' > "$T/r0.json"
node scripts/pr-screenshots.mjs report "$T/none" "$T/none" "$T/pub0" https://example.test/p "$T/r0.json" \
  | grep -q 'This PR changes no page that can be captured.' || fail "empty report should say no pages"
echo "ok: pr-screenshots routes and report"
