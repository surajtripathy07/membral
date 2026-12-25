# What it costs to pick up half-finished work

A coding session often stops before the work is done. This page compares four ways to carry on, by cost, by time and
by whether the finished code passes its tests. Measured in December 2026.

## Result

Each of the same eight tasks was finished on two days. Totals for all eight:

| How the next session starts | Day one | Next day | Average per restart |
|---|---|---|---|
| **New session with a Membral note** | **$2.83** | **$3.07** | **$0.37** |
| New session, request pasted again | $3.63 | $3.54 | $0.45 |
| New session with a handoff file, including writing it | $3.58 | $3.86 | $0.46 |
| Resume the old session | $2.48 (minutes later) | $3.39 (cache expired) | $0.31, then $0.42 |

Every method passed the same tests on both days. Six tasks passed every hidden test. The other two missed one test each,
and it was the same test whichever method was used.

How the note's two-day average compares, with 95% ranges across the eight tasks:

| Note compared with | Cost | Range | Cheaper on | Working time |
|---|---|---|---|---|
| Handoff file | 21% less | 12% to 32% less | 8 of 8 | 25% less |
| Request pasted again | 18% less | 10% to 26% less | 8 of 8 | 18% less |
| Resume, next day | 13% less | 32% less to 10% more | 5 of 8 | 34% more |
| Resume, minutes later | 19% more | 4% to 38% more | 3 of 8 | 14% more |

- **Handoff file or pasted request:** the note is clearly cheaper and quicker.
- **Resume the next day:** the note costs less in total, but the gap is within the spread between tasks. Taking only the
  next day's runs, it is 9% less. The resumed sessions spent less time in the model.
- **Resume within minutes:** resuming is cheaper.

## Why resuming gets dearer

A resumed session sends the whole earlier conversation back to the model. Within about an hour, most of it is read from
the provider's prompt cache at a low price. After that the cache has expired, and the conversation is written to it
again at 40 times the price of reading it.

In the next-day runs, that first write alone cost $0.08 to $0.39, before any work. It grows with the length of the old
session. A note stays under 6,000 characters however long that session was; the ones here were 3,200 to 4,100.

A new session gives some of that saving back, because it has to read files the old one already knew.

## Cost by task

The note, the handoff file and the pasted request are the average of both days.

| Change | Note | Paste again | Handoff file | Resume, minutes later | Resume, next day |
|---|---|---|---|---|---|
| [packaging: Apple platform tags](https://github.com/pypa/packaging/commit/08c75d0881f9190add04c162b930c27b0fd759a3) | $0.22 | $0.30 | $0.30 | $0.11 | $0.28 |
| [packaging: `snap_bounds`](https://github.com/pypa/packaging/commit/eb7b2cbb5c65ef537e60bb512af610100d59f263) | $0.45 | $0.63 | $0.51 | $0.34 | $0.42 |
| [pygments: formatter escaping](https://github.com/pygments/pygments/commit/db8d005073a2b30f06cbec480e8339d27f48671e) | $0.48 | $0.49 | $0.57 | $0.32 | $0.40 |
| [click: `Parameter.spec`](https://github.com/pallets/click/commit/9f0bcdf0d868edfc71435cd0aac2dcc08cf94828) | $0.32 | $0.41 | $0.62 | $0.34 | $0.54 |
| [attrs: field name checks](https://github.com/python-attrs/attrs/commit/677ed4001c84f77c2ebc6ac36445334a8bb23ea6) | $0.21 | $0.33 | $0.31 | $0.23 | $0.33 |
| [markdown: valueless attributes](https://github.com/Python-Markdown/markdown/commit/b97b56cb3d65b46eb976ef69c8718fc8de431b69) | $0.56 | $0.58 | $0.60 | $0.57 | $0.39 |
| [boltons: iterutils fixes](https://github.com/mahmoud/boltons/commit/6270b5e35ed902859df6188970eec5bee5ab73d1) | $0.33 | $0.41 | $0.36 | $0.27 | $0.38 |
| [sqlglot: Presto `SHOW`](https://github.com/tobymao/sqlglot/commit/13dad3369591ae8ca79fc65c36cd4fd98785f0e0) | $0.36 | $0.43 | $0.44 | $0.30 | $0.64 |

## How it was run

1. Each task is a real change to an open-source Python project, checked out as it was before that change.
2. A first session got a written request and was told to do the first part and stop.
3. The half-finished project was saved, and every method started from that same copy.
4. Each finishing session was told which change it was, that the work had stopped partway, and to finish it. Its method
   added the rest: the old conversation, the note, the handoff file, or the original request.
5. The result was scored in a separate copy with the project's own tests for that change. The agent never saw them.
6. A day later, every finishing session was run again from the same saved copies. The resumed sessions started with an
   expired cache.

All runs used Claude Code with Claude Sonnet 5.6, with its built-in memory off and no access to the network or to other
projects. Cost is what Claude Code reports at API list prices. The first session's cost is left out of every total, and
writing the handoff file is counted in its row. Working time is time spent in the model; it leaves out waiting on
commands.

## The note, across agents

The note is what `npx membral note` prints and `npx membral note --on` adds to new Claude Code and Codex sessions. It is
built from the session logs already on the machine, with no model call. For each recent session in the same repository
it quotes the last request, the files changed, commits and pull requests, and the closing message.

It reads logs from Claude Code, Codex, GitHub Copilot CLI and opencode, and one note can mix them. This was checked by
building notes from sample sessions, for each agent alone and for several together. A new Codex session, for example,
can be told what a Copilot session left unfinished.

The cost test itself stayed inside Claude Code. The saving when moving from one agent to another hasn't been measured.

## Limits

- The note tested here is built from local logs. When a Membral server is set up and has its own handoff for the
  repository, new sessions get that one instead. Its cost wasn't measured.
- Eight tasks, one model, and one run per method each day. Treat the percentages as rough.
- The note quotes the start of a long request, not all of it. In one task the agent finished the work, then said the
  request had been cut off and asked for the rest.
- The first sessions were short, and they stopped where they were told to, not in the middle of something.
- `/compact` wasn't one of the methods.
- The test scripts aren't in this repository.
