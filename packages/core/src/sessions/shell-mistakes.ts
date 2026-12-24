// Shell mistakes: a Bash call whose output holds an error line that names a word of the command. Both halves are
// required, so a log file that prints somebody else's error records nothing. What is kept is shown in sessions of other
// projects, so it is built from the program, the flag and fixed words, never copied from the rest of the command.
// Pure and dependency-free.
import {
  ENV_ASSIGNMENT,
  nestedSegments,
  programAndArgs,
  shellWordSpans,
  shellWords,
  WRAPPERS,
} from "./forge-actions/shell.js";
import { redactCommandSecrets, redactPii } from "./redact.js";
import type { ShellMistake } from "./types.js";
import { MAX_SHELL_MISTAKE_EVIDENCE_CHARS, MAX_SHELL_MISTAKE_SHAPE_CHARS, MAX_SHELL_MISTAKES } from "./wire-limits.js";

/** `(eval):1:`, `zsh:`, `bash: line 3:`, `/usr/bin/bash:`. */
const SHELL_PREFIX = String.raw`(?:\(eval\)|(?:/\S*/)?(?:zsh|bash|sh))(?::(?: ?line)? ?\d+)?: `;
const SHELL_ERROR = new RegExp(`^${SHELL_PREFIX}`);
const TOOL_ERROR = /^(?:\/\S*\/)?([\w.+-]+): /;
const NO_MATCHES = new RegExp(`^${SHELL_PREFIX}(no matches found: (.+))$`);
const NOT_FOUND_ZSH = new RegExp(`^${SHELL_PREFIX}(command not found: (\\S+))$`);
const NOT_FOUND_BASH = new RegExp(`^${SHELL_PREFIX}((\\S+): command not found)$`);
const EQUALS_NOT_FOUND = new RegExp(`^${SHELL_PREFIX}((=+) not found)$`);
const BAD_OPTION =
  /^((?:\/\S*\/)?([\w.+-]+): (?:illegal|invalid|unrecognized) option(?: --|:)? ?[`'"]?(-{0,2}[\w-]+)(?:=[^`'"]*)?[`'"]?)$/;

// Words a segment can start with that are not its program: `do grep …` runs grep.
const LEADING_KEYWORDS = /^(?:(?:do|then|else|elif|if|while|until|!|\{)\s+)+/;
/** `2>/dev/null`, `&>log`, `>log 2>&1`: an error line would not be in the output. */
const HIDES_STDERR = /(?:2|&)>>?\s*[^&\s]|>\s*[^&\s]\S*\s+2>&1/;
/** `*.ts`, `*.{ts,tsx}`: a file type says nothing about the project. Any other pattern can hold a name or a secret. */
const FILE_TYPE_GLOB = /^\*\.(?:[a-z0-9]{1,10}|\{[a-z0-9]{1,10}(?:,[a-z0-9]{1,10}){0,5}\})$/;
const PLAIN_PROGRAM = /^[\w.+-]+$/;

interface Word {
  text: string;
  raw: string;
  quoted: boolean;
}

interface Segment {
  text: string;
  program: string;
  /** The program and the wrappers before it (`sudo`, `time`), any of which can be the command that is missing. */
  commands: string[];
  words: Word[];
}

/** The shape this segment has for one kind of error, or null. The same test finds the mistake and checks a later call. */
type ShapeOf = (segment: Segment) => string | null;
/** The part of a later segment that types the same thing without the mistake, or null when it does not. */
type FixOf = (segment: Segment, shape: string) => string | null;

interface ErrorLine {
  text: string;
  shapeOf: ShapeOf;
  /** Absent when nothing in a later command would show that it is the correction and not an unrelated command. */
  fixOf?: FixOf;
}

function readSegments(command: string): Segment[] {
  return nestedSegments(command).flatMap((raw) => {
    const text = raw.replace(LEADING_KEYWORDS, "");
    const program = programAndArgs(shellWords(text))?.program ?? "";
    const words = shellWordSpans(text).map((w) => ({
      text: w.text,
      raw: text.slice(w.start, w.end),
      quoted: w.quoted,
    }));
    const wrappers: string[] = [];
    for (const { text: word } of words) {
      if (ENV_ASSIGNMENT.test(word)) continue;
      if (!WRAPPERS.has(word)) break;
      wrappers.push(word);
    }
    const commands = program ? [...wrappers, program] : wrappers;
    return commands.length > 0 ? [{ text, program, commands, words }] : [];
  });
}

/** Whether the shell would expand this word: `*?[` outside quotes and not escaped. */
function hasLiveGlob(raw: string): boolean {
  const live = raw.replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/gs, "");
  return /[*?[]/.test(live);
}

const isQuotedAnywhere = (raw: string) => /['"\\]/.test(raw);

/** `--include=` of `--include=*.ts`, `-g` of `-g*.ts`. */
const flagName = (text: string) => /^--?[A-Za-z][\w-]*=/.exec(text)?.[0] ?? /^-[A-Za-z]/.exec(text)?.[0];

/** `--include=GLOB`, `-gGLOB`. Null when the word is not a flag: its text would then be a path, not a habit. */
function globFlagShape(word: Word): string | null {
  if (word.quoted || !hasLiveGlob(word.raw)) return null;
  const name = flagName(word.text);
  return name ? `${name}GLOB` : null;
}

function globError(failedWord: string): string {
  const name = flagName(failedWord) ?? "";
  return `no matches found: ${FILE_TYPE_GLOB.test(failedWord.slice(name.length)) ? failedWord : `${name}GLOB`}`;
}

const quotedGlob: FixOf = ({ program, words }, shape) => {
  for (const { text, raw } of words) {
    const name = flagName(text);
    if (!name || `${program} ${name}GLOB` !== shape || !/[*?[]/.test(text) || hasLiveGlob(raw)) continue;
    const value = raw.replace(/['"\\]/g, "").slice(name.length);
    return `${program} ${FILE_TYPE_GLOB.test(value) ? raw : `${name}'GLOB'`}`;
  }
  return null;
};

function globShape(failedWord: string, command: Segment[]): ShapeOf {
  const flags = new Set<string>();
  for (const { program, words } of command)
    for (const word of words) {
      const flag = word.text === failedWord ? globFlagShape(word) : null;
      if (flag && program) flags.add(`${program} ${flag}`);
    }
  return ({ program, words }) => {
    for (const word of words) {
      const flag = globFlagShape(word);
      if (flag && flags.has(`${program} ${flag}`)) return `${program} ${flag}`;
    }
    return null;
  };
}

/** zsh reads `===` as "the path of the command `==`", so the error is one `=` shorter than the word. */
function equalsShape(missing: string): ShapeOf {
  const word = missing.length === 1 ? /^==$/ : /^={3,}$/;
  return ({ program, words }) =>
    program && words.some((w) => !isQuotedAnywhere(w.raw) && word.test(w.text))
      ? `${program} ${missing.length === 1 ? "==" : "==="}`
      : null;
}

const quotedEquals: FixOf = ({ program, words }, shape) => {
  for (const { text, raw, quoted } of words) {
    const signs = /^={2,}/.exec(text)?.[0];
    if (!quoted || !signs) continue;
    const sign = signs.length === 2 ? "==" : "===";
    if (`${program} ${sign}` !== shape) continue;
    return `${program} ${raw[0]}${sign}${text.length > signs.length ? " …" : ""}${raw[0]}`;
  }
  return null;
};

function missingCommandShape(name: string): ShapeOf {
  return ({ commands }) => (PLAIN_PROGRAM.test(name) && commands.includes(name) ? `command ${name} not found` : null);
}

function badOptionShape(program: string, option: string): ShapeOf {
  return (segment) => {
    if (segment.program !== program) return null;
    const flags = segment.words.filter((w) => !w.quoted && w.text.startsWith("-")).map((w) => w.text);
    if (option.startsWith("-") && option !== "-") {
      return flags.some((f) => f === option || f.startsWith(`${option}=`)) ? `${program} ${option}` : null;
    }
    if (option === "-") {
      // A BSD tool without long options reports `--format` as the option `-`.
      const long = flags.map((f) => /^--[A-Za-z][\w-]*/.exec(f)?.[0]).find(Boolean);
      return long ? `${program} ${long}` : null;
    }
    if (option.length !== 1) return flags.includes(`--${option}`) ? `${program} --${option}` : null;
    return flags.some((f) => /^-[A-Za-z0-9]+$/.test(f) && f.includes(option)) ? `${program} -${option}` : null;
  };
}

/** Without the program's path and the option's value: `gpg: unrecognized option '--pasphrase'`. */
const badOptionError = (text: string) => text.replace(/^\/\S*\//, "").replace(/=[^`'"]*(?=[`'"]?$)/, "");

function readErrorLine(line: string, command: Segment[]): ErrorLine | null {
  let m = NO_MATCHES.exec(line);
  if (m) return { text: globError(m[2]), shapeOf: globShape(m[2], command), fixOf: quotedGlob };
  m = NOT_FOUND_ZSH.exec(line) ?? NOT_FOUND_BASH.exec(line);
  if (m) return { text: m[1], shapeOf: missingCommandShape(m[2]) };
  m = EQUALS_NOT_FOUND.exec(line);
  if (m) return { text: m[1], shapeOf: equalsShape(m[2]), fixOf: quotedEquals };
  m = BAD_OPTION.exec(line);
  if (m) return { text: badOptionError(m[1]), shapeOf: badOptionShape(m[2], m[3]) };
  return null;
}

function readErrorLines(output: string, command: Segment[]): ErrorLine[] {
  if (!/not found|no matches found|option/.test(output)) return [];
  return output.split(/\r?\n/).flatMap((line) => {
    // Past this length it is data, not a shell's own message, and the patterns should not run over it.
    if (line.length > 2000) return [];
    return readErrorLine(line.trimEnd(), command) ?? [];
  });
}

/** Whether the output blames the shell or this program. A pipe or `|| true` hides the exit status but not this. */
function printsError(output: string, program: string): boolean {
  return output.split("\n").some((line) => {
    const start = line.slice(0, 300);
    return SHELL_ERROR.test(start) || TOOL_ERROR.exec(start)?.[1] === program;
  });
}

// Scrub before cutting: a secret cut in half no longer looks like one to the patterns.
function clean(text: string, max: number): string {
  const flat = redactPii(redactCommandSecrets(text))
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

interface Tracked {
  count: number;
  shapeOf: ShapeOf;
  newest: { turnIdx: number; error: string };
  /** Set until a later call shows the correction. */
  fixOf?: FixOf;
  worked?: { turnIdx: number; error: string; workedNext: string };
}

export interface ShellCall {
  toolName: string;
  input?: Record<string, unknown>;
  result?: string;
  isError?: boolean;
}

/**
 * Session-scoped: feed it every tool call whose result arrived, in order, then read `finish()`. Output is read whatever
 * the exit status, because `grep … | head` hides the failure. Never throws: a bad command must not fail an import.
 */
export function createShellMistakeCollector(): {
  observe(call: ShellCall, turnIdx: number): void;
  finish(): ShellMistake[];
} {
  const byShape = new Map<string, Tracked>();

  function noteWorked(segments: Segment[], output: string) {
    for (const [shape, seen] of byShape) {
      const { fixOf } = seen;
      if (!fixOf || segments.some((s) => seen.shapeOf(s) === shape)) continue;
      const next = segments.find((s) => !HIDES_STDERR.test(s.text) && fixOf(s, shape) !== null);
      const fix = next && fixOf(next, shape);
      if (!fix || printsError(output, next.program)) continue;
      seen.worked = { ...seen.newest, workedNext: clean(fix, MAX_SHELL_MISTAKE_EVIDENCE_CHARS) };
      seen.fixOf = undefined;
    }
  }

  function noteFailed(errors: ErrorLine[], segments: Segment[], turnIdx: number) {
    const inThisCall = new Set<string>();
    for (const { text, shapeOf, fixOf } of errors) {
      const segment = segments.find((s) => shapeOf(s) !== null);
      const shape = segment && shapeOf(segment);
      if (!segment || !shape || inThisCall.has(shape)) continue;
      // Length first: some redaction patterns take quadratic time on long text.
      if (shape.length > MAX_SHELL_MISTAKE_SHAPE_CHARS || clean(shape, shape.length) !== shape) continue;
      inThisCall.add(shape);
      const seen = byShape.get(shape);
      byShape.set(shape, {
        count: (seen?.count ?? 0) + 1,
        shapeOf,
        newest: { turnIdx, error: clean(text, MAX_SHELL_MISTAKE_EVIDENCE_CHARS) },
        fixOf,
        worked: seen?.worked,
      });
    }
  }

  return {
    observe(call, turnIdx) {
      try {
        if (call.toolName.toLowerCase() !== "bash") return;
        const command = call.input?.command;
        if (typeof command !== "string" || typeof call.result !== "string") return;
        const segments = readSegments(command);
        const errors = readErrorLines(call.result, segments);
        if (errors.length > 0) noteFailed(errors, segments, turnIdx);
        else if (!call.isError) noteWorked(segments, call.result);
      } catch {
        // Skip the call: the transcript itself still imports.
      }
    },
    finish() {
      return [...byShape]
        .map(([shape, { count, newest, worked }]) => ({ shape, count, ...(worked ?? newest) }))
        .sort((a, b) => b.count - a.count || b.turnIdx - a.turnIdx)
        .slice(0, MAX_SHELL_MISTAKES);
    },
  };
}
