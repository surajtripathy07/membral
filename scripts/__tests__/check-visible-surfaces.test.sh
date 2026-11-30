#!/usr/bin/env bash
# Test for scripts/check-visible-surfaces.mjs: a ticked surface or a written reason passes; a missing section, an
# untouched template, a tick left only inside an HTML comment (closed, unclosed or nested) and a missing section fail.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
script="$repo_root/scripts/check-visible-surfaces.mjs"

pass() { PR_BODY="$1" node "$script" >/dev/null || { echo "expected pass: $2"; exit 1; }; }
fail() { if PR_BODY="$1" node "$script" 2>/dev/null; then echo "expected fail: $2"; exit 1; fi; }

ticked=$'## Summary\nx\n\n## Visible surfaces\n\n- [x] README.md\n- [ ] membral.me\n\nNo change needed because:\n\n## Testing\n'
reason=$'## Visible surfaces\n\n- [ ] README.md\n\nNo change needed because: internal refactor, same behaviour\n'
empty=$'## Visible surfaces\n\n<!-- No change needed because: example -->\n- [ ] README.md\n\nNo change needed because:\n\n## Testing\n- [x] ran tests\n'
commented=$'## Visible surfaces\n\n<!-- for example:\n- [x] README.md\n-->\n- [ ] README.md\n\nNo change needed because:\n'
unclosed=$'## Visible surfaces\n\n- [ ] README.md\n\nNo change needed because:\n<!-- draft\n- [x] README.md\n'
nested=$'## Visible surfaces\n\n<!<!-- x -->-- hidden\n- [x] README.md\n-->\n- [ ] README.md\n'
missing=$'## Summary\nx\n\n## Testing\n- [x] ran tests\n'

pass "$ticked" "a ticked surface"
pass "$reason" "a written reason"
fail "$empty" "the untouched template (a tick in a later section does not count)"
fail "$commented" "a tick that is only inside an HTML comment"
fail "$unclosed" "a tick after a comment that never closes"
fail "$nested" "a tick inside a comment that only forms once an inner one is removed"
fail "$missing" "no section"
fail "" "an empty body"

echo "check-visible-surfaces.test.sh: OK"
