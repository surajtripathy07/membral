-- ============================================================
-- 141_session_turn_archive.sql
-- Cold storage for old transcripts.
--
-- A session inactive for a while can have its code_session_turns moved into
-- one gzip JSONL object in Supabase Storage. The session row, its title,
-- summary and memories stay in Postgres. This migration only adds the places
-- to record that; it moves and deletes nothing. Archiving runs only when
-- MEMBRAL_ARCHIVE_TURNS=1 (lib/code-sessions/archive.ts).
--   1. code_sessions.archived_at: set while a session's turns live in Storage.
--   2. code_session_archives: one row per archived session (where the object
--      is, how many turns, its sha256) plus the compact tool_use rows the
--      code graph needs, so a graph rebuild keeps archived sessions' edges.
--   3. archive_code_session_turns(): records the archive and deletes the
--      session's turns in ONE transaction, only if the turn count still
--      matches what was uploaded (a re-import in between aborts it).
--   4. import_code_session_turns() (112, 3-arg; 115's overload calls it):
--      a re-import of an archived session brings it back to Postgres and
--      clears its archive row, so new turns are never hidden behind an old file.
--   5. the private Storage bucket `session-archives`, where the storage schema
--      exists (hosted / supabase start; the embedded store has none).
-- Security follows 112/115: SECURITY INVOKER, explicit p_user_id checked in
-- the body, service_role only; the table is read-own for authenticated.
--
-- REVERTING (only while no session is archived, i.e.
--   select count(*) from public.code_session_archives = 0):
--   drop function public.archive_code_session_turns(uuid, uuid, text, integer, bigint, text, jsonb);
--   re-run 112's import_code_session_turns definition;
--   drop table public.code_session_archives;
--   alter table public.code_sessions drop column archived_at;
-- ============================================================

alter table public.code_sessions add column if not exists archived_at timestamptz;

create table if not exists public.code_session_archives (
  session_id uuid primary key,
  user_id uuid not null,
  storage_path text not null check (char_length(storage_path) between 1 and 300),
  format_version smallint not null default 1,
  turn_count integer not null check (turn_count >= 0),
  bytes bigint not null check (bytes >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- [{tool_name, file_path, mcpServer?, mcpTool?, editHunks?, resultType?}] — code-graph.ts's ToolUseTurnRow fields only.
  graph_turns jsonb not null default '[]'::jsonb check (jsonb_typeof(graph_turns) = 'array'),
  archived_at timestamptz not null default now(),
  constraint code_session_archives_session_fk foreign key (session_id, user_id)
    references public.code_sessions (id, user_id) on delete cascade
);

create index if not exists code_session_archives_user_idx on public.code_session_archives (user_id);

alter table public.code_session_archives enable row level security;

drop policy if exists "code_session_archives_select_own" on public.code_session_archives;
create policy "code_session_archives_select_own"
  on public.code_session_archives for select
  to authenticated
  using (user_id = auth.uid());

revoke all on public.code_session_archives from anon;
revoke insert, update, delete on public.code_session_archives from authenticated;
revoke truncate, references, trigger on public.code_session_archives from authenticated;
revoke truncate, references, trigger on public.code_session_archives from anon;

-- Move one session's turns out: record the archive, stamp the session, delete
-- its turns. Raises (and changes nothing) when the session is not this user's,
-- is already archived, or no longer has exactly p_turn_count turns.
create or replace function public.archive_code_session_turns(
  p_user_id uuid,
  p_session_id uuid,
  p_storage_path text,
  p_turn_count integer,
  p_bytes bigint,
  p_sha256 text,
  p_graph_turns jsonb
)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  current_count integer;
  n integer;
begin
  perform 1
     from public.code_sessions
    where id = p_session_id
      and user_id = p_user_id
      and archived_at is null
      for update;
  if not found then
    raise exception 'archive_code_session_turns: session % not found for user % or already archived', p_session_id, p_user_id;
  end if;

  select count(*) into current_count
    from public.code_session_turns
   where session_id = p_session_id
     and user_id = p_user_id;
  if current_count <> p_turn_count then
    raise exception 'archive_code_session_turns: session % has % turns, archive holds %', p_session_id, current_count, p_turn_count;
  end if;

  insert into public.code_session_archives (session_id, user_id, storage_path, turn_count, bytes, sha256, graph_turns)
  values (p_session_id, p_user_id, p_storage_path, p_turn_count, p_bytes, p_sha256, coalesce(p_graph_turns, '[]'::jsonb))
  on conflict (session_id) do update
    set storage_path = excluded.storage_path,
        format_version = excluded.format_version,
        turn_count = excluded.turn_count,
        bytes = excluded.bytes,
        sha256 = excluded.sha256,
        graph_turns = excluded.graph_turns,
        archived_at = now();

  update public.code_sessions set archived_at = now() where id = p_session_id and user_id = p_user_id;

  delete from public.code_session_turns
   where session_id = p_session_id
     and user_id = p_user_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.archive_code_session_turns(uuid, uuid, text, integer, bigint, text, jsonb) from public;
revoke all on function public.archive_code_session_turns(uuid, uuid, text, integer, bigint, text, jsonb) from anon;
revoke all on function public.archive_code_session_turns(uuid, uuid, text, integer, bigint, text, jsonb) from authenticated;
grant execute on function public.archive_code_session_turns(uuid, uuid, text, integer, bigint, text, jsonb) to service_role;

-- 112's body plus step 3b: a re-import of an archived session un-archives it.
create or replace function public.import_code_session_turns(
  p_user_id uuid,
  p_session_id uuid,
  p_turns jsonb
)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  n integer;
begin
  perform 1
     from public.code_sessions
    where id = p_session_id
      and user_id = p_user_id
      for update;
  if not found then
    raise exception 'import_code_session_turns: session % not found for user %', p_session_id, p_user_id;
  end if;

  if p_turns is null or jsonb_typeof(p_turns) <> 'array' then
    raise exception 'import_code_session_turns: p_turns must be a jsonb array';
  end if;

  delete from public.code_session_turns
   where session_id = p_session_id
     and user_id = p_user_id;

  -- 141: the new turns are the truth now; the Storage object is overwritten on the next archive.
  update public.code_sessions set archived_at = null
   where id = p_session_id and user_id = p_user_id and archived_at is not null;
  delete from public.code_session_archives where session_id = p_session_id and user_id = p_user_id;

  insert into public.code_session_turns (user_id, session_id, idx, role, kind, text, tool_name, file_path, ts, props)
  select p_user_id, p_session_id, r.idx, r.role, r.kind, r.text, r.tool_name, r.file_path, r.ts,
         coalesce(r.props, '{}'::jsonb)
    from jsonb_to_recordset(p_turns) as r(
      idx int, role text, kind text, text text, tool_name text, file_path text, ts timestamptz, props jsonb
    );

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.import_code_session_turns(uuid, uuid, jsonb) from public;
revoke all on function public.import_code_session_turns(uuid, uuid, jsonb) from anon;
revoke all on function public.import_code_session_turns(uuid, uuid, jsonb) from authenticated;
grant execute on function public.import_code_session_turns(uuid, uuid, jsonb) to service_role;

-- Private bucket; only the service role (which bypasses storage RLS) reads or writes it.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('session-archives', 'session-archives', false)
    on conflict (id) do nothing;
  end if;
end;
$$;
