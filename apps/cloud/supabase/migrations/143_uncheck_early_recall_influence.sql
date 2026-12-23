-- ============================================================
-- 143_uncheck_early_recall_influence.sql
-- Clears recall-influence results that lib/memory/influence.ts no longer accepts, so those events count as unchecked
-- instead of "used". Data only, no schema change. Depends on: 084, 113.
--
-- Two kinds of positive result were wrong:
--   1. A preamble was credited with turns written before it was served.
--   2. Any event was credited with records extracted from the session it was served into.
-- Only positive results are cleared: the new rules count fewer turns and fewer records, so a negative stays negative.
-- The columns are derived; importing the session again computes them again.
-- Rollback: none needed.
-- ============================================================

set search_path = public, extensions;

update public.memory_recall_events e
set influenced_quote = false,
    influenced_edit = false,
    matched_turn_idx = null,
    influence_checked_at = null
where (e.influenced_quote or e.influenced_edit)
  and (
    e.surface = 'preamble'
    or exists (
      select 1 from public.session_memories m
      where m.user_id = e.user_id
        and m.code_session_id = e.code_session_id
        and m.id = any (e.record_ids)
    )
  );
