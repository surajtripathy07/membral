// ~/.membral/config.json — machine-wide CLI choices that later commands must
// honour, in the same per-file style as sync.json. Today one key:
//   prompt_recall: true — `membral setup --prompt-recall` turned the Claude
//   Code UserPromptSubmit recall hook on; every later `membral setup` and
//   `membral install-session-hook` keeps it on until `--no-prompt-recall`
//   turns it off again (docs/design/prompt-time-recall.md §4).
// A missing key means the default: OFF. Prompt recall is opt-in because the
// served-record influence check showed the session-start handoff and
// preamble being used while per-prompt injections almost never were.
// Unknown keys are kept on write.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface CliConfig {
  prompt_recall?: boolean;
  [key: string]: unknown;
}

export function defaultCliConfigPath(): string {
  return join(homedir(), ".membral", "config.json");
}

/** Missing, unreadable or corrupt file -> {} (defaults). Never throws. */
export function loadCliConfig(path: string = defaultCliConfigPath()): CliConfig {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as CliConfig) : {};
  } catch {
    return {};
  }
}

export function saveCliConfig(config: CliConfig, path: string = defaultCliConfigPath()): void {
  mkdirSync(dirname(path), { recursive: true });
  // Atomic (tmp file in the same directory + rename), same convention as sweep.ts's writeSweepState.
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, path);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // nothing to clean up
    }
    throw err;
  }
}

/** Prompt recall is off unless the user turned it on (`membral setup --prompt-recall`). */
export function promptRecallEnabled(path: string = defaultCliConfigPath()): boolean {
  return loadCliConfig(path).prompt_recall === true;
}

/**
 * Record an explicit choice (`--prompt-recall` / `--no-prompt-recall`).
 * Best effort: a write failure is reported to the caller as false, never thrown.
 */
export function setPromptRecall(enabled: boolean, path: string = defaultCliConfigPath()): boolean {
  try {
    const config = loadCliConfig(path);
    if (enabled) config.prompt_recall = true;
    else delete config.prompt_recall;
    saveCliConfig(config, path);
    return true;
  } catch {
    return false;
  }
}
