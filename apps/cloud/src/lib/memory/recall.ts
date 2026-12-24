// `memory_recall` (docs/design/memory-v1.md §4): recall BY REPO OR PATH, not
// by topic (`memory_search` is the topic tool) -- no embedding call, so this
// is plain supabase-js filtering + `rank.ts`'s business ordering, no RPC.
//
// "Exclude superseded/retired unless `include_retired`": Postgres NOT EXISTS
// has no supabase-js equivalent either, but unlike memory_search's cosine
// leg this doesn't need SQL -- a single extra `select supersedes` query
// (batched, not per-row) gives the same set in TS, matching the brief's
// "prefer TS" default since nothing here actually requires the database to
// do it.
import type { Db } from "@/lib/db/types";
import { handoffFeatureEnabled, handoffSearchEnabled } from "@/lib/env";
import { selectAllRows } from "@/lib/util/pagination";
import { HANDOFF_KIND, MEMORY_KINDS, type MemoryKind } from "./schema";
import { partitionStaleBlockers, recordRecallEvent, resolveProjectId } from "./search";
import { type MemoryRow, rankAndServe, type ServedRecord } from "./verify";

export interface MemoryRecallArgs {
  repo?: string;
  scope?: "project" | "global";
  kind?: string | string[];
  path?: string;
  recall_token?: string;
  durable_only?: boolean;
  include_retired?: boolean;
  limit?: number;
}

function clampLimit(limit: number | undefined, fallback = 10, max = 20): number {
  return Math.min(Math.max(Math.trunc(limit ?? fallback), 1), max);
}

/**
 * The kinds to read: those asked for (extracted kinds only; `handoff` is dropped), else, with a handoff flag on, every
 * extracted kind (plus `handoff` when MEMBRAL_HANDOFF_SEARCH is on), keeping notes out unless search is enabled.
 * Both flags off: null, exactly as before handoff existed (a null `p_kinds` means ALL kinds in the RPC).
 */
function normalizeKinds(kind: string | string[] | undefined): (MemoryKind | typeof HANDOFF_KIND)[] | null {
  const list = kind ? (Array.isArray(kind) ? kind : [kind]) : [];
  const valid = list.filter((k): k is MemoryKind => (MEMORY_KINDS as readonly string[]).includes(k));
  if (valid.length) return valid;
  if (handoffSearchEnabled()) return [...MEMORY_KINDS, HANDOFF_KIND];
  return handoffFeatureEnabled() ? [...MEMORY_KINDS] : null;
}

/** The ids of every LIVE record another live record supersedes -- these are excluded from serving unless `include_retired` (rule 4). Paginated past PostgREST's 1000-row cap (#165) so a superseded id beyond row 1000 doesn't leak back into recall. */
async function fetchSupersededIds(supabase: Db, userId: string): Promise<string[]> {
  const rows = await selectAllRows((from, to) =>
    supabase
      .from("session_memories")
      .select("supersedes")
      .eq("user_id", userId)
      .is("retired_at", null)
      .not("supersedes", "is", null)
      .order("id", { ascending: true })
      .range(from, to),
  );
  return (rows as { supersedes: string }[]).map((r) => r.supersedes);
}

const UNSCRIPTED_PAGE = 100;
const UNSCRIPTED_MAX_PAGES = 10;

/** The first `wanted` records that no scripted run wrote (as memory_search_scored does without a project, migration 144). */
async function newestUnscripted(
  supabase: Db,
  userId: string,
  page: (from: number, to: number) => Promise<MemoryRow[]>,
  wanted: number,
): Promise<MemoryRow[]> {
  const kept: MemoryRow[] = [];
  for (let p = 0; p < UNSCRIPTED_MAX_PAGES && kept.length < wanted; p++) {
    const rows = await page(p * UNSCRIPTED_PAGE, (p + 1) * UNSCRIPTED_PAGE - 1);
    const sessionIds = [...new Set(rows.map((r) => r.code_session_id).filter((id): id is string => !!id))];
    const scripted = new Set<string>();
    if (sessionIds.length) {
      const { data, error } = await supabase
        .from("code_sessions")
        .select("id")
        .eq("user_id", userId)
        .eq("scripted", true)
        .in("id", sessionIds);
      if (error) throw new Error(`memory_recall session lookup failed: ${error.message}`);
      for (const s of data ?? []) scripted.add(s.id);
    }
    kept.push(...rows.filter((r) => !r.code_session_id || !scripted.has(r.code_session_id)));
    if (rows.length < UNSCRIPTED_PAGE) break;
  }
  return kept.slice(0, wanted);
}

export interface MemoryRecallResult {
  records: ServedRecord[];
  /** #436: blocker records older than BLOCKER_FRESH_DAYS that matched but were not served. */
  staleBlockersHidden: number;
}

export async function memoryRecall(
  supabase: Db,
  userId: string,
  codeScopeId: string | null,
  args: MemoryRecallArgs,
): Promise<ServedRecord[]> {
  return (await memoryRecallWithStats(supabase, userId, codeScopeId, args)).records;
}

/** memoryRecall plus the count of stale blockers it hid (the MCP tool reports it). */
export async function memoryRecallWithStats(
  supabase: Db,
  userId: string,
  codeScopeId: string | null,
  args: MemoryRecallArgs,
  now: number = Date.now(),
): Promise<MemoryRecallResult> {
  const limit = clampLimit(args.limit);
  const durableOnly = args.durable_only ?? true;
  const kinds = normalizeKinds(args.kind);

  const projectId = await resolveProjectId(supabase, userId, args.repo, codeScopeId);
  if (args.repo && !projectId) return { records: [], staleBlockersHidden: 0 }; // an unresolvable repo matches nothing -- never falls back to "recent" (rule 1)

  const page = async (from: number, to: number): Promise<MemoryRow[]> => {
    let query = supabase.from("session_memories").select("*").eq("user_id", userId);
    if (projectId) query = query.eq("code_project_id", projectId);
    if (args.scope) query = query.eq("scope", args.scope);
    if (kinds) query = query.in("kind", kinds);
    if (args.path) query = query.contains("paths", [args.path]);
    if (durableOnly) query = query.eq("durable", true);
    if (!args.include_retired) query = query.is("retired_at", null);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(`memory_recall query failed: ${error.message}`);
    return (data ?? []) as MemoryRow[];
  };

  const wanted = Math.min(limit * 3, 100);
  let rows = projectId ? await page(0, wanted - 1) : await newestUnscripted(supabase, userId, page, wanted);
  if (!args.include_retired) {
    const superseded = new Set(await fetchSupersededIds(supabase, userId));
    rows = rows.filter((r) => !superseded.has(r.id));
  }

  // #436: an old blocker is old on every surface — hidden (never retired), and counted.
  const { fresh, staleHidden } = partitionStaleBlockers(rows, now);

  const ranked = await rankAndServe(supabase, userId, fresh, "tool", limit, {
    collapse: !args.include_retired,
    collapseByMeaning: true,
  });

  await recordRecallEvent(supabase, userId, "memory_recall", {
    recordIds: ranked.map((r) => r.id),
    recallToken: args.recall_token,
  });

  return { records: ranked, staleBlockersHidden: staleHidden };
}
