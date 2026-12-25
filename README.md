# Membral

Memory for coding agents that picks up where your last session left off. When a session starts, Membral tells the
agent what was done on this branch and in this repo lately, what is blocked and what tripped you up before. Every
decision and learning keeps its verbatim quote and links back to the session turn it came from.

Membral runs on your machine, as one process (`npx membral up`) or in Docker. It saves your coding-agent sessions (Claude Code, Codex, opencode, Copilot,
Antigravity) in one store, extracts the decisions, learnings and outcomes, and keeps each one tied to its source: the
exact words said, and the turn to open (`get_code_session` with a `turn`) to read what was around them. An agent can
check a recalled fact against the transcript instead of trusting a summary. Agents search past decisions and your
saved ChatGPT and Claude.ai chats over MCP.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![membral MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/surajtripathy07/membral/badges/score.svg)](https://glama.ai/mcp/servers/surajtripathy07/membral)

## Start a new session where the last one stopped

```sh
npx membral note --on
```

After that, a new Claude Code or Codex session starts with a handoff note on the last sessions in the repo. You can say
"please finish it" and the agent knows what "it" is. Nobody writes the note, and it needs no account, server or model
call.

**How the note is made.** Your coding agents already log every session on your machine. When a new session starts,
Membral reads the last three in this repo, from any of its worktrees. For each it quotes:

- the last thing you asked
- the files it changed, and its commits and pull requests
- its closing message, or the error or usage limit it stopped on

**How the new session uses it.** The note arrives as background, before your first message. It tells the agent to check
git first, because work may have moved on. It stays under 6,000 characters however long the old session was. It reads
Claude Code, Codex, GitHub Copilot CLI and opencode logs, so a Codex session can carry on what Claude Code left.

**You choose what gets passed on:**

| Command | What it does |
|---|---|
| `npx membral note` | Prints the note, so you can read it or paste it into any agent |
| `npx membral note --on` | Gives it to every new Claude Code and Codex session |
| `npx membral note --ask` | Adds nothing by itself. You pick a session with `/membral-note` in Claude Code or `$membral-note` in Codex |
| `npx membral note --list` | Lists the repo's sessions from the last 30 days. `npx membral note <id>` prints the note for one |
| `npx membral note --off` | Stops it |

Secrets in common formats are removed. The note goes to the new agent's model provider, like the rest of the
conversation.

### What it saves

We stopped eight real changes to open-source projects halfway and finished each one in several ways. The test
results were the same each way: six tasks passed every test and two missed one each.

| How the next session starts | Cost per restart | All 8 tasks |
|---|---|---|
| **New session with a Membral note** | **$0.37** | **$2.95** |
| Resume the old session the next day | $0.42 | $3.39 |
| New session, request pasted again | $0.45 | $3.58 |
| New session with a handoff file the agent wrote | $0.46 | $3.72 |

- **Against a handoff file:** 21% cheaper, and cheaper on all eight tasks. That is about $10 for every 100 restarts of
  this size.
- **Against pasting the request again:** 18% cheaper, also on all eight.
- **Against resuming the next day:** cheaper on five of eight, so treat that gap as unproven. The resumed sessions also
  spent less time in the model. Within minutes of stopping, resuming is the cheapest at $0.31.

Costs are API list prices with Claude Sonnet 5.6 in Claude Code, averaged over two days; the resume row is one day. The
note tested is the one these commands build. If you run a Membral server and it has its own handoff for the repo, new
sessions get that one, and its cost wasn't measured.
[docs/RESTART-COST.md](docs/RESTART-COST.md) has the cost of each task, the method and the limits.

## Your AI type, in one command

```sh
npx membral profile
```

It reads this machine's Claude Code and opencode logs, counts only, and writes your AI profile: your AI type (one of
[16](https://membral.me/types)), token tier, what those tokens would cost at API list prices, badges and busiest hours, as one HTML page plus `card.png` and `story.png`
to post, and opens the page in your browser. It also puts `card.png` on your clipboard and prints LinkedIn and X links
with your type and numbers filled in, so sharing is a paste. It needs no account and nothing leaves your machine. Its last line points to `npx membral up`, the one command that sets up
Membral's memory on this machine. Add
`--year 2026` for your 2026 with AI agents.

![A sample share card with made-up numbers: OTDR, The Editor](docs/images/profile-card.png)

Each type has its own colour and emblem, one tile per letter:

![All sixteen AI types as share cards, with made-up numbers](docs/images/ai-types.png)

## How it fits together

```mermaid
flowchart LR
  you([You])

  subgraph inputs["Where your work happens"]
    direction TB
    subgraph agents["Coding agents"]
      direction TB
      cc[Claude Code]
      cx[Codex CLI]
      oc[opencode]
      cp["GitHub Copilot<br/>CLI and VS Code"]
      ag[Antigravity]
    end
    subgraph chats["Chat apps"]
      direction TB
      gpt[ChatGPT]
      cai[Claude.ai]
    end
  end

  cli["membral CLI<br/>hooks · 20-min sweep · import"]
  ext["Chrome extension"]

  subgraph stack["Your machine · membral up, or membral local up in Docker"]
    direction TB
    api["Membral app<br/>API · dashboard"]
    mcp["MCP server<br/>memory_search · get_code_session · …"]
    extract["Extraction<br/>runs on a timer"]
    db[("Postgres + pgvector<br/>sessions · turns · memories")]
  end

  llm["Extraction model<br/>Claude login · Ollama 7B+ · API key"]
  emb["Ollama on your machine<br/>nomic-embed-text"]

  you -->|prompts| agents
  you -->|chats| chats
  agents -->|transcripts on disk| cli
  chats -->|export file| cli
  chats -->|open chat pages| ext
  cli -->|upload sessions| api
  ext -->|sync chats| api
  api -->|store| db
  db -->|new sessions| extract
  extract <-->|turns in, records out| llm
  extract -->|decisions · learnings · outcomes| db
  api <-->|text in, vectors out| emb
  agents <-->|MCP tool calls| mcp
  mcp <-->|search| db
  api -->|session-start preamble · prompt lookup if on| cli
  cli -->|added to the agent's context| agents
  api -->|dashboard| you

  style stack stroke-dasharray: 6 4
```

**In.** The `membral` CLI reads each agent's transcripts from disk (end-of-session hooks and a 20-minute sweep) and
uploads them. Chats come in through the Chrome extension or an export file.

**Stored and processed.** The app keeps sessions, turns and memories in Postgres with pgvector. A timed job sends
new turns to an extraction model and stores the decisions, learnings and outcomes that come back. A local embedding
model turns text into vectors so search can compare meaning.

**Back to your agent.** At session start the CLI adds a short preamble: what was done on this branch and in this
repo in the last 7 days, fresh blockers and the repo's newest gotchas; recent work names the session to open. Agents also
search over MCP. In Claude Code, matching records at each prompt are available but off by default
(`membral setup --prompt-recall`). The dashboard shows everything stored.

## What it does

- A session-start preamble for every supported agent: recent work on the branch and in the repo, fresh blockers and
  gotchas, so a new session picks up where the last one stopped. Claude Code can also look up records at each
  prompt, off by default.
- Extracts decisions, learnings and outcomes, each with its quote and a link to the session turn.
- One store for sessions from every agent, in one shape: turns, models, token usage, tools, files and sub-agents.
- Searches by meaning, with keyword search as the fallback.
- MCP tools (`memory_search`, `memory_recall`, `get_code_session`, `search_conversations`) for any MCP-capable
  agent. Clients that only speak stdio can run `membral mcp`.
- ChatGPT and Claude.ai chats saved next to your coding sessions, which agents can search and open, and a dashboard
  to browse it all.

It is not live state: whether a PR is merged or what is deployed is checked in your forge. One store per person;
no team or admin controls yet.

## Run it locally

### Quick start, no Docker

```sh
npx membral up
```

You need Node 22.5 or newer on macOS or Linux (arm64 or x64). The first run downloads the prebuilt server for your
machine (70 to 90 MB) from this repository's GitHub release, checks it against the release's `SHA256SUMS`, and runs
it as one process with an embedded Postgres. It prints the URL and a sign-in password (shown once; treat the output as
a secret), saves an API key to the `local` profile in `~/.membral/credentials.json`, and connects the agents it finds.
`npx membral down` stops it; the data stays in `~/.membral/local/pgdata`. Pick an extraction model first by putting one
choice in `~/.membral/local/.env`, as in step 1 below: the server reads that file only when it starts, so after a
change run `npx membral down` and `npx membral up` again. The Claude subscription choice also needs `claude` on your
PATH. `--no-download` turns the download off.

### With Docker

For large stores, or to run it as a service. You need Node 22.5 or newer, Docker with Compose 2.23+ (40 GiB of VM
disk), and one extraction model (step 1).
`up` starts three containers: Postgres with pgvector, PostgREST, and the Membral app, which serves sign-in itself and
runs extraction on a timer. Embeddings use a bundled model that downloads on first use (about 137 MB); Ollama is
optional.

1. Pick an extraction model by putting one choice in `~/.membral/local/.env` (`mkdir -p ~/.membral/local` first):
   - Claude subscription: `CLAUDE_CODE_OAUTH_TOKEN=<from claude setup-token>`. When `claude` is on your PATH and
     no other choice is set, `up` selects the `claude-code` provider; the token is required either way.
   - API key: `OPENAI_API_KEY=...` (or `OPENROUTER_API_KEY`)
   - Ollama: a 7B+ model such as `qwen2.5:7b`, run with `OLLAMA_CONTEXT_LENGTH=16384 ollama serve`
2. Install and start it in one command: `npx membral local up`. It starts the stack, prints the URL and a sign-in
   password, saves an API key to the `local` profile, and connects the agents it finds. Add `--embeddings ollama` to use Ollama's
   `nomic-embed-text` instead of the bundled model.
3. Check it: `npx membral local status` (it prints an `Embeddings: ...` line).

From a clone (contributors): `git clone https://github.com/surajtripathy07/membral && cd membral && npm ci && npm run cli:install`
builds the CLI and installs it globally, so `membral` replaces `npx membral` in the commands here.

`up` prints a sign-in URL and password; treat that output as a secret. When `claude` is not on your PATH it also
prints a `claude mcp add-json` line that holds the API key. The app is at
`http://localhost:3000`. The image is multi-arch (amd64 and arm64); if a pull fails, build it locally and pass `--image`. Image source builds, extraction setup, disk, logs, Linux notes and what works without an
extraction model are in [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

Handoff notes are on by default locally: `up` writes `MEMBRAL_HANDOFF_SYNTHESIS=1` (a session note is written after extraction) and `MEMBRAL_HANDOFF_SEARCH=1` (`memory_search` can find notes) into `.env`; set either to `0` in your shell before `membral local up`, or in `~/.membral/local/.env`, to turn it off.

Large stores (tens of GB of sessions) need Docker or Colima memory of 12 GB or more, for example `colima start --memory 14`.
`up` sizes Postgres memory to the Docker VM and warms the excerpts table in the background after it starts.

To run a second stack beside it (for example to test a branch), add `--project <name>` to `local up|down|status|logs`
(or set `MEMBRAL_LOCAL_PROJECT`) and pass a free `--port` value. Its files live in
`~/.membral/local-<name>` and its Docker volumes end in `-<name>`; the default stack is untouched. Both stacks write
the one `local` CLI profile, so the last `up` wins.

## Why embeddings

Search compares meaning, so a question worded differently from the saved text still finds it. Without an embedder,
`memory_search` works on keywords only and says so ("SEARCH DEGRADED ... keyword-only results"), and the relevance
floor that drops weak matches is off. `nomic-embed-text` is the model whose thresholds are calibrated in this repo
(`apps/cloud/src/lib/memory/similarity.ts`). It runs on Ollama on your machine, so record text never leaves it.
Vectors are 1,536 wide, and smaller models are zero-padded. Chat and session-text search (`search_conversations`) is calibrated only for `text-embedding-3-small`, so with
`nomic-embed-text` it stays keyword-only and says so. The `claude-code` provider does no embeddings.

## Chrome extension

It syncs ChatGPT and Claude.ai chats to your local stack.

1. `npm run build --workspace=@membral/extension` (targets `http://localhost:3000`; for another port build with
   `VITE_CLOUD_URL=http://localhost:<port>`, or save a Server URL in the options page, where Chrome asks permission).
2. In `chrome://extensions`, turn on Developer mode, choose Load unpacked, pick `packages/extension/dist`.
3. In the options page, paste an API key (it starts `lls_`; make one in the app's Settings) and Save. The popup shows
   the server and "Connected with an API key".

## Supported agents

| Agent | Capture | Sync | MCP | Preamble |
|---|---|---|---|---|
| Claude Code | yes | yes | yes | yes |
| opencode | yes | yes | yes | yes |
| GitHub Copilot (CLI + VS Code Copilot Chat) | yes | yes | yes | yes |
| Codex CLI | yes | yes | yes | yes |
| Antigravity | yes | yes | yes | yes |

Capture reads the agent's transcripts. Sync is `membral sessions` plus the sweep. MCP is search by the agent. The
preamble is added at session start. The per-prompt lookup is Claude Code only and off by default. A Claude Code plugin is an
alternative to the CLI hooks ([docs/SELF-HOSTING.md](docs/SELF-HOSTING.md#claude-code-plugin)).

## Where your data goes

The local stack keeps everything on your machine. The exceptions are model calls: with an API key, session text
goes to that provider, and with a Claude login, to Anthropic through Claude Code. Saved: prompts, replies, tools
called, files touched and text written to files (capped). Tool output is not kept, with one exception: when a
shell command fails on a mistyped or unquoted word, the program, the flag, the error message and the quoted form
that worked later are kept, without paths, search text or other arguments. A mistake that comes back in several
sessions is shown at session start in all your projects. Secrets are redacted by
pattern, and files such as `.env` keep no text. You choose which projects sync (`~/.membral/sync.json`).
To skip throwaway scratch directories, add path patterns to that file (`*` matches any characters):
`{"excludePathPatterns":["/private/var/folders/*/membral-lab-*"]}`. A project listed with `enabled: true` still syncs.

## Commands

- `npx membral local up | status | logs <service> | down` runs the stack (`down --wipe` deletes the data); `npx membral local reembed` moves stored vectors to a new embedding model.
- `membral setup`, `login` (default `http://localhost:3000`), `use`, `sessions`, `import <export.json>` and `status`.
- `membral --help` lists every command. `npm run smoke` checks the dashboard renders the fixtures.

## More

[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md) covers the stack in depth. [CONTRIBUTING.md](CONTRIBUTING.md) goes
from clone to green gate to PR. [docs/COMPARISON.md](docs/COMPARISON.md) compares Membral with other ways of giving an agent memory.

## License

MIT, see [LICENSE](LICENSE). Source: [github.com/surajtripathy07/membral](https://github.com/surajtripathy07/membral).
