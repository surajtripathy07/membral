// ~/.membral/config.json — machine-wide CLI choices, edited by hand and only
// read here. Today one key: `dogfood` (dogfood.ts, questionnaire.ts).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface CliConfig {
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
