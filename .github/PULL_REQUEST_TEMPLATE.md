## Summary

<!-- 1-3 sentences. What does this PR do, and why? -->

## Related issues

<!-- e.g. Fixes #123, Refs #456 -->

## Type of change

- [ ] Bug fix (non-breaking change)
- [ ] New feature (non-breaking change)
- [ ] Breaking change (requires migration notes)
- [ ] Documentation only
- [ ] Refactor / tooling

## Affected components

- [ ] `@membral/core`
- [ ] `membral` (CLI)
- [ ] `@membral/extension`
- [ ] `@membral/cloud` (includes `/api/mcp`)
- [ ] Docs / repo tooling

## Visible surfaces

<!-- Does this change what Membral does, its defaults, its commands or its MCP tools? Then the copy that tells
people about it changes in this PR too. Tick each surface you updated, or give the reason no change is needed
(a CI check reads this section). `.claude/skills/usage-review` checks the copy against real usage. -->

- [ ] README.md
- [ ] membral.me (`apps/cloud/src/app/_landing/content.ts`, `page.tsx`)
- [ ] Glama and MCP clients (`server.json`, `packages/core/src/mcp-tool-manifest.ts` tool descriptions)
- [ ] CLI help (`packages/cli/src/help.ts`)

No change needed because:

## Screenshots

<!-- Required for any UI change. Drag-and-drop images here. -->

## Testing

- [ ] `npm run ci:local` prints RESULT PASS (build, test, lint, typecheck)
- [ ] Added or updated tests for the change
- [ ] Manually exercised the feature/fix locally

Describe any manual testing steps:

## Checklist

- [ ] PR is focused on a single feature or fix
- [ ] Commit subjects are ≤ 72 characters
- [ ] No secrets, API keys, or `.env` contents committed
- [ ] Public APIs (`@membral/core` types) unchanged, or migration notes included
- [ ] Documentation updated where relevant
