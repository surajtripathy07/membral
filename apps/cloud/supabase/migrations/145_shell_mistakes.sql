-- ============================================================
-- 145_shell_mistakes.sql
-- `code_sessions.shell_mistakes`: the shell commands that failed on one of their own words in this session, as a short
-- redacted list (core ShellMistake). Written by the import and, for sessions stored earlier, by
-- POST /api/code-sessions/known. Null = none, or the sender did not look. Session start reads it across all of a
-- user's sessions, hence the partial index.
-- Depends on: 144 (scripted).
-- Rollback: drop the index, then the column.
-- ============================================================

set search_path = public, extensions;

alter table public.code_sessions
  add column if not exists shell_mistakes jsonb;

create index if not exists code_sessions_shell_mistakes_idx
  on public.code_sessions (user_id, ended_at desc)
  where shell_mistakes is not null and not scripted;
