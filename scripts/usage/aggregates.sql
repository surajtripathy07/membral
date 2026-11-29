-- Membral usage aggregates: counts only, read-only. Prints one JSON row.
-- Used by the usage-review skill (.claude/skills/usage-review/SKILL.md).
-- Run it in a read-only transaction. Each CTE selects only the columns the counts use, so no record text, quote,
-- title, summary or tool argument is read into the plan.
-- "30d" is the last 30 days; a top-level session has no parent_source_session_id.
with s as (
  select user_id, code_project_id, source, started_at, user_turn_count, (parent_source_session_id is null) as top
  from code_sessions
),
r as (
  select surface, served_at, influence_checked_at, influenced_quote, influenced_edit, empty_reason, record_ids
  from memory_recall_events
),
m as (select id, kind, retired_at from session_memories),
c as (select tool, client_name, result_count, latency_ms, created_at from mcp_tool_calls)
select json_build_object(
 'users', (select count(distinct user_id) from s),
 'sessions_total', (select count(*) from s),
 'sessions_30d', (select count(*) from s where started_at > now() - interval '30 days'),
 'first_session', (select min(started_at) from s),
 'sessions_by_source_30d', (select json_object_agg(source, n) from (select coalesce(source, '?') source, count(*) n from s where started_at > now() - interval '30 days' group by 1) x),
 'sessions_top_vs_sub_30d', (select json_build_object('top', count(*) filter (where top), 'sub', count(*) filter (where not top)) from s where started_at > now() - interval '30 days'),
 'top_user_turns_p50_p75_30d', (select json_build_array(percentile_cont(0.5) within group (order by user_turn_count), percentile_cont(0.75) within group (order by user_turn_count)) from s where top and started_at > now() - interval '30 days'),
 'active_days_30d', (select count(distinct date(started_at)) from s where top and started_at > now() - interval '30 days'),
 'projects_total', (select count(id) from code_projects),
 'projects_active_30d', (select count(distinct code_project_id) from s where top and started_at > now() - interval '30 days'),
 'memories_total', (select count(*) from m),
 'memories_live_by_kind', (select json_object_agg(kind, n) from (select coalesce(kind, '?') kind, count(*) n from m where retired_at is null group by 1) x),
 'recall_by_surface_30d', (select json_object_agg(surface, j) from (select coalesce(surface, '?') surface, json_build_object('served', count(*), 'checked', count(*) filter (where influence_checked_at is not null), 'quoted', count(*) filter (where influenced_quote), 'edit', count(*) filter (where influenced_edit), 'empty', count(*) filter (where empty_reason is not null or coalesce(array_length(record_ids, 1), 0) = 0)) j from r where served_at > now() - interval '30 days' group by 1) x),
 'records_in_quoted_events_by_kind_30d', (select json_object_agg(kind, n) from (select sm.kind, count(*) n from r cross join lateral unnest(r.record_ids) rid join m sm on sm.id::text = rid::text where r.influenced_quote and r.served_at > now() - interval '30 days' group by 1) x),
 'mcp_by_tool_30d', (select json_object_agg(tool, j) from (select tool, json_build_object('n', count(*), 'empty', count(*) filter (where result_count = 0), 'p50_ms', percentile_cont(0.5) within group (order by latency_ms)) j from c where created_at > now() - interval '30 days' group by tool) x),
 'mcp_by_client_30d', (select json_object_agg(cl, n) from (select coalesce(client_name, '?') cl, count(*) n from c where created_at > now() - interval '30 days' group by 1) x),
 'conversations', (select count(id) from conversations),
 'conversations_last', (select max(created_at) from conversations),
 'feedback_by_sentiment', (select json_object_agg(coalesce(sentiment, '?'), n) from (select sentiment, count(id) n from session_feedback group by 1) x)
) as agg;
