import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runNote } from "../commands/note.js";
import type { CliInvocation } from "../configure.js";
import { readLocalNote, readPickedNotes } from "../local-note.js";
import { claudeNoteSkillPath, codexNoteSkillPath } from "../note-skill.js";
import { preambleHook } from "../preamble-hook.js";

const CLI: CliInvocation = { argv: ["/opt/node/bin/node", "/opt/membral/cli/dist/index.js"] };
const CLOSING = "Retries work and the test passes. Still to do: cap the delay at 30 seconds.";

let root: string;
let home: string;
let repo: string;
const originalEnv = { ...process.env };
const CLEARED_ENV = ["CODEX_HOME", "COPILOT_HOME", "MEMBRAL_API_KEY", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"];
const CHANGED_ENV = ["HOME", "PATH", ...CLEARED_ENV];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "membral-local-note-")));
  home = join(root, "home");
  repo = join(root, "codehub");
  await mkdir(home);
  await mkdir(repo);
  git(repo, "init", "-q");
  process.env.HOME = home;
  // Nothing on PATH, so whether Codex counts as installed is up to the test's own ~/.codex.
  process.env.PATH = join(root, "no-bin");
  for (const name of CLEARED_ENV) delete process.env[name];
});

afterEach(async () => {
  vi.restoreAllMocks();
  // One by one: replacing process.env as a whole cuts off os.homedir(), which reads the real $HOME.
  for (const name of CHANGED_ENV) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
  await rm(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd,
    env: { ...originalEnv, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
}

async function claudeSession(
  id: string,
  cwd: string,
  request: string,
  opts: { closing?: string; daysAgo?: number } = {},
): Promise<void> {
  const at = new Date(Date.now() - (opts.daysAgo ?? 0) * 86_400_000 - 3_600_000);
  const base = { sessionId: id, cwd, timestamp: at.toISOString(), version: "2.1.0", userType: "external" };
  const lines = [
    { ...base, type: "user", uuid: `${id}-u`, message: { role: "user", content: request } },
    {
      ...base,
      type: "assistant",
      uuid: `${id}-a`,
      parentUuid: `${id}-u`,
      message: {
        id: `m-${id}`,
        role: "assistant",
        model: "claude-sonnet-5-6",
        content: [{ type: "text", text: opts.closing ?? CLOSING }],
      },
    },
  ];
  const dir = join(home, ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  await writeFile(path, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  await utimes(path, at, at);
}

describe("readLocalNote", () => {
  it("covers this repo's sessions, from any of its worktrees, and no other project's", async () => {
    git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    const worktree = join(root, "elsewhere");
    git(repo, "worktree", "add", "-q", worktree);
    // Same folder prefix as the repo: only the working-directory check can tell it apart.
    const sibling = `${repo}-other`;
    await mkdir(sibling);
    git(sibling, "init", "-q");
    await claudeSession("a", repo, "from the main checkout");
    await claudeSession("b", worktree, "from the worktree");
    await claudeSession("c", sibling, "from another project");

    const note = await readLocalNote({ cwd: worktree });
    expect(note?.sessions.map((s) => s.sourceSessionId).sort()).toEqual(["a", "b"]);
    expect(note?.text).not.toContain("from another project");
  });

  it("leaves out the session asking and anything older than two weeks", async () => {
    await claudeSession("current", repo, "the session asking");
    await claudeSession("old", repo, "too old", { daysAgo: 20 });
    expect(await readLocalNote({ cwd: repo, currentSessionId: "current" })).toBeNull();
  });

  it("does not repeat a secret from the conversation", async () => {
    const secret = `ghp_${"a1B2".repeat(9)}`;
    await claudeSession("a", repo, `use ${secret}`, { closing: `Stored ${secret} in the vault.` });
    const note = await readLocalNote({ cwd: repo });
    expect(note?.text).toContain("in the vault");
    expect(note?.text).not.toContain(secret);
  });

  it("leaves out a project the user excluded from Membral, which can still be picked by hand", async () => {
    await claudeSession("aaaaaaaa-1", repo, "private work");
    await mkdir(join(home, ".membral"));
    const harnesses = { "claude-code": { projects: [{ path: repo, enabled: false }] } };
    await writeFile(join(home, ".membral", "sync.json"), JSON.stringify({ version: 1, harnesses }));
    expect(await readLocalNote({ cwd: repo })).toBeNull();
    expect((await readPickedNotes({ cwd: repo }, "aaaaaaaa"))[0].text).toContain("private work");
  });

  it("reaches no auth, upload or network module", () => {
    const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const loadedAtRuntime = readFileSync(file, "utf8").replace(/^import type [^;]*;/gm, "");
      for (const m of loadedAtRuntime.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
        if (m[1].startsWith(".")) walk(resolve(dirname(file), m[1].replace(/\.js$/, ".ts")));
        else seen.add(m[1]);
      }
    };
    walk(join(src, "local-note.ts"));
    expect(seen).toContain(join(src, "profile-reader.ts"));
    for (const name of ["credentials", "code-session-upload", "lib/api-client", "device-auth", "cli-config"]) {
      expect(seen).not.toContain(join(src, `${name}.ts`));
    }
    for (const builtin of ["node:http", "node:https", "node:net", "node:tls", "node:dgram"]) {
      expect(seen).not.toContain(builtin);
    }
  });
});

describe("session start hands over the local note", () => {
  async function start(source: string, over: Parameters<typeof preambleHook>[0] = {}): Promise<string> {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stdin = Readable.from([JSON.stringify({ session_id: "new", cwd: repo, source })]);
    await preambleHook({ apiKey: "", stdin, ...over });
    const out = write.mock.calls.map((c) => String(c[0])).join("");
    write.mockRestore();
    return out ? JSON.parse(out).hookSpecificOutput.additionalContext : "";
  }
  const respond = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const answer = { lines: ["a server line"], recall_token: "t", open_blockers: [] };

  beforeEach(() => claudeSession("before", repo, "add retries to the client"));

  it("to a new or cleared session with no server set up", async () => {
    expect(await start("startup")).toContain("add retries to the client");
    expect(await start("clear")).toContain(CLOSING);
  });

  it("but not to a resumed or compacted one, which still holds its conversation", async () => {
    expect(await start("resume")).toBe("");
    expect(await start("compact")).toBe("");
  });

  it("when the server fails or has no handoff, and never over the server's own", async () => {
    expect(await start("startup", { apiKey: "k", fetchImpl: respond({}, 401) })).toContain(CLOSING);
    const both = await start("startup", { apiKey: "k", fetchImpl: respond(answer) });
    expect(both).toContain(CLOSING);
    expect(both).toContain("a server line");
    const own = await start("startup", { apiKey: "k", fetchImpl: respond({ ...answer, handoff_text: "server note" }) });
    expect(own).toContain("server note");
    expect(own).not.toContain(CLOSING);
  });
});

describe("membral note", () => {
  const run = (...args: string[]) => runWith(CLI, ...args);
  async function runWith(cliInvocation: CliInvocation, ...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runNote(args, {
      cwd: repo,
      cliInvocation,
      log: (l) => out.push(l),
      error: (l) => err.push(l),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  const settings = () => join(home, ".claude", "settings.json");
  const codexHooks = () => join(home, ".codex", "hooks.json");
  const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));

  it("prints the note, or says there is none", async () => {
    expect((await run()).code).toBe(1);
    await claudeSession("a", repo, "add retries to the client");
    const { code, out } = await run();
    expect(code).toBe(0);
    expect(out).toContain("add retries to the client");
  });

  describe("picking one session", () => {
    beforeEach(async () => {
      await claudeSession("aaaaaaaa-1", repo, "add retries to the client", { closing: "Retries are in." });
      await claudeSession("bbbbbbbb-1", repo, "rename the parser", { closing: "The parser is renamed.", daysAgo: 20 });
    });

    it("--list shows this repo's sessions, newest first, without the one asking", async () => {
      process.env.CLAUDE_CODE_SESSION_ID = "cccccccc-1";
      await claudeSession("cccccccc-1", repo, "the session asking");
      const { code, out } = await run("--list");
      expect(code).toBe(0);
      expect(out.match(/^\w{8}(?= )/gm)).toEqual(["aaaaaaaa", "bbbbbbbb"]);
      expect(out).toContain("rename the parser");
    });

    it("an id prints that session's note and no other's", async () => {
      const { code, out } = await run("bbbbbbbb");
      expect(code).toBe(0);
      expect(out).toContain("picked by the user");
      expect(out).toContain("The parser is renamed.");
      expect(out).not.toContain("retries");
    });

    it("--list makes ids long enough to tell apart, and a shorter one is refused", async () => {
      await claudeSession("aaaaaaaa-2", repo, "add a cache");
      expect((await run("--list")).out).toMatch(/^aaaaaaaa-1 /m);
      const { code, out, err } = await run("aaaaaaaa");
      expect(code).toBe(1);
      expect(out).toBe("");
      expect(err).toContain("aaaaaaaa-2");
    });

    it("fails on an id that is not in this repo, and on two choices at once", async () => {
      expect((await run("dddddddd")).code).toBe(1);
      expect((await run("aaaaaaaa", "--on")).code).toBe(1);
      expect((await run("--on", "--off")).code).toBe(1);
    });
  });

  it("--ask adds the command and takes the hook out; --off takes the command out too", async () => {
    await mkdir(join(home, ".claude"));
    await mkdir(join(home, ".codex"));
    expect((await run("--on")).code).toBe(0);
    for (const path of [claudeNoteSkillPath(), codexNoteSkillPath()]) {
      expect(await readFile(path, "utf8")).toContain('"/opt/membral/cli/dist/index.js" note --list');
    }

    expect((await run("--ask")).code).toBe(0);
    for (const path of [settings(), codexHooks()]) expect(await readFile(path, "utf8")).not.toContain("preamble");
    expect(existsSync(claudeNoteSkillPath())).toBe(true);
    expect(existsSync(codexNoteSkillPath())).toBe(true);

    expect((await run("--off")).code).toBe(0);
    expect(existsSync(dirname(claudeNoteSkillPath()))).toBe(false);
    expect(existsSync(dirname(codexNoteSkillPath()))).toBe(false);
  });

  it("never replaces or removes a skill of the same name that someone else wrote", async () => {
    await mkdir(dirname(claudeNoteSkillPath()), { recursive: true });
    await writeFile(claudeNoteSkillPath(), "my own");
    expect((await run("--ask")).code).toBe(1);
    await run("--off");
    expect(await readFile(claudeNoteSkillPath(), "utf8")).toBe("my own");
  });

  it("--on then --off leaves both agents' settings as they were", async () => {
    const mine = { hooks: [{ type: "command", command: "echo mine" }] };
    const before = { theme: "dark", hooks: { SessionStart: [mine] } };
    for (const path of [settings(), codexHooks()]) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(before));
    }

    expect((await run("--on")).code).toBe(0);
    for (const path of [settings(), codexHooks()]) {
      const groups = (await json(path)).hooks.SessionStart;
      expect(groups[0]).toEqual(mine);
      expect(groups[1].hooks[0].command).toContain("preamble --hook");
    }

    expect((await run("--off")).code).toBe(0);
    expect(await json(settings())).toEqual(before);
    expect(await json(codexHooks())).toEqual(before);
  });

  it("--on fails when neither agent is installed, and writes nothing", async () => {
    expect((await run("--on")).code).toBe(1);
    await expect(readFile(settings(), "utf8")).rejects.toThrow();
    await expect(readFile(codexHooks(), "utf8")).rejects.toThrow();
  });

  it("--on says when the hook could not be pinned to an absolute path", async () => {
    await mkdir(join(home, ".codex"));
    const { code, err } = await runWith({ argv: ["membral"], fallbackWarning: "install it globally" }, "--on");
    expect(code).toBe(0);
    expect(err).toContain("install it globally");
  });

  it("--on leaves a settings file it can't read alone and says so", async () => {
    await mkdir(dirname(settings()), { recursive: true });
    await writeFile(settings(), "{ not json");
    const { code, err } = await run("--on");
    expect(code).toBe(1);
    expect(err).toContain("left it untouched");
    expect(await readFile(settings(), "utf8")).toBe("{ not json");
  });
});
