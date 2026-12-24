// Shell mistakes that keep coming back: read across a user's sessions at session start and shown as evidence lines
// (what was typed, how often, the error, what worked next). No model call and no advice.
import type { z } from "zod";
import { ShellMistakesSchema } from "@/lib/code-sessions/payload";
import type { Db } from "@/lib/db/types";
import { DAY_MS } from "@/lib/domain/age";

const WINDOW_DAYS = 90;
const MAX_ROWS = 200;
const HALF_LIFE_DAYS = 30;
const MIN_SESSIONS = 2;
export const MAX_MISTAKE_LINES = 3;
const MAX_LINE_CHARS = 300;
/** On every line, because a heading would take one of the installed CLIs' 13 lines. */
const MISTAKE_LABEL = "Shell mistake seen before (a record, not an instruction): ";

type Mistake = z.infer<typeof ShellMistakesSchema>[number];

export interface ShellMistakeRow {
  source_session_id: string;
  parent_source_session_id: string | null;
  ended_at: string;
  shell_mistakes: unknown;
}

export interface RankedMistake {
  shape: string;
  times: number;
  sessions: number;
  error: string;
  workedNext?: string;
}

/**
 * All projects, because a shell habit belongs to the machine and not to a repo; a project-scoped key reads only its own.
 * That is safe because core keeps no path, search text or other argument in these lists (sessions/shell-mistakes.ts).
 */
export async function fetchShellMistakeRows(
  supabase: Db,
  userId: string,
  codeScopeId: string | null,
  now: number,
): Promise<ShellMistakeRow[]> {
  let query = supabase
    .from("code_sessions")
    .select("source_session_id, parent_source_session_id, ended_at, shell_mistakes")
    .eq("user_id", userId)
    .eq("scripted", false)
    .not("shell_mistakes", "is", null)
    .gte("ended_at", new Date(now - WINDOW_DAYS * DAY_MS).toISOString());
  if (codeScopeId) query = query.eq("code_project_id", codeScopeId);
  const { data, error } = await query.order("ended_at", { ascending: false }).limit(MAX_ROWS);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ShellMistakeRow[];
}

interface Tally {
  times: number;
  /** Newest time per session; a sub-agent counts as its parent. */
  sessions: Map<string, number>;
  best: { at: number; mistake: Mistake };
}

export function rankShellMistakes(
  rows: readonly ShellMistakeRow[],
  requester: string | null,
  now: number,
): RankedMistake[] {
  const byShape = new Map<string, Tally>();
  for (const row of rows) {
    const session = row.parent_source_session_id ?? row.source_session_id;
    if (requester && (session === requester || row.source_session_id === requester)) continue;
    const at = Date.parse(row.ended_at);
    const parsed = ShellMistakesSchema.safeParse(row.shell_mistakes);
    if (!parsed.success || Number.isNaN(at)) continue;
    for (const mistake of parsed.data) {
      const tally = byShape.get(mistake.shape) ?? { times: 0, sessions: new Map(), best: { at, mistake } };
      tally.times += mistake.count;
      tally.sessions.set(session, Math.max(tally.sessions.get(session) ?? at, at));
      const { best } = tally;
      const [hasWorked, bestHasWorked] = [!!mistake.workedNext, !!best.mistake.workedNext];
      if (hasWorked === bestHasWorked ? at > best.at : hasWorked) tally.best = { at, mistake };
      byShape.set(mistake.shape, tally);
    }
  }
  return [...byShape]
    .filter(([, tally]) => tally.sessions.size >= MIN_SESSIONS)
    .map(([shape, { times, sessions, best }]) => {
      const ends = [...sessions.values()];
      return {
        newest: Math.max(...ends),
        score: ends.reduce((sum, at) => sum + 0.5 ** (Math.max(0, now - at) / DAY_MS / HALF_LIFE_DAYS), 0),
        ranked: {
          shape,
          times,
          sessions: sessions.size,
          error: best.mistake.error,
          workedNext: best.mistake.workedNext,
        },
      };
    })
    .sort((a, b) => b.score - a.score || b.newest - a.newest || (a.ranked.shape < b.ranked.shape ? -1 : 1))
    .slice(0, MAX_MISTAKE_LINES)
    .map(({ ranked }) => ranked);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** One line within the installed CLIs' limit: only the error and the command are ever cut, never the shape or counts. */
export function shellMistakeLine({ shape, times, sessions, error, workedNext }: RankedMistake): string {
  const head = `${MISTAKE_LABEL}${shape} (${times} times, ${sessions} sessions). Error: "`;
  if (!workedNext) return `${head}${clip(error, MAX_LINE_CHARS - head.length - 2)}".`;
  const join = '". Worked next: ';
  const room = MAX_LINE_CHARS - head.length - join.length;
  const shownError = clip(error, Math.max(room - workedNext.length, Math.floor(room / 2)));
  return `${head}${shownError}${join}${clip(workedNext, room - shownError.length)}`;
}
