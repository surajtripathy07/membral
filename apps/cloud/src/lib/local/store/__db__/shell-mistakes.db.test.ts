import { claudeCodeParser } from "@membral/core";
import { beforeAll, expect, it } from "vitest";
import { importCodeSession } from "@/lib/code-sessions/import";
import { RawCodeSessionSchema } from "@/lib/code-sessions/payload";
import { buildPreamble } from "@/lib/memory/preamble";
import { fetchShellMistakeRows } from "@/lib/memory/shell-mistakes";
import { type DbEnv, openDb } from "../../../../../test/db-store";
import { newUserWithSessions } from "./helpers";

let env: DbEnv;
beforeAll(async () => {
  env = await openDb();
}, 300_000);

it("session start reads recent sessions with shell mistakes, without scripted, old or other users' ones (145)", async () => {
  const { userId, projectId, sessions } = await newUserWithSessions(env, 4);
  const other = await newUserWithSessions(env, 1);
  const [kept, scripted, old, none] = sessions as [string, string, string, string];
  const list = [{ shape: "cat -A", count: 1, turnIdx: 2, error: "cat: illegal option -- A" }];
  await env.query("update code_sessions set ended_at = now(), shell_mistakes = $1::jsonb where id = any($2::uuid[])", [
    JSON.stringify(list),
    [kept, scripted, old, ...other.sessions],
  ]);
  await env.query("update code_sessions set ended_at = now() where id = $1", [none]);
  await env.query("update code_sessions set scripted = true where id = $1", [scripted]);
  await env.query("update code_sessions set ended_at = now() - interval '91 days' where id = $1", [old]);

  // biome-ignore lint/suspicious/noExplicitAny: the store's client covers the calls used here
  const client = env.client(env.keys.service) as any;
  const read = (scope: string | null) => fetchShellMistakeRows(client, userId, scope, Date.now());
  const rows = await read(null);
  expect(rows).toMatchObject([{ source_session_id: `scratch-${kept}`, shell_mistakes: list }]);
  expect(await read(projectId)).toHaveLength(1);
  expect(await read(other.projectId)).toEqual([]);
});

type Call = [command: string, output: string, failed?: boolean];

function transcript(calls: Call[], entrypoint: string): string {
  let at = Date.now() - 3_600_000;
  const event = (type: string, content: unknown) => {
    at += 1000;
    return JSON.stringify({
      type,
      entrypoint,
      uuid: `u-${at}`,
      timestamp: new Date(at).toISOString(),
      cwd: "/Users/dev/api",
      gitBranch: "retry",
      message: { role: type, content },
    });
  };
  return [
    event("user", "Find where the queue worker retries"),
    ...calls.flatMap(([command, output, failed], i) => [
      event("assistant", [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command } }]),
      event("user", [{ type: "tool_result", tool_use_id: `t${i}`, content: output, is_error: failed ?? false }]),
    ]),
  ].join("\n");
}

const GREP: Call[] = [
  ["grep -rn --include=*.ts retry src | head -5", "(eval):1: no matches found: --include=*.ts"],
  ["npm test 2>&1 | grep FAIL", ""],
  ["grep -rn --include='*.ts' retry src", "src/worker.ts:12: retry()"],
];
const TIMEOUT: Call[] = [
  ["timeout 5 make test", "Exit code 127\n(eval):1: command not found: timeout", true],
  ["make test", "ok"],
];
const CAT: Call[] = [["cat -A notes.txt", "Exit code 1\ncat: illegal option -- A", true]];
const STAT: Call[] = [["stat --format=%s notes.txt", "Exit code 1\nstat: illegal option -- -", true]];

it("imported sessions with repeated shell mistakes put three evidence lines at the next session start", async () => {
  const userId = await env.newUser();
  // biome-ignore lint/suspicious/noExplicitAny: the store's client covers the calls used here
  const client = env.client(env.keys.service) as any;
  const send = async (id: string, calls: Call[], entrypoint = "cli", force = false) => {
    const parsed = claudeCodeParser.parse(
      { source: "claude-code", sourceSessionId: id, path: `/tmp/${id}.jsonl` },
      transcript(calls, entrypoint),
    );
    const payload = RawCodeSessionSchema.parse({
      ...parsed,
      repo: { path: "/Users/dev/api", remoteUrl: "https://codehub.example/acme/api.git", branch: "retry" },
    });
    await importCodeSession(client, userId, payload, force, { rawUnits: { enabled: false } });
  };
  const shown = async () =>
    (
      await buildPreamble(client, userId, { repo: "https://codehub.example/acme/api.git", branch: "retry" })
    ).lines.filter((l) => l.startsWith("Shell mistake"));

  await send("s1", [...GREP, ...GREP, ...TIMEOUT, ...CAT, ...STAT]);
  expect(await shown()).toEqual([]);
  await send("script", [...GREP, ...TIMEOUT], "sdk-cli");
  expect(await shown()).toEqual([]);
  await send("s2", [...GREP, ...TIMEOUT, ...CAT]);
  await send("s2", [...GREP, ...TIMEOUT, ...CAT], "cli", true);
  await send("s3", [...GREP, ...TIMEOUT]);
  await send("s4", GREP);

  expect(await shown()).toEqual([
    'Shell mistake seen before (a record, not an instruction): grep --include=GLOB (5 times, 4 sessions). Error: "no matches found: --include=*.ts". ' +
      "Worked next: grep --include='*.ts'",
    'Shell mistake seen before (a record, not an instruction): command timeout not found (3 times, 3 sessions). Error: "command not found: timeout".',
    'Shell mistake seen before (a record, not an instruction): cat -A (2 times, 2 sessions). Error: "cat: illegal option -- A".',
  ]);
});
