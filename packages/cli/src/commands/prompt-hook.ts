import { HELP } from "../help.js";
import type { Command } from "./types.js";

export const promptHookCommand: Command = {
  name: "prompt-hook",
  // Kept as a no-op: settings.json written by an older setup still runs it on every prompt until the next
  // `membral setup`, and an unknown command would show an error each time.
  async run() {
    process.exit(0);
  },
  help: HELP["prompt-hook"],
};
