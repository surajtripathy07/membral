// Fictional Claude Code logs for the `membral profile` tests and the sample
// page. Every project, path, branch and prompt here is made up (CodeHub is a
// fictional company); the tests assert none of it reaches the page.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FIXTURE_PROJECT_DIR = "-work-codehub-billing";
export const FIXTURE_CWD = "/work/codehub/billing";
export const FIXTURE_BRANCH = "feature/codehub-secret-invoices";
export const FIXTURE_PROMPT = "Refactor the CodeHub invoice exporter please";
export const FIXTURE_FILES = [
  `${FIXTURE_CWD}/app/models/invoice_widget.rb`,
  `${FIXTURE_CWD}/app/services/codehub_ledger.rb`,
  `${FIXTURE_CWD}/web/src/InvoiceTable.tsx`,
  `${FIXTURE_CWD}/db/queries/monthly_rollup.sql`,
  `${FIXTURE_CWD}/docs/codehub-runbook.md`,
];
/** Every string above that must never appear in profile output. */
export const FIXTURE_SECRETS = ["codehub", "CodeHub", "invoice_widget", "secret-invoices", "Refactor the", "/work/"];

export interface FakeSession {
  id: string;
  start: Date;
  minutes: number;
  prompts: number;
  model: string;
  subAgents: number;
  /** How many of those sub-agents are fork sidecars (`isFork: true`); the first ones. */
  forks?: number;
  /** Indexes into FIXTURE_FILES (or any path) the session edits. */
  files: string[];
  /** Tokens on each assistant message, split across the four buckets. */
  tokensPerMessage: number;
  /** Working directory the transcript records; FIXTURE_CWD by default. */
  cwd?: string;
}

let seq = 0;

function usage(total: number) {
  return {
    input_tokens: Math.round(total * 0.02),
    output_tokens: Math.round(total * 0.03),
    cache_read_input_tokens: Math.round(total * 0.85),
    cache_creation_input_tokens: Math.round(total * 0.1),
  };
}

function iso(d: Date, plusMinutes: number): string {
  return new Date(d.getTime() + plusMinutes * 60_000).toISOString();
}

function transcript(s: FakeSession, sidechain: boolean): string {
  const lines: object[] = [];
  const base = {
    cwd: s.cwd ?? FIXTURE_CWD,
    gitBranch: FIXTURE_BRANCH,
    sessionId: s.id,
    ...(sidechain ? { isSidechain: true } : {}),
  };
  const step = s.minutes / Math.max(1, s.prompts * 2);
  let t = 0;
  for (let p = 0; p < Math.max(1, s.prompts); p++) {
    lines.push({
      ...base,
      type: "user",
      timestamp: iso(s.start, t),
      message: { role: "user", content: `${FIXTURE_PROMPT} (${p})` },
    });
    t += step / 2;
    const file = s.files[p % Math.max(1, s.files.length)];
    const toolId = `toolu_${++seq}`;
    const msgId = `msg_${++seq}`;
    const content: object[] = [{ type: "text", text: "Looking at the CodeHub ledger now." }];
    if (file)
      content.push({
        type: "tool_use",
        id: toolId,
        name: "Edit",
        input: { file_path: file, old_string: "a", new_string: "b" },
      });
    lines.push({
      ...base,
      type: "assistant",
      timestamp: iso(s.start, t),
      message: { id: msgId, role: "assistant", model: s.model, content, usage: usage(s.tokensPerMessage) },
    });
    if (file) {
      lines.push({
        ...base,
        type: "user",
        timestamp: iso(s.start, t + 0.1),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: toolId, content: "edited codehub file" }],
        },
        toolUseResult: { type: "update" },
      });
    }
    t += step / 2;
  }
  lines.push({
    ...base,
    type: "assistant",
    timestamp: iso(s.start, s.minutes),
    message: {
      id: `msg_${++seq}`,
      role: "assistant",
      model: s.model,
      content: [{ type: "text", text: "Done." }],
      usage: usage(s.tokensPerMessage),
    },
  });
  return `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
}

/** Writes one session (and its sub-agent sidecars) under `root/<FIXTURE_PROJECT_DIR>/`. */
export function writeFakeSession(root: string, s: FakeSession): void {
  const dir = join(root, FIXTURE_PROJECT_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${s.id}.jsonl`), transcript(s, false));
  if (s.subAgents === 0) return;
  const subDir = join(dir, s.id, "subagents");
  mkdirSync(subDir, { recursive: true });
  for (let i = 0; i < s.subAgents; i++) {
    const agentId = `a${s.id.slice(0, 6)}${i}`;
    const child: FakeSession = {
      ...s,
      id: `${s.id}-${i}`,
      prompts: 1,
      subAgents: 0,
      model: "claude-haiku-4-5",
      start: new Date(s.start.getTime() + 60_000),
      minutes: 3,
    };
    writeFileSync(join(subDir, `agent-${agentId}.jsonl`), transcript(child, true));
    writeFileSync(
      join(subDir, `agent-${agentId}.meta.json`),
      JSON.stringify({
        agentType: "general-purpose",
        description: "Scan the CodeHub ledger",
        toolUseId: `toolu_x${i}`,
        spawnDepth: 1,
        ...(i < (s.forks ?? 0) ? { isFork: true } : {}),
      }),
    );
  }
}

export function fakeSession(overrides: Partial<FakeSession> & { start: Date }): FakeSession {
  return {
    id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    minutes: 30,
    prompts: 3,
    model: "claude-opus-4-5",
    subAgents: 0,
    files: FIXTURE_FILES.slice(0, 3),
    tokensPerMessage: 40_000,
    ...overrides,
  };
}

/** `count` sessions, one a day at 10:00 UTC, ending `endDaysAgo` days before `now`. */
export function writeDailySessions(
  root: string,
  now: Date,
  count: number,
  endDaysAgo: number,
  overrides: Partial<FakeSession> = {},
): void {
  for (let i = 0; i < count; i++) {
    const day = new Date(now.getTime() - (endDaysAgo + i) * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    writeFakeSession(root, fakeSession({ start: day, ...overrides }));
  }
}
