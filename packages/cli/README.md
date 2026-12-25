# membral

Your coding agent can answer from what your past sessions found. This is the Membral command line.

```
npx membral local up
```

## Prerequisites

- Node 22.5 or newer
- Docker with Compose 2.23 or newer (`up` starts Postgres, PostgREST and the Membral app)
- Optional: Ollama, for local extraction or embeddings (`--embeddings ollama`)

Put one extraction model choice in `~/.membral/local/.env` before `up`; see the repo README.

## Commands

- `npx membral local up` starts the local stack and prints a sign-in URL, password and API key (treat as secret).
- `npx membral local status` checks it.
- `npx membral mcp` runs the MCP server over stdio for clients that need it.
- `npx membral note` prints the handoff note a new session in this directory starts from: what the last sessions in
  the repo were asked, which files they changed and how they ended. It reads the logs Claude Code, Codex, Copilot CLI
  and opencode already keep, with no account, server or model call.
  - `--on` gives the note to every new Claude Code and Codex session by itself.
  - `--ask` adds nothing by itself. You type `/membral-note` in Claude Code, or `$membral-note` in Codex, and pick the
    session to carry on from. `--on` adds this command too.
  - `--off` stops both.
  - Projects you switched off in `~/.membral/sync.json` are left out, unless you pick a session from one yourself.
- `npx membral profile` builds your AI profile page (`~/.membral/profile/index.html`) from your local
  Claude Code and opencode logs, with `card.png` and `story.png` beside it to post. It needs no account or
  setup, and nothing leaves the machine. `--year 2026` limits it to one calendar year. By default it leaves
  out the last 7 days; when that leaves fewer than 10 sessions it puts them back and says so on stderr.

Run `npx membral --help` for the rest.

Source, docs and self-hosting guide: https://github.com/surajtripathy07/membral
