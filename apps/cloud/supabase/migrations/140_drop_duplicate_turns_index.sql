-- ============================================================
-- 140_drop_duplicate_turns_index.sql
-- Disk IO incident, 26-27 Nov 2026. idx_code_session_turns_session_id is
-- (session_id, idx): the exact columns of code_session_turns_session_id_idx_key,
-- the index behind 029's unique (session_id, idx) constraint. Every turn write
-- paid for two identical ~14 MB btrees; reads use the unique one unchanged.
-- ============================================================

drop index if exists public.idx_code_session_turns_session_id;
