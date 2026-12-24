// POST /api/code-sessions/known — "which of these sessions do you already
// have, unchanged?" The CLI (packages/cli/src/known-sessions.ts) asks this
// before uploading and skips every session listed, so an interrupted or
// repeated import only re-sends what the server is missing. The database is
// the single source of truth for "already uploaded" — no local ledger.
//
// Body:     { sessions: [{ source, source_session_id, turn_count, ended_at, actions_version?, scripted?, shell_mistakes? }] }
//           (max KNOWN_SESSIONS_MAX_BATCH = 500)
// Response: { known: number[] } — indexes into `sessions` whose code_sessions
//           row (this user, same source + source_session_id) has the same
//           turn_count and the same ended_at to the second (null == null).
//           A probe carrying actions_version (issue #171) is also not
//           known when the row's props.actions_version is older (null or
//           missing = older), so a parser upgrade reaches stored sessions.
//           An older CLI re-uploading a changed session writes its lower
//           version back, so a newer CLI re-imports that session once more
//           (correct; it loops only if two CLIs keep alternating).
//           An archived row (migration 141) ignores actions_version, so a
//           parser upgrade never pulls an unchanged archived transcript back.
//           A row mid-import (content_hash still the "" pending sentinel,
//           lib/code-sessions/import.ts) is never reported as known.
//
// A known session whose probe says `scripted` gets code_sessions.scripted set
// here: it was stored before the CLI reported that, and will not be sent again.
// `shell_mistakes` fills code_sessions.shell_mistakes the same way, only where it is null.
//
// The match rule and the probe derivation live in @membral/core
// (sessions/known.ts), which the ingest also uses for turn_count.
//
// AUTH: same as the ingest (authenticateCodeSessionsWrite) — the question
// only makes sense for a caller that is about to write. Own rate-limit
// bucket (codeSessionsKnown) so the check never eats the ingest's budget.
import { isKnownStoredSession, KNOWN_SESSIONS_MAX_BATCH } from "@membral/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withRoute } from "@/lib/api/route";
import { CODE_SESSIONS_WRITE_AUTH, getCodeSessionsServiceClient } from "@/lib/code-sessions/auth";
import { ShellMistakesSchema } from "@/lib/code-sessions/payload";
import { sanitizePgDeep } from "@/lib/code-sessions/pg-text";
import { getKnownSessionDigests } from "@/lib/code-sessions/queries";
import { readTextBodyWithLimit } from "@/lib/http-body";
import { log, requestId } from "@/lib/log";
import { userBucket } from "@/lib/rate-limit";

// 500 probes of a few hundred bytes each; generous headroom.
const MAX_BODY_BYTES = 1024 * 1024;

// PostgREST filters travel in the URL, and the local gateway answers 414
// past ~8 KB (measured: 100 sub-agent ids pass, 150 fail). So the `in`
// filter is split into chunks whose encoded ids stay under this budget, and
// the chunks run concurrently.
const MAX_IN_FILTER_CHARS = 4000;

/** Each fill writes its own value, so they cannot share one statement. */
const FILLS_AT_ONCE = 10;

const KnownProbeSchema = z.object({
  source: z.string().min(1).max(64),
  source_session_id: z.string().min(1).max(2000),
  turn_count: z.number().int().min(0),
  ended_at: z.string().max(64).nullable(),
  actions_version: z.number().int().min(1).optional(),
  scripted: z.boolean().optional(),
  shell_mistakes: ShellMistakesSchema.optional(),
});

const KnownSessionsRequestSchema = z.object({
  sessions: z.array(KnownProbeSchema).max(KNOWN_SESSIONS_MAX_BATCH),
});

interface StoredRow {
  id: string;
  scripted: boolean;
  shell_mistakes: unknown;
  source: string;
  source_session_id: string;
  turn_count: number | null;
  ended_at: string | null;
  content_hash: string | null;
  actions_version: unknown;
  /** props.open_upload: a Stop-hook upload of a still-open session; never "known" so the closing upload runs. */
  open_upload?: unknown;
  /** Migration 141: set while the session's turns live in Storage. */
  archived_at?: string | null;
}

function chunkIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const id of ids) {
    const cost = encodeURIComponent(id).length + 8; // quotes + comma, encoded
    if (current.length > 0 && size + cost > MAX_IN_FILTER_CHARS) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(id);
    size += cost;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export const POST = withRoute(
  {
    auth: CODE_SESSIONS_WRITE_AUTH,
    rateLimit: { name: "codeSessionsKnown", bucket: ({ userId }) => userBucket("codeSessionsKnown", userId) },
  },
  async ({ req, userId }) => {
    const rlog = log.withContext({ request_id: requestId(req), route: "/api/code-sessions/known", user_id: userId });

    let rawText: string;
    try {
      const result = await readTextBodyWithLimit(req.body, MAX_BODY_BYTES);
      if ("tooLarge" in result) {
        return NextResponse.json({ error: "Request body too large" }, { status: 413 });
      }
      rawText = result.text;
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = KnownSessionsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: `Invalid request body — expected { sessions: [{ source, source_session_id, turn_count, ended_at }] } (max ${KNOWN_SESSIONS_MAX_BATCH})`,
          detail: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        { status: 400 },
      );
    }

    const { sessions } = parsed.data;
    if (sessions.length === 0) return NextResponse.json({ known: [] });

    const supabase = getCodeSessionsServiceClient();
    const ids = [...new Set(sessions.map((s) => s.source_session_id))];
    const results = await Promise.all(chunkIds(ids).map((chunk) => getKnownSessionDigests(supabase, userId, chunk)));

    const stored = new Map<string, StoredRow>();
    for (const res of results) {
      if (res.error) {
        rlog.error("known-sessions lookup failed", { err: res.error.message });
        return NextResponse.json({ error: "Lookup failed" }, { status: 500 });
      }
      for (const row of (res.data ?? []) as StoredRow[]) {
        stored.set(`${row.source}\u0000${row.source_session_id}`, row);
      }
    }

    const known: number[] = [];
    const toFlag: string[] = [];
    const toFill: { id: string; mistakes: z.infer<typeof ShellMistakesSchema> }[] = [];
    sessions.forEach((probe, index) => {
      const row = stored.get(`${probe.source}\u0000${probe.source_session_id}`);
      if (!row || !row.content_hash) return; // absent, or mid-import (pending sentinel)
      if (row.open_upload === true) return; // stamped open: the closing upload / sweep must re-send it
      // An archived, unchanged session is known whatever its parser version: re-sending it for a parser bump would
      // pull its whole transcript back into Postgres (migration 141). Changed content (a resumed session) still re-sends.
      const probeForRow = row.archived_at ? { ...probe, actions_version: undefined } : probe;
      if (!isKnownStoredSession(probeForRow, row)) return;
      known.push(index);
      if (probe.scripted && !row.scripted) toFlag.push(row.id);
      if (probe.shell_mistakes?.length && !row.shell_mistakes) {
        toFill.push({ id: row.id, mistakes: probe.shell_mistakes });
      }
    });

    await Promise.all(
      chunkIds(toFlag).map(async (chunk) => {
        const { error } = await supabase
          .from("code_sessions")
          .update({ scripted: true })
          .eq("user_id", userId)
          .in("id", chunk);
        // The answer stands either way, and the next check tries again.
        if (error) rlog.warn("flagging scripted sessions failed", { err: error.message });
      }),
    );

    for (let i = 0; i < toFill.length; i += FILLS_AT_ONCE) {
      await Promise.all(
        toFill.slice(i, i + FILLS_AT_ONCE).map(async ({ id, mistakes }) => {
          const { error } = await supabase
            .from("code_sessions")
            .update({ shell_mistakes: sanitizePgDeep(mistakes) })
            .eq("user_id", userId)
            .eq("id", id)
            .is("shell_mistakes", null);
          if (error) rlog.warn("filling shell mistakes failed", { err: error.message });
        }),
      );
    }

    return NextResponse.json({ known });
  },
);
