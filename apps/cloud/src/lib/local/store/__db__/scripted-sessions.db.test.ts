// Migrations 143 and 144 on the store: the influence clean-up, and scripted runs in memory_search_scored.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type DbEnv, openDb } from "../../../../../test/db-store";
import { newUserWithSessions } from "./helpers";

let env: DbEnv;
beforeAll(async () => {
  env = await openDb();
}, 300_000);

async function addRecord(userId: string, projectId: string, sessionId: string, text: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.query(
    "insert into session_memories(id,user_id,code_session_id,code_project_id,source,kind,text,quote,turn_idx,turn_role,content_hash) " +
      "values ($1,$2,$3,$4,'hook','decision',$5,$5,0,'assistant',$6)",
    [id, userId, sessionId, projectId, text, `h-${id}`],
  );
  return id;
}

describe("memory_search_scored and scripted sessions (144)", () => {
  it("leaves scripted runs out of a search over everything, and serves them inside their project", async () => {
    const { userId, projectId, sessions } = await newUserWithSessions(env, 2);
    const [person, script] = sessions as [string, string];
    await env.query("update code_sessions set scripted = true where id = $1", [script]);
    const byPerson = await addRecord(userId, projectId, person, "Queue workers use a zebra backoff");
    const byScript = await addRecord(userId, projectId, script, "Nightly zebra report finished");
    const search = async (project: string | null) => {
      const { data, error } = await env
        .client(env.keys.service)
        .rpc("memory_search_scored", { p_user_id: userId, p_query: "zebra", p_code_project_id: project });
      expect(error).toBeNull();
      return (data as { id: string }[]).map((r) => r.id).sort();
    };
    expect(await search(null)).toEqual([byPerson]);
    expect(await search(projectId)).toEqual([byPerson, byScript].sort());
  });
});

describe("influence clean-up (143)", () => {
  it("unchecks used preambles and events that served a session its own record; keeps the rest", async () => {
    const { userId, projectId, sessions } = await newUserWithSessions(env, 2);
    const [own, other] = sessions as [string, string];
    const ownRecord = await addRecord(userId, projectId, own, "own record");
    const otherRecord = await addRecord(userId, projectId, other, "other record");
    const event = async (surface: string, record: string, used: boolean) => {
      const id = crypto.randomUUID();
      await env.query(
        "insert into memory_recall_events(id,user_id,tool,surface,record_ids,code_session_id,influenced_quote,matched_turn_idx,influence_checked_at) " +
          "values ($1,$2,'memory_search',$3,array[$4]::uuid[],$5,$6,1,now())",
        [id, userId, surface, record, own, used],
      );
      return id;
    };
    const preamble = await event("preamble", otherRecord, true);
    const selfServed = await event("mcp", ownRecord, true);
    const real = await event("mcp", otherRecord, true);
    const unused = await event("preamble", otherRecord, false);

    await env.exec(
      readFileSync(
        join(__dirname, "../../../../../supabase/migrations/143_uncheck_early_recall_influence.sql"),
        "utf8",
      ),
    );
    const rows = (await env.query(
      "select id, influenced_quote as used, influence_checked_at is not null as checked from memory_recall_events where user_id = $1",
      [userId],
    )) as { id: string; used: boolean; checked: boolean }[];
    const byId = Object.fromEntries(rows.map((r) => [r.id, [r.used, r.checked]]));
    expect(byId).toEqual({
      [preamble]: [false, false],
      [selfServed]: [false, false],
      [real]: [true, true],
      [unused]: [false, true],
    });
  });
});
