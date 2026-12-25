// `membral note` — prints the handoff note a new session in this directory starts from, built from
// this machine's own session logs: no account, no server, no model call. `--list` and an id pick one
// earlier session instead. `--on`, `--ask` and `--off` set what Claude Code and Codex do with it.
import { describeSession, type RawCodeSession } from "@membral/core";
import { parseFlags } from "../args.js";
import { CODEX_APPROVE_HOOK_ACTION, detectCodex, installCodexHooks, removeCodexHooks } from "../codex-setup.js";
import { type CliInvocation, configureSessionStartHook, resolveCliInvocation } from "../configure.js";
import { detectTools } from "../detect.js";
import { HELP } from "../help.js";
import { defaultSettingsPath } from "../install-session-hook.js";
import { listSessions, NOTE_WINDOW_DAYS, PICK_WINDOW_DAYS, readLocalNote, readPickedNotes } from "../local-note.js";
import {
  claudeNoteSkillPath,
  codexNoteSkillPath,
  installNoteSkill,
  NOTE_SKILL_NAME,
  removeNoteSkill,
} from "../note-skill.js";
import type { Command } from "./types.js";

export interface NoteDeps {
  cwd?: string;
  log?: (line: string) => void;
  error?: (line: string) => void;
  /** Injected in tests; resolved from this process otherwise. */
  cliInvocation?: CliInvocation;
}

/** Nobody is waiting for a session to open here, so a slow disk gets longer than the hook allows. */
const PRINT_BUDGET_MS = 15_000;
const MIN_ID_CHARS = 8;

type Mode = "on" | "ask" | "off";

function modeResult(mode: Mode, command: string): string {
  if (mode === "off") return "off";
  const byItself = mode === "on" ? "every new session gets the note" : "nothing is added by itself";
  return `${byItself}; type ${command} to pick an earlier session`;
}

async function switchMode(mode: Mode, deps: Required<Pick<NoteDeps, "log" | "error">> & NoteDeps): Promise<number> {
  const { log, error } = deps;
  const hasClaude = (await detectTools()).some((t) => t.id === "claude-code" && t.detected);
  const hasCodex = await detectCodex();
  if (mode !== "off" && !hasClaude && !hasCodex) {
    error("Neither Claude Code nor Codex was found on this machine, so there is nothing to switch on.");
    return 1;
  }

  const cliInvocation = deps.cliInvocation ?? resolveCliInvocation();
  if (mode !== "off" && cliInvocation.fallbackWarning) error(cliInvocation.fallbackWarning);

  const setSkill = async (agent: string, path: string): Promise<boolean> => {
    try {
      if (mode === "off") await removeNoteSkill(path);
      else if (!(await installNoteSkill(path, cliInvocation))) {
        error(`${agent}: ${path} was not written by Membral, so it was left alone and the command was not added`);
        return false;
      }
      return true;
    } catch (err) {
      error(`${agent}: could not change ${path}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  let failed = false;
  if (hasClaude) {
    const hook = await configureSessionStartHook(defaultSettingsPath(), { remove: mode !== "on", cliInvocation });
    if (!hook.success) error(`Claude Code: ${hook.message}`);
    const ok = (await setSkill("Claude Code", claudeNoteSkillPath())) && hook.success;
    if (ok) log(`Claude Code: ${modeResult(mode, `/${NOTE_SKILL_NAME}`)}`);
    failed ||= !ok;
  }
  if (hasCodex) {
    const hook = await (mode === "on" ? installCodexHooks : removeCodexHooks)({ cliInvocation });
    if (hook.warning) error(`Codex: ${hook.warning}`);
    const ok = (await setSkill("Codex", codexNoteSkillPath())) && hook.outcome !== "skipped";
    if (ok) log(`Codex: ${modeResult(mode, `$${NOTE_SKILL_NAME}`)}`);
    if (ok && mode === "on" && hook.outcome !== "unchanged") log(`  ${CODEX_APPROVE_HOOK_ACTION}`);
    failed ||= !ok;
  }
  if (mode !== "on" && !failed) {
    log("`membral setup` uses the same session-start hook; run it again to put that back.");
  }
  return failed ? 1 : 0;
}

/** Long enough to tell the listed sessions apart: some agents' ids start with the time. */
function shortIds(sessions: RawCodeSession[]): string[] {
  const ids = sessions.map((s) => s.sourceSessionId);
  let length = MIN_ID_CHARS;
  while (length < 64 && new Set(ids.map((id) => id.slice(0, length))).size < new Set(ids).size) length++;
  return ids.map((id) => id.slice(0, length));
}

function printSessions(sessions: RawCodeSession[], log: (line: string) => void): void {
  const now = new Date();
  const ids = shortIds(sessions);
  for (const [i, session] of sessions.entries()) {
    const [heading, ...rest] = describeSession(session, now).split("\n");
    log([`${ids[i]}  ${heading}`, ...rest.map((l) => `${" ".repeat(ids[i].length)}  ${l}`)].join("\n"));
  }
}

export async function runNote(rest: string[], deps: NoteDeps = {}): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const flags = parseFlags(rest);
  const modes = (["on", "ask", "off"] as const).filter((m) => flags[m] !== undefined);
  const list = flags.list !== undefined;
  const id = rest.find((arg) => !arg.startsWith("-"));
  if (modes.length + Number(list) + Number(id !== undefined) > 1) {
    error("Use one of --on, --ask, --off, --list or a session id at a time.");
    return 1;
  }
  if (modes[0]) return switchMode(modes[0], { ...deps, log, error });

  const where = {
    cwd: deps.cwd ?? process.cwd(),
    budgetMs: PRINT_BUDGET_MS,
    // Set by the agent when it runs this command itself.
    currentSessionId: process.env.CLAUDE_CODE_SESSION_ID ?? process.env.CODEX_THREAD_ID,
  };
  if (list) {
    const sessions = await listSessions(where);
    if (sessions.length === 0) {
      error(`No coding-agent session in this directory's repo in the last ${PICK_WINDOW_DAYS} days.`);
      return 1;
    }
    printSessions(sessions, log);
    return 0;
  }
  if (id !== undefined) {
    const notes = await readPickedNotes(where, id);
    if (notes.length === 1) {
      log(notes[0].text);
      return 0;
    }
    error(
      notes.length === 0
        ? `No session in this directory's repo in the last ${PICK_WINDOW_DAYS} days has an id starting "${id}". \`membral note --list\` shows them.`
        : `More than one session's id starts "${id}". Type more of it:`,
    );
    for (const { sessions } of notes) error(`  ${sessions[0].sourceSessionId}`);
    return 1;
  }

  const note = await readLocalNote(where);
  if (!note) {
    error(
      `No coding-agent session in this directory's repo in the last ${NOTE_WINDOW_DAYS} days, so there is no note.`,
    );
    return 1;
  }
  log(note.text);
  return 0;
}

export const noteCommand: Command = {
  name: "note",
  async run(rest) {
    const code = await runNote(rest);
    if (code !== 0) process.exitCode = code;
  },
  help: HELP.note,
};
