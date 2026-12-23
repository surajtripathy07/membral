-- ============================================================
-- 142_memory_raw_pools_since.sql
-- `memory_raw_pools` gains a trailing `p_since timestamptz default null` (the time filter of memory_search).
-- Depends on: 131 (memory_raw_pools; the body below is 131's plus the filter), 029 (code_sessions.started_at).
--
-- p_since null: same rows, scores and order as 131. The planner folds every `p_since is null or ...` away.
-- p_since set: every leg, the title matches and the idf counts (N and df) cover only the user's sessions with
-- coalesce(started_at, created_at) >= p_since, the session start that memory_search_scored's p_since compares (128).
--
-- The session ids are read into an array first, so the planner sees them as constants and can go through
-- (code_session_id, unit, ord) instead of the whole user's rows.
--
-- Dense legs: an HNSW walk filters after it walks and gives up after hnsw.max_scan_tuples, so a narrow window would come
-- back short or empty. Up to 100000 units in the window are scanned exactly; a wider one keeps the HNSW walk, since the
-- exact scan stops being affordable (916k-unit store, warm, dense legs only: 72k units 0.7 s, 366k units 9 s).
--
-- The old signature is dropped: with both, PostgREST could not choose an overload for a call without p_since.
-- Rollback: drop this signature and re-run the memory_raw_pools definition and grants of migration 131.
-- ============================================================

set search_path = public, extensions;

drop function if exists public.memory_raw_pools(uuid, text, vector, text, double precision, uuid, boolean);
drop function if exists public.memory_raw_pools(uuid, text, vector, text, double precision, uuid, boolean, timestamptz);

-- Load pgvector into this session first: hnsw.* are placeholder GUCs until the library is loaded, and a
-- non-superuser (the local stack applies migrations as `postgres`) cannot SET a placeholder in CREATE FUNCTION.
do $$ begin perform '[0]'::vector; end $$;

create function public.memory_raw_pools(
  p_user_id uuid,
  p_query text,
  p_query_embedding vector(1536) default null,
  p_embedding_model text default null,
  p_min_similarity double precision default null,
  p_code_project_id uuid default null,
  p_want_r23 boolean default true,
  p_since timestamptz default null
)
returns table (
  pool text, id uuid, code_session_id uuid, code_project_id uuid, unit text, ord int,
  turn_idx int, turn_from int, turn_to int, parts jsonb, win int4range, text text,
  similarity float8, lex_score float8, sem_rank int, lex_rank int, rrf float8,
  session_time timestamptz, lex_hits int, query_lexemes int, full_text text
)
language plpgsql
stable
security invoker
set search_path = public, extensions, pg_temp
set plan_cache_mode = force_custom_plan
set hnsw.ef_search = 400
set hnsw.iterative_scan = 'relaxed_order'
as $$
#variable_conflict use_column
declare
  v_sids uuid[];
  v_exact boolean := false;
begin
  if p_since is not null then
    -- started_at, as memory_search_scored's p_since reads it; a session without one falls back to when it was stored.
    select coalesce(array_agg(cs.id), '{}') into v_sids
    from public.code_sessions cs
    where cs.user_id = p_user_id and coalesce(cs.started_at, cs.created_at) >= p_since;

    select count(*) <= 100000 into v_exact
    from (select 1 from public.session_raw_units u where u.code_session_id = any(v_sids) limit 100001) n;
  end if;

  return query
  with cfg(pool, k) as (
    values ('r1', 60), ('r2', 160), ('r3', 60)
  ),
  active as (
    select c.pool, c.k from cfg c where c.pool = 'r1' or p_want_r23
  ),
  qt as (
    -- Each lexeme is quoted for tsquery input: backslash and single quote doubled, wrapped in single quotes
    -- (quote_literal would emit an E'..' string for a backslash, which tsquery cannot parse).
    -- tsq is the OR of all of them (the lexical leg); tqs the same lexemes one tsquery each (the lex_hits count).
    select nullif(string_agg('''' || replace(replace(t.lex, '\', '\\'), '''', '''''') || '''', ' | '), '')::tsquery as tsq,
           array_agg(('''' || replace(replace(t.lex, '\', '\\'), '''', '''''') || '''')::tsquery order by t.lex collate "C") as tqs
    from (
      select distinct l.lex
      from unnest(tsvector_to_array(to_tsvector('english', coalesce(p_query, '')))) as l(lex)
    ) t
  ),
  -- Each leg is written per unit with a literal unit and LIMIT: with the unit and limit coming from a lateral join the
  -- planner cannot cost the filtered HNSW scan and picks a bitmap scan plus a sort of every row of the user (measured:
  -- 3.9 s on 357k units, against 22-33 ms for the literal form).
  -- `+ 0` keeps the HNSW index from matching the sort, so a narrow window is scanned exactly. The planner folds the
  -- `case` (custom plans see the variable as a constant), so the other branch is the plain indexable distance.
  dense as (
    select 'r1'::text as pool, d.id, d.similarity, d.ukey from (
      select u.id, 1 - (u.embedding <=> p_query_embedding) as similarity, (left(u.code_session_id::text, 8) || '-' || coalesce(case when u.unit = 'turn' then u.turn_idx else u.ord end, 0)::text) as ukey
      from public.session_raw_units u
      where u.user_id = p_user_id and u.unit = 'c700' and u.embedding is not null
        and p_query_embedding is not null
        and (p_embedding_model is null or u.embedding_model = p_embedding_model)
        and (p_code_project_id is null or u.code_project_id = p_code_project_id)
        and (p_since is null or u.code_session_id = any(v_sids))
      order by case when v_exact then (u.embedding <=> p_query_embedding) + 0 else u.embedding <=> p_query_embedding end
      limit 1000
    ) d
    union all
    select 'r2'::text as pool, d.id, d.similarity, d.ukey from (
      select u.id, 1 - (u.embedding <=> p_query_embedding) as similarity, (left(u.code_session_id::text, 8) || '-' || coalesce(case when u.unit = 'turn' then u.turn_idx else u.ord end, 0)::text) as ukey
      from public.session_raw_units u
      where u.user_id = p_user_id and u.unit = 'win' and u.embedding is not null
        and p_query_embedding is not null
        and p_want_r23
        and (p_embedding_model is null or u.embedding_model = p_embedding_model)
        and (p_code_project_id is null or u.code_project_id = p_code_project_id)
        and (p_since is null or u.code_session_id = any(v_sids))
      order by case when v_exact then (u.embedding <=> p_query_embedding) + 0 else u.embedding <=> p_query_embedding end
      limit 2000
    ) d
    union all
    select 'r3'::text as pool, d.id, d.similarity, d.ukey from (
      select u.id, 1 - (u.embedding <=> p_query_embedding) as similarity, (left(u.code_session_id::text, 8) || '-' || coalesce(case when u.unit = 'turn' then u.turn_idx else u.ord end, 0)::text) as ukey
      from public.session_raw_units u
      where u.user_id = p_user_id and u.unit = 'turn' and u.embedding is not null
        and p_query_embedding is not null
        and p_want_r23
        and (p_embedding_model is null or u.embedding_model = p_embedding_model)
        and (p_code_project_id is null or u.code_project_id = p_code_project_id)
        and (p_since is null or u.code_session_id = any(v_sids))
      order by case when v_exact then (u.embedding <=> p_query_embedding) + 0 else u.embedding <=> p_query_embedding end
      limit 1000
    ) d
  ),
  ql as (
    select q.tq, q.ord::int as ord
    from qt, unnest(coalesce(qt.tqs, '{}'::tsquery[])) with ordinality as q(tq, ord)
  ),
  -- Sessions whose title holds a query lexeme (one row per session and lexeme).
  tt as materialized (
    select cs.id as sid, ql.ord
    from public.code_sessions cs
    cross join lateral (select to_tsvector('english', cs.title) as v) tv
    cross join ql
    where cs.user_id = p_user_id and cs.title is not null and tv.v @@ ql.tq
      and (p_since is null or cs.id = any(v_sids))
  ),
  -- Lexeme weights per unit kind: ln(1 + N / df), df = rows holding the lexeme in `fts` plus rows whose `fts` lacks it
  -- but whose session title has it (the two counts are separate so the first can use the GIN index).
  idf as materialized (
    select k.unit, ql.ord, ql.tq, ln(1 + k.n::float8 / (d1.n + d2.n)) as w
    from (
      select x.unit, count(*) as n from public.session_raw_units x
      where x.user_id = p_user_id and x.unit in ('c700', 'win')
        and (p_since is null or x.code_session_id = any(v_sids))
      group by x.unit
    ) as k
    cross join ql
    cross join lateral (
      select count(*) as n from public.session_raw_units x
      where x.user_id = p_user_id and x.unit = k.unit and x.fts @@ ql.tq
        and (p_since is null or x.code_session_id = any(v_sids))
    ) d1
    cross join lateral (
      select count(*) as n from public.session_raw_units x
      where x.user_id = p_user_id and x.unit = k.unit and not (x.fts @@ ql.tq)
        and x.code_session_id in (select t.sid from tt t where t.ord = ql.ord)
    ) d2
    where d1.n + d2.n > 0
  ),
  -- Lexical score per R1 / R2 row: the sum of the weights of the query lexemes the row holds in `fts` (one GIN lookup
  -- per lexeme) or, failing that, whose session title holds them. Summed in query-lexeme order, as the lab does.
  hits as (
    select u.id, u.unit, i.ord, i.w
    from idf i
    join public.session_raw_units u on u.user_id = p_user_id and u.unit = i.unit and u.fts @@ i.tq
      and (p_since is null or u.code_session_id = any(v_sids))
    where (i.unit = 'c700' or p_want_r23)
      and (p_code_project_id is null or u.code_project_id = p_code_project_id)
    union all
    select u.id, u.unit, i.ord, i.w
    from idf i
    join public.session_raw_units u on u.user_id = p_user_id and u.unit = i.unit and not (u.fts @@ i.tq)
      and u.code_session_id in (select t.sid from tt t where t.ord = i.ord)
    where (i.unit = 'c700' or p_want_r23)
      and (p_code_project_id is null or u.code_project_id = p_code_project_id)
  ),
  scored0 as (
    select h.id, h.unit, sum(h.w order by h.ord)::float8 as lex_score
    from hits h group by h.id, h.unit
  ),
  -- Only the rows that can reach a leg (ties at the cut kept) pay for a cosine and a key.
  scored as (
    select r.id, r.unit, (left(u.code_session_id::text, 8) || '-' || coalesce(case when u.unit = 'turn' then u.turn_idx else u.ord end, 0)::text) as ukey,
           r.lex_score, 1 - (u.embedding <=> p_query_embedding) as tie_sim
    from (
      select s.*, rank() over (partition by s.unit order by s.lex_score desc) as rk from scored0 s
    ) r
    join public.session_raw_units u on u.id = r.id and u.user_id = p_user_id
    where r.rk <= case r.unit when 'c700' then 1000 else 2000 end
  ),
  lex as (
    select 'r1'::text as pool, l.id, l.ukey, l.lex_score, row_number() over (order by l.lex_score desc, l.tie_sim desc nulls last, l.ukey collate "C") as lex_pos
    from (
      select s.id, s.ukey, s.lex_score, s.tie_sim from scored s where s.unit = 'c700'
      order by s.lex_score desc, s.tie_sim desc nulls last, s.ukey collate "C"
      limit 1000
    ) l
    union all
    select 'r2'::text as pool, l.id, l.ukey, l.lex_score, row_number() over (order by l.lex_score desc, l.tie_sim desc nulls last, l.ukey collate "C") as lex_pos
    from (
      select s.id, s.ukey, s.lex_score, s.tie_sim from scored s where s.unit = 'win' and p_want_r23
      order by s.lex_score desc, s.tie_sim desc nulls last, s.ukey collate "C"
      limit 2000
    ) l
    union all
    select 'r3'::text as pool, l.id, l.ukey, l.lex_score, row_number() over (order by l.lex_score desc, l.ukey collate "C") as lex_pos
    from (
      select u.id, (left(u.code_session_id::text, 8) || '-' || coalesce(case when u.unit = 'turn' then u.turn_idx else u.ord end, 0)::text) collate "C" as ukey, ts_rank_cd(to_tsvector('english', public.session_raw_units_fts_src(null, coalesce(u.full_text, u.text))), qt.tsq)::float8 as lex_score
      from (
        -- The lab ranks over the turn's own text, `fts` holds it twice (text then full_text), so the exact rank re-parses
        -- the text. Re-parsing every matching turn is the cost: only the best R3_PRE by the stored `fts` are re-ranked.
        select c.* from public.session_raw_units c, qt
        where qt.tsq is not null and c.user_id = p_user_id and c.unit = 'turn' and c.fts @@ qt.tsq and p_want_r23
          and (p_since is null or c.code_session_id = any(v_sids))
          and (p_code_project_id is null or c.code_project_id = p_code_project_id)
        order by ts_rank_cd(c.fts, qt.tsq) desc
        limit 1000 -- r3pre
      ) u, qt
      order by lex_score desc, ukey
      limit 1000
    ) l
  ),
  joined as (
    select coalesce(d.pool, l.pool) as pool, coalesce(d.id, l.id) as id, coalesce(d.ukey, l.ukey) as ukey,
           d.similarity, l.lex_score, l.lex_pos
    from dense d
    full join lex l on l.pool = d.pool and l.id = d.id
  ),
  ranked as (
    select
      j.*,
      case when j.similarity is not null
        and ((p_min_similarity is not null and p_min_similarity <= 0)
          or j.similarity > coalesce(p_min_similarity, 0.3))
        then row_number() over (
          partition by j.pool
          order by (j.similarity is not null
            and ((p_min_similarity is not null and p_min_similarity <= 0)
              or j.similarity > coalesce(p_min_similarity, 0.3))) desc,
            j.similarity desc nulls last, j.ukey collate "C")
      end as sem_rank,
      j.lex_pos as lex_rank
    from joined j
  ),
  fused as (
    select
      r.*,
      coalesce(1.0 / (60 + r.lex_rank), 0) + coalesce(1.0 / (60 + r.sem_rank), 0) as rrf
    from ranked r
    where r.lex_rank is not null or r.sem_rank is not null
  ),
  top as (
    select f.*, row_number() over (partition by f.pool order by f.rrf desc, f.ukey collate "C") as pos
    from fused f
  )
  select
    t.pool, u.id, u.code_session_id, u.code_project_id, u.unit, u.ord,
    u.turn_idx, u.turn_from, u.turn_to, u.parts, u.win, u.text,
    -- A row the dense leg did not return still carries its cosine (the floors read it), as the lab's scoredCandidates does.
    coalesce(t.similarity, case when p_query_embedding is not null and u.embedding is not null
      and (p_embedding_model is null or u.embedding_model = p_embedding_model)
      then 1 - (u.embedding <=> p_query_embedding) end)::float8, t.lex_score::float8, t.sem_rank::int, t.lex_rank::int, t.rrf::float8,
    coalesce(cs.ended_at, cs.started_at), h.n, coalesce(cardinality(qt.tqs), 0)::int,
    case when t.pool = 'r3' then u.full_text end
  from top t
  join active a on a.pool = t.pool
  join public.session_raw_units u on u.id = t.id and u.user_id = p_user_id
  left join public.code_sessions cs on cs.id = u.code_session_id and cs.user_id = p_user_id
  cross join qt
  cross join lateral (
    select count(*)::int as n
    from ql q
    where u.fts @@ q.tq or exists (select 1 from tt t where t.sid = u.code_session_id and t.ord = q.ord)
  ) h
  where t.pos <= a.k
  order by t.pool, t.rrf desc, t.ukey collate "C";
end;
$$;

revoke all on function public.memory_raw_pools(
  uuid, text, vector, text, double precision, uuid, boolean, timestamptz
) from public;
revoke all on function public.memory_raw_pools(
  uuid, text, vector, text, double precision, uuid, boolean, timestamptz
) from anon;
revoke execute on function public.memory_raw_pools(
  uuid, text, vector, text, double precision, uuid, boolean, timestamptz
) from authenticated;
grant execute on function public.memory_raw_pools(
  uuid, text, vector, text, double precision, uuid, boolean, timestamptz
) to service_role;
