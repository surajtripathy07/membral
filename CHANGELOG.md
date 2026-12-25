# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.7] - 2026-12-25

### Added

- `membral note` prints a handoff note for the repo you are in: what the last sessions were asked, which files they changed, their commits and pull requests, and how each one ended. It is built from the logs Claude Code, Codex, Copilot CLI and opencode already keep on your machine, with no account, server or model call. `membral note --on` gives the note to every new Claude Code and Codex session, and `membral note --off` stops that.
- `membral note --ask` leaves the choice to you: nothing is added by itself, and typing `/membral-note` in Claude Code or `$membral-note` in Codex lists the repo's earlier sessions so you can pick one to carry on from. `membral note --list` and `membral note <session id>` do the same in a terminal.
- A new session now starts with up to three shell mistakes that keep coming back in your Claude Code sessions, such as an unquoted `--include=*.ts` in zsh. Each line shows the program and flag, how often it failed, the error, and the quoted form if one worked later. A mistake shows only after it happened in more than one session. To do this, Membral now keeps the program, the flag, the error message and that quoted form, without paths, search text or other arguments. The lines show in all your projects. Sessions already stored are filled in the next time the updated CLI checks them.

### Changed

- When a new Claude Code or Codex session starts and the server has no handoff to give, or can't be reached, the session-start hook now adds the note from `membral note`. Before, it added nothing when the server couldn't be reached.
- Sessions a program ran (`claude -p`) are now marked as scripted. They stay stored and you can still search them from their own project, but they no longer appear in searches across projects or in lists of the newest records, and their raw text is no longer indexed. Sessions already stored are marked the next time the updated CLI checks them. Their indexed text stays.

### Fixed

- The usage numbers no longer count a record as used when the matching words came before the record was served. Recall events checked under the old rule show as unchecked until their session is imported again.

## [0.4.6] - 2026-12-23

### Added

- `memory_search` can list what is new. Leave out `query` and pass a `kind`, `project`, `path`, `since` or `days` to get the newest records first, for example the blockers and handoff notes of the last two days.

### Changed

- `memory_search` no longer comes back empty when a query matches nothing but has both a `kind` and a time filter. It returns the newest records those filters allow, marked `mode: "recent"`, and `reason` says the words did not match.

## [0.4.5] - 2026-12-03

### Added

- `membral profile` ends with one line pointing to `npx membral up`, which sets up Membral's memory on this machine, so a person who just saw their profile has the next step in front of them.
- Links from the profile page to membral.me (your type, the other fifteen types, and the footer) carry `utm_source=membral-profile`. membral.me counts a visit through one under a page address starting with `/from-profile`, so profile visits show as their own rows in its page-view stats. Links in share posts stay untagged. The privacy page says so.

### Fixed

- The note under the profile page's model rows no longer says Other is only models outside Claude. Sessions that recorded no model also land in Other, so the note now says so.

## [0.4.4] - 2026-12-02

### Added

