---
name: usage-review
description: Pull Membral's usage aggregates (counts only) from the local stack and/or the hosted store, read what they say Membral is used for, and check the README, membral.me copy and the Glama listing against them. Use when asked for a usage review, "what is Membral used as", or after a Membral improvement check.
---

# Usage review

Goal: the public surfaces (README, membral.me, Glama) lead with what people actually get from Membral, and state
today's defaults correctly. The numbers decide the order; the code decides what is true.

## 1. Pull the aggregates (read-only, counts only)

The query is `scripts/usage/aggregates.sql`. It selects only the columns its counts need (no record text, quotes,
titles, summaries or tool arguments) and returns one JSON row.
Run it against whichever stores you can reach. Never write, restart or change config to get them.

- **Local stack (`membral local up`, Docker):**
  `docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60000' membral-db-1 psql -U postgres -d postgres -At < scripts/usage/aggregates.sql`
  The container is `<compose project>-db-1`: `membral-db-1` for the default stack, `<name>-db-1` for one started
  with `--project <name>`.
- **No-Docker stack (`membral up`):** not supported here. Its store is PGlite opened inside the server process
  (`apps/cloud/src/lib/local/store/boot.ts`), with no database socket, and the data directory has a single-owner
  lock. Do not open `~/.membral/local/pgdata` beside the running server; review the Docker or hosted store instead,
  and say the no-Docker store was not read.
- **Hosted store:** run the same SQL read-only through the Supabase connector (`execute_sql`) on the maintainer's
  hosted project. Ask which project if more than one is listed; never put its ref or keys in the repo.

If a table or column is missing, drop that key and say so. Report both stores side by side when you have both: the
one the maintainer's hooks point at (`membral status`, the `membral` MCP URL) is the one in daily use.

## 2. Read what it says

Answer in a few lines, from the numbers:

- **Which surface lands:** per `recall_by_surface_30d`, compare quoted and edit counts to served for `preamble`
  (session-start note), `prompt_hook` (per-prompt lookup, off by default since 0.3.2) and `mcp` (agent-called search).
- **Which records matter:** `records_in_quoted_events_by_kind_30d` against `memories_live_by_kind`. A kind that is
  stored a lot and almost never in quoted context is noise in the preamble.
- **Chats:** `conversations`, `conversations_last` and the `search_conversations` / `get_conversation` /
  `list_recent_conversations` calls. Chats stopped arriving if `conversations_last` is weeks old.
- **Who:** `sessions_by_source_30d`, `mcp_by_client_30d`, top-level vs sub-agent. Many top-level sessions with one
  user turn usually means automated `claude -p` runs, not a person; say it is an inference.
- **Feedback:** `feedback_by_sentiment`. "missing" means it should have recalled something and did not.

## 3. Check the surfaces against it

- `README.md`: the opening and "What it does" lead with the surface that lands; the per-prompt lookup is described as
  off by default (`membral setup --prompt-recall`); the quick start is `npx membral up` with Docker optional.
- membral.me: copy in `apps/cloud/src/app/_landing/content.ts`, order in `apps/cloud/src/app/page.tsx`, and the hero
  command, which `page.tsx` takes from a function in `apps/cloud/src/lib/install-command.ts`. Same three checks; each changed sentence
  updates its SOURCES line in content.ts. The page states no money, speed-up or percentage figure.
- Glama (`https://glama.ai/mcp/servers/surajtripathy07/membral`): its tool list matches
  `packages/core/src/mcp-tool-manifest.ts`, and `server.json` carries the current package version. A stale listing is
  re-checked from the listing's own settings by its maintainer.

## 4. Report and propose

- Lead with what Membral is used as, in one or two sentences, then the numbers that back it.
- List each surface that is out of step, with the fix. Draft the edits as one PR; never merge or deploy without the
  maintainer's yes. A membral.me change deploys to production when it merges.
- Counts only: no record text, quotes, titles, session ids or prod identifiers in the PR, commits or comments.
