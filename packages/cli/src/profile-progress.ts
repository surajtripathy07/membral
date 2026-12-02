// Progress lines for `membral profile` on stderr, so a long read of a large log history never looks
// hung and stdout stays the page summary (or pure JSON with --json). On a terminal the running line
// is rewritten in place; piped or logged, it prints at most every 10% or 30 seconds (ProgressEmitter).
import { homedir } from "node:os";
import { formatElapsed, ProgressEmitter } from "./import-progress.js";
import type { ReadProgress } from "./profile-reader.js";

export interface ProgressOut {
  isTTY: boolean;
  /** The terminal's width, read at each redraw. A line rewritten in place must fit it, or each redraw leaves a row behind. */
  columns?: number;
  write: (chunk: string) => void;
}

/** How often the in-place line is redrawn on a terminal. */
const REDRAW_MS = 100;

const count = (n: number) => n.toLocaleString("en-US");

/** "4.2 GB", "310 MB", "12 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1e3))} KB`;
}

/** The root as the user would type it: ~/.claude/projects rather than the full home path. */
export function displayPath(path: string, home = homedir()): string {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
}

function plural(n: number, one: string, many: string): string {
  return `${count(n)} ${n === 1 ? one : many}`;
}

/** What each harness added, as the last line of its read. */
export function countedLine(harness: string, topLevel: number, subAgents: number, elapsedMs: number): string {
  const subs = subAgents > 0 ? ` and ${plural(subAgents, "sub-agent", "sub-agents")}` : "";
  return `Counted ${plural(topLevel, "session", "sessions")}${subs} from ${harness} in ${formatElapsed(elapsedMs)}.`;
}

export function foundLine(info: { sessions: number; bytes: number; leftOutByDate: number }): string {
  if (info.sessions === 0) {
    return `All ${plural(info.leftOutByDate, "Claude Code session is", "Claude Code sessions are")} older than the window, so none needs reading.`;
  }
  const found = `Found ${plural(info.sessions, "Claude Code session", "Claude Code sessions")} (${formatBytes(info.bytes)}) to read`;
  if (info.leftOutByDate === 0) return `${found}.`;
  return `${found}; ${count(info.leftOutByDate)} older ${info.leftOutByDate === 1 ? "one is" : "ones are"} outside the window.`;
}

export function claudeReadLine(
  done: { sessions: number; bytes: number },
  total: { sessions: number; bytes: number },
  elapsedMs: number,
): string {
  const pct = percent(done, total);
  return [
    `Reading Claude Code logs: ${pct}%`,
    `${count(done.sessions)} of ${count(total.sessions)} sessions`,
    `${formatBytes(done.bytes)} of ${formatBytes(total.bytes)}`,
    formatElapsed(elapsedMs),
  ].join(" · ");
}

/** Cuts a line to fit `columns`, so `\r` can return to its start; a line that wraps can't be rewritten in place. */
export function fitWidth(line: string, columns: number | undefined): string {
  if (!columns || columns < 2 || line.length < columns) return line;
  return `${line.slice(0, columns - 2)}…`;
}

function percent(done: { sessions: number; bytes: number }, total: { sessions: number; bytes: number }): number {
  const ratio = total.bytes > 0 ? done.bytes / total.bytes : total.sessions > 0 ? done.sessions / total.sessions : 1;
  // 100% only once every session is done: bytes can reach the total while the last file is still being counted.
  const pct = Math.floor(Math.min(1, ratio) * 100);
  return done.sessions < total.sessions ? Math.min(99, pct) : 100;
}

/** Renders the reader's progress events as stderr lines. `note` prints a line between progress updates, such as a warning. */
export class ProfileProgress implements ReadProgress {
  private readonly out: ProgressOut;
  private readonly now: () => number;
  private emitter: ProgressEmitter;
  private phaseStart: number;
  private lastDraw = Number.NEGATIVE_INFINITY;
  private total = { sessions: 0, bytes: 0 };

  constructor(out: ProgressOut, now: () => number = () => Date.now()) {
    this.out = out;
    this.now = now;
    this.phaseStart = now();
    this.emitter = this.newEmitter();
  }

  /** Redraws the running line, cut to the terminal's width. */
  private draw(line: string, pct?: number): void {
    this.emitter.update(this.out.isTTY ? fitWidth(line, this.out.columns) : line, pct);
  }

  /** One per phase: the piped-output throttle remembers the last percentage, which must not carry into opencode's. */
  private newEmitter(): ProgressEmitter {
    return new ProgressEmitter({
      isTTY: this.out.isTTY,
      write: this.out.write,
      log: (line) => this.out.write(`${line}\n`),
      now: this.now,
    });
  }

  /** A whole line that stays: ends any in-place line first. */
  note(line: string): void {
    this.endLine();
    this.out.write(`${line}\n`);
  }

  /** Ends the in-place line on a terminal, so a line written elsewhere (a warning) starts clean. */
  endLine(): void {
    this.emitter.finish();
  }

  looking(root: string): void {
    this.phaseStart = this.now();
    this.note(`Looking for Claude Code logs in ${displayPath(root)}…`);
  }

  claudeFound(info: { sessions: number; bytes: number; leftOutByDate: number }): void {
    this.total = { sessions: info.sessions, bytes: info.bytes };
    if (info.sessions > 0 || info.leftOutByDate > 0) this.note(foundLine(info));
  }

  claudeRead(done: { sessions: number; bytes: number }): void {
    if (this.total.sessions === 0) return;
    const at = this.now();
    const finished = done.sessions >= this.total.sessions;
    if (this.out.isTTY && !finished && at - this.lastDraw < REDRAW_MS) return;
    this.lastDraw = at;
    this.draw(claudeReadLine(done, this.total, at - this.phaseStart), percent(done, this.total));
  }

  opencodeRead(info: { sessions: number }): void {
    const at = this.now();
    if (info.sessions === 1) {
      this.endLine();
      this.emitter = this.newEmitter();
      this.phaseStart = at;
      this.lastDraw = Number.NEGATIVE_INFINITY;
    }
    if (this.out.isTTY && at - this.lastDraw < REDRAW_MS) return;
    this.lastDraw = at;
    this.draw(`Reading opencode sessions: ${count(info.sessions)} · ${formatElapsed(at - this.phaseStart)}`);
  }

  done(info: { harness: "claude-code" | "opencode"; topLevel: number; subAgents: number }): void {
    if (info.harness === "claude-code" && this.total.sessions === 0) return;
    const name = info.harness === "claude-code" ? "Claude Code" : "opencode";
    this.note(countedLine(name, info.topLevel, info.subAgents, this.now() - this.phaseStart));
  }
}
