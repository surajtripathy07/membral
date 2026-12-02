// Line-at-a-time counters for one Claude Code transcript: the numbers `membral profile` keeps
// (time span, model, cwd, prompts, turns, tool calls, files touched, token usage), worked out
// without building turns, redacting text, hashing the file or deriving forge actions.
//
// It must count exactly what parseTranscript in claude-code.ts would put in a RawCodeSession, so
// every rule here mirrors one there. A test runs both over the same transcripts and compares, so a
// change to parseTranscript's counting that is not made here fails that test.

import { addCost, type CostEstimate, NO_COST, usageCost } from "../profile/pricing.js";
import {
  addUsage,
  type CCContentBlock,
  type CCEvent,
  COMMAND_CAVEAT,
  CONTINUATION_SUMMARY,
  FILE_PATH_TOOLS,
  META_PREFIXES,
  SHELL_OUTPUT,
  SLASH_MESSAGE,
  SYNTHETIC_MODEL,
} from "./claude-code.js";
import { parseSlashCommandMessage } from "./forge-actions.js";
import type { RawUsage } from "./types.js";

export interface TranscriptCounts {
  /** Earliest event timestamp, "" when none. */
  startedAt: string;
  /** Latest event timestamp, "" when none. */
  endedAt: string;
  /** The last non-synthetic assistant model. */
  model?: string;
  /** The last working directory an event recorded. */
  cwd?: string;
  /** Every turn parseTranscript would emit, of any role or kind. */
  turns: number;
  /** User prose turns the owner wrote (no compaction summaries, shell output or caveats). */
  userPrompts: number;
  assistantTurns: number;
  toolCalls: number;
  filesTouched: string[];
  usage?: RawUsage;
}

export class ClaudeCodeTranscriptCounter {
  private readonly keepSidechain: boolean;
  private startedAt = "";
  private endedAt = "";
  private model: string | undefined;
  private cwd: string | undefined;
  private turns = 0;
  private userPrompts = 0;
  private assistantTurns = 0;
  private toolCalls = 0;
  private readonly files = new Set<string>();
  private usage: RawUsage | undefined;
  private readonly usageCounted = new Set<string>();
  private costSoFar: CostEstimate = NO_COST;
  private currentMessageId: string | undefined;
  private pendingKind: "prose" | "thinking" | undefined;
  private pendingParts = 0;
  private pendingHasText = false;
  /**
   * A `null` line makes parseTranscript throw. In a sub-agent transcript it also makes the parent's
   * parse() throw (its sub-agent summary reads every line), which skips the parent, not only its
   * children; the reader checks this flag to do the same.
   */
  sawNullEvent = false;

  /** `keepSidechain` as in parseTranscript: false for a main transcript, true for a sub-agent's own file. */
  constructor(opts: { keepSidechain: boolean }) {
    this.keepSidechain = opts.keepSidechain;
  }

  /** Feeds one line, without its "\n". Throws where parseTranscript would throw for the whole file. */
  line(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let event: CCEvent;
    try {
      event = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (event === null) this.sawNullEvent = true;
    if (event.isSidechain === true && !this.keepSidechain) return;

    if (typeof event.cwd === "string" && event.cwd) this.cwd = event.cwd;
    const ts = event.timestamp;
    if (typeof ts === "string" && ts) {
      if (!this.startedAt || ts < this.startedAt) this.startedAt = ts;
      if (!this.endedAt || ts > this.endedAt) this.endedAt = ts;
    }

    if (event.type === "assistant") {
      const message = event.message;
      if (!message) return;
      if (typeof message.model === "string" && message.model && message.model !== SYNTHETIC_MODEL) {
        this.model = message.model;
      }
      if (!message.id || !this.usageCounted.has(message.id)) {
        this.usage = addUsage(this.usage, message.usage);
        this.addCost(message.usage);
        if (message.id) this.usageCounted.add(message.id);
      }
      if (message.id !== this.currentMessageId) {
        this.flush();
        this.currentMessageId = message.id;
      }
      const blocks: CCContentBlock[] = Array.isArray(message.content)
        ? message.content
        : typeof message.content === "string"
          ? [{ type: "text", text: message.content }]
          : [];
      for (const block of blocks) {
        if (block.type === "text" || block.type === "thinking") {
          const kind = block.type === "text" ? "prose" : "thinking";
          const text = block.type === "text" ? block.text : block.thinking;
          if (kind !== this.pendingKind) {
            this.flush();
            this.pendingKind = kind;
          }
          if (typeof text === "string" && text.length > 0) {
            this.pendingParts++;
            // parseTranscript keeps a merged turn only when its joined text is not blank after trim().
            if (!this.pendingHasText && /\S/.test(text)) this.pendingHasText = true;
          }
        } else if (block.type === "tool_use") {
          this.flush();
          const toolName = typeof block.name === "string" && block.name ? block.name : "unknown";
          this.toolCalls++;
          this.turns++;
          this.assistantTurns++;
          if (FILE_PATH_TOOLS.has(toolName)) {
            const fp = block.input?.file_path;
            if (typeof fp === "string" && fp) this.files.add(fp);
          }
        }
      }
      return;
    }

    if (event.type === "user") {
      this.flush();
      this.currentMessageId = undefined;
      const content = event.message?.content;
      if (typeof content === "string") {
        if (event.isMeta === true) return;
        if (SLASH_MESSAGE.test(content)) {
          if (parseSlashCommandMessage(content)) {
            this.turns++;
            this.userPrompts++;
          }
          return;
        }
        if (META_PREFIXES.some((prefix) => content.startsWith(prefix))) return;
        const nonOwner =
          event.isCompactSummary === true ||
          CONTINUATION_SUMMARY.test(content) ||
          SHELL_OUTPUT.test(content) ||
          COMMAND_CAVEAT.test(content);
        this.turns++;
        if (!nonOwner) this.userPrompts++;
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === "tool_result") this.turns++;
        }
      }
    }
  }

  finish(): TranscriptCounts {
    this.flush();
    return {
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      model: this.model,
      cwd: this.cwd,
      turns: this.turns,
      userPrompts: this.userPrompts,
      assistantTurns: this.assistantTurns,
      toolCalls: this.toolCalls,
      filesTouched: [...this.files],
      usage: this.usage,
    };
  }

  /**
   * The counted usage at API list prices, each request priced on its own model, speed and region. Kept out of
   * finish() so its counts stay the ones parseTranscript gives.
   */
  cost(): CostEstimate {
    return this.costSoFar;
  }

  private addCost(usage: Parameters<typeof addUsage>[1]): void {
    const one = addUsage(undefined, usage);
    if (!one) return;
    // A synthetic message carries no model of its own; its usage, if any, belongs to the model in use.
    this.costSoFar = addCost(
      this.costSoFar,
      usageCost(this.model, one, { speed: usage?.speed, inferenceGeo: usage?.inference_geo }),
    );
  }

  private flush(): void {
    if (this.pendingKind && this.pendingParts > 0 && this.pendingHasText) {
      this.turns++;
      this.assistantTurns++;
    }
    this.pendingKind = undefined;
    this.pendingParts = 0;
    this.pendingHasText = false;
  }
}