- `membral profile` shows what your tokens would have cost at Anthropic's API list prices, as an estimate: on the page under your token count and in the token section, in the share text ("3.2B tokens (about $9.4K at API prices) so far"), and on `card.png` and `story.png`, where it takes the peak hour's place (the hour chart still names your busiest hour). The share text and images leave it off when more than half your tokens ran on models with no Anthropic list price. Each Claude Code request is priced at its own model, with cache reads and writes, fast mode and US-only inference included; opencode sessions are priced from their totals. The prices are built in and dated (Anthropic's pricing page as of 2026-12-02), so nothing is fetched. The page says it is an estimate and not a bill, and how much of your tokens it leaves out when some ran on models with no Anthropic list price. `profile.json` gets `totals.apiCostUsd`, `totals.unpricedTokens` and `apiPricesAsOf`.

### Changed

- `membral profile` says on stderr how many of the sessions it read the page counts, and how many it leaves out: those from the last 7 days, which a public page leaves out on purpose (`--include-recent` puts them back), those outside `--days` or `--year`, and any with no readable start time. The page says under its top numbers and in its footer that the last 7 days are left out (for a `--year` page whose year ended within that week, the last days of that year). Before, the console's session count could be larger than the page's with nothing saying why.
- Share posts, `card.png` and `story.png` give the command as `npx membral@latest profile`, so the next person runs the current release rather than an older copy npx cached earlier.
- The profile page's top numbers sit in an even grid: six across on a wide screen, three on a narrower one, two on a phone and one on a very narrow one, with the dollar estimate on its own line under them.
- Seven AI types have new names, so each of the sixteen reads as its own character: OBLS is the Quarterback (was the Ringleader), OTLS the Host (was the Ringmaster), OTLR the Dispatcher (was the Producer), OTDR the Editor (was the Director), HTDS the Scholar (was the Debater), HBLR the Mechanic (was the Tinkerer) and HBDR the Artisan (was the Craftsman). Their codes, and so their membral.me links, stay the same.
- The model letter counts top-tier models from Anthropic, OpenAI, Google and xAI, not just Fable and Opus: GPT-5 or later, OpenAI's o-series Pro, Gemini Pro or Ultra from 2.5 on, and Grok 4 or later count too, through any provider. Their smaller versions (mini, nano, flash, lite and Grok fast), older versions such as GPT-4 and o3, and models from other labs count as others. The list is one file in `@membral/core` (`top-models.ts`). Before, a person working mostly on GPT-5 or Gemini Pro read as Lean. The profile page says, under the model rows, what share of sessions ran on a top-tier model when some ran outside Claude.
- The rhythm letter needs sessions on at least 10 days. With fewer, it is R by default and the profile page says why, since on so few days one busy week can look like a habit of bursts. `profile.json` marks such a reading with `held`; its `value` is still the measured share, which can sit on the S side. The R types' headlines no longer claim a pace, and the page's description leaves out the tagline for such a reading.
- When a reading sits close to its split point (within 5 points on a share, or within 1 prompt of crossing on the median), the profile page says so under that axis, since the letter could flip as sessions are added. `profile.json` marks such a reading with `close`.
- Each AI type page on membral.me looks like the share card: the type on its own colour with its emblem, its four letters, and the command on a paper band. The page's link preview is that card too.
- Each AI type now says only what its four counts show. The copy no longer claims daily use, shipping, quality or cost, calls the rest "models outside the top tier" rather than light, fast or cheap, makes no claim that they miss more, and describes the crew letter as sessions that send out sub-agents. Each type is balanced by two others, its opposite on all four letters and its opposite on sub-agents and model, and every pairing now goes both ways. The /types page no longer says the split points will move to real usage, since nothing is collected.
- The type pages give the command as `npx membral@latest profile`.

## [0.4.3] - 2026-12-02

### Added

- `membral profile` opens the page in your browser when it is done. It does this only when you run it at a terminal: not with `--json`, when its output is piped, in CI, or over SSH without a display. `--no-open` skips it, and `--open` still opens it anywhere.
- The profile page shows `card.png` and `story.png` near the top, embedded in the page itself, so they show even when the page is moved or hosted on its own. Each has a download link, and buttons open LinkedIn, X, Bluesky, Threads and Facebook with the words and your type's membral.me link filled in, for you to attach the image. They are plain links: the page still has no scripts and loads nothing from elsewhere.
- Share posts carry your type, your sessions and tokens, and the command for the next person, for example "My AI type is OBDS, the Conductor: 1,240 sessions and 3.2B tokens so far. What's yours? npx membral profile". The link goes to your type's page on membral.me, whose preview is that type's 1200 by 630 card, so a post shows a picture with nothing uploaded. The LinkedIn button now opens the composer with these words in it.
- After it builds the page, `membral profile` puts `card.png` on your clipboard (macOS, Windows, and Linux with `wl-copy` or `xclip`) and prints LinkedIn and X links with the words filled in. The clipboard copy happens only at a terminal on your own machine: not with `--json`, when piped, in CI or over SSH. `--no-copy` skips it.
- Each AI type page on membral.me asks "What's your type?" near the top, with the one command to run.

### Changed

- `membral profile` says what it is doing while it reads your logs, on stderr: where it is looking, how many Claude Code sessions and how many gigabytes it found, a running percentage, and how long the read took. On a terminal the progress line updates in place; piped, it prints every 10% or 30 seconds. With `--json`, stdout is still only the JSON.
- `membral profile` reads Claude Code logs about four times faster. Each transcript is streamed and counted rather than parsed whole, four are read at once, and with `--days` or `--year` it skips files last written more than a day before the window opens. A transcript over 512 MB is now counted instead of skipped.

### Fixed

- The plugin's record of its last import is now written whole, then renamed into place. Before, a second agent session starting at the moment it was written could read half a record, lose the count of failed first imports and start another import.

## [0.4.2] - 2026-12-02

### Fixed

- `membral profile --days <n>` now counts back from the start of the left-out last 7 days, so the page covers n days of history. When too few sessions remain and the recent week is put back, it is added to that window and nothing older is dropped. With `--include-recent` it still counts back from today.
- The profile page's numbers round up cleanly (999,999 tokens shows as 1M, not 1000K), the Polyglot badge counts every coding language rather than only the top five shown, and forked Claude Code conversations are no longer counted as sub-agents.
- `membral profile` says when it skipped sub-agent transcripts with no metadata file, opencode sessions, or opencode's store on a Node version without unflagged `node:sqlite` (it needs Node 22.13+ or 23.4+, which the import and harness messages now say too).
- A long first import or sweep keeps its import lock, so a second run no longer takes it over halfway. A process that stops making progress lets the lock go after an hour.
- When the background first import's API key is rejected, the advice matches where setup got the key: `membral login` for a stored key, `unset MEMBRAL_API_KEY` for an exported one.
- The daily reconcile only looks at budget-skipped sessions within the backfill max age, skips sub-agent sessions in the query itself, and counts only the sessions it actually queued again.

## [0.4.1] - 2026-12-01

### Added

- `membral profile` also writes two images to post next to the page: `card.png` (1200 by 630, for X, LinkedIn and link previews) and `story.png` (1080 by 1920, for stories). They show your AI type in its own colour with an emblem drawn from its four letters, your sessions by hour of the day, your session and token counts, peak hour, token tier and top badge, and the command that makes one. They are drawn in the CLI itself, so the package still has no runtime dependencies and nothing is sent anywhere. The fonts' OFL notices and license ship in the bundle and in `FONT-LICENSES.txt`. A run with no AI type removes card and story images left by an earlier run.
- `membral profile --year 2026` keeps one calendar year, in your time zone, and titles the page "My 2026 with AI agents".
- The profile page, the command's output and the membral.me type pages link to the GitHub repo.

## [0.4.0] - 2026-12-01

### Added

- `membral profile` builds your AI profile page from this machine's Claude Code and opencode logs, counts only: your AI type (one of 16, four letters from four axes), your token tier, badges, your busiest hours and the models you lean on. It writes one self-contained HTML file plus `profile.json`, needs no account and sends nothing anywhere. The last 7 days are left out unless `--include-recent` is passed or too few sessions remain.
- membral.me/types explains the four axes and has a page for each of the 16 AI types, with its persona, strengths, blind spots and a tip.

### Changed

- `membral setup` returns in seconds: the first import of your recent sessions now runs in the background, and `membral status` shows its progress. `--wait` keeps the old behaviour of importing before setup finishes. On Windows the background import now starts too.
- Hosted memory extraction keeps most of each user's monthly budget for their own sessions: sub-agent sessions are read only while the month's memory spend is under a quarter of it (`MEMBRAL_MEMORY_SUBAGENT_BUDGET_SHARE`, default 0.25), and a skipped sub-agent session no longer stops the run before the top-level sessions behind it. Before, sub-agent transcripts took most extraction runs and the budget could run out before the month did.
- A top-level session skipped because the month's budget ran out is queued again by the daily reconcile once the next month starts, if it is still within the backfill max age. Before, it was never read.

### Security

- cross-spawn moves to 7.1.2 for a critical command-injection advisory on Windows, and the test tooling moves to vitest 5, which clears the vitest, @vitest/mocker and tinypool advisories.
- The marker file kept when an environment API key is rejected is now named with scrypt rather than sha256 of the key.

## [0.3.2] - 2026-11-29

### Added

- An `npm-publish` workflow (run by hand) publishes the CLI to npm with npm trusted publishing, so no npm token or login is needed. It refuses a version already on npm or one whose server release isn't published.
- `membral up` on a machine with no server build offers to download the prebuilt server for that CLI version from the GitHub release, checks its sha256 against the release's `SHA256SUMS`, and runs it, so `npx membral up` installs and starts Membral in one command with no Docker. `--no-download` turns it off. A new `server-release` workflow (run by hand) builds the server for macOS and Linux on arm64 and x64 and attaches it to a draft release.
- `membral mcp`, a stdio MCP server in `@membral/cli`, with a slim non-root `Dockerfile.mcp` (#20).
- `excludePathPatterns` in `sync.json` to skip scratch projects when syncing sessions (#17).
- Semantic chat search on local embedding families (#30).
- The container image is now published for `linux/arm64` alongside `amd64` (#14).

### Changed

- A fresh Claude Code session now starts with the previous session's handoff note for the same repo (same branch first, ended within 3 days, up to 1,600 characters). Before, the note was served only when that same session was resumed or compacted.
- Per-prompt recall (the UserPromptSubmit hook) is now off by default. Turn it on with `membral setup --prompt-recall`. An installed hook does nothing until then.
- The session-start preamble shows at most 6 recent-work lines (was 9), and `hook.log` records the size of each injection.
- `get_code_session` and `get_conversation` take `max_chars` up to 60,000 (was 200,000). A 200,000 request came back as up to 280,000 characters, more than Claude Code shows of one tool result; longer reads now page.
- MCP `session_summary` now serves a session's handoff note (#27).
- `membral local up/status/logs` have clearer help and diagnostics and accept `--project` (#15).
- Local images pull the caddy and node base images from ECR Public (#18).

### Fixed

- Empty session timestamps on import are treated as missing instead of failing (#28).
- Stopped an embedding storm caused by cross-linking sessions (#29).
- `membral sessions` fixes to the `--source` usage message and relative `--since` values (#16).

### Removed

- `@membral/mcp` (`mcp-local`) — the self-hosted stdio MCP server. Deprecated by ADR 0001's 2026-06-30 addendum (one store — Postgres only, no SQLite mirror; one MCP surface — the cloud app's `POST /api/mcp`) and removed in #40. `@membral/cli`'s `enable-memories` command, which only existed to configure this pipeline's Ollama dependency, was removed alongside it. `npx mcp-remote <url>` now bridges stdio-only clients to `/api/mcp` — see the README's "MCP Server" section.

## [0.1.0] - 2026-05-01

Initial tagged build. The source is open (MIT) but nothing has been published to npm yet; see
`README.md`'s "Open source, under MIT" note.

### Added

- `@membral/core` — common conversation schema and provider normalizers (ChatGPT, Claude, Claude Code).
- `@membral/extension` — Chrome MV3 extension that auto-syncs conversations from supported AI tools.
- `@membral/mcp` (`mcp-local`) — self-hosted stdio MCP server exposing `search_conversations`, `get_conversation`, `list_conversations`, and the memory-layer tools. **Removed** — see `[Unreleased] Removed` above.
- `@membral/cli` — `npx @membral/cli setup` for one-command local installs (npm publish never happened; the working install is `npm link` from a local clone — see `docs/SELF-HOSTING.md`) and `enable-memories` for opt-in extraction. `enable-memories` **removed** alongside `mcp-local` — see `[Unreleased] Removed` above.
- `@membral/cloud` — Next.js + Supabase cloud app with conversation dashboard, hybrid full-text + vector search, memory-layer view, and Stripe billing.
- Two-pass memory-extraction pipeline (per-conversation analysis + profile synthesis), running in the cloud on OpenAI. **The Ollama-backed local variant of this pipeline was removed in #40** — see the `[Unreleased] Removed` entry above; it never shipped as the default.
- Documentation: `README`, `CONTRIBUTING`, issue and PR templates.
