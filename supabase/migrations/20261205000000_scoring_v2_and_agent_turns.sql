-- 20261205000000_scoring_v2_and_agent_turns.sql
-- Phase 02.2. STATUS: NOT APPLIED. Additive only: new nullable columns and a
-- new version of record_scan(). No existing row is changed or deleted.
-- Apply AFTER 20261204000000_ari_agent.sql (it alters the agent tables).
--
-- Why:
--   1. scans.scoring_version, scans.analysis: scoring v2 computes scores in
--      code from a rubric (docs/architecture/SCORING-ENGINE.md). The
--      methodology version and the score breakdown, the technical checks and
--      the review coverage are stored with the scan, so a report can explain
--      its score and old scans keep their original methodology.
--      Existing rows keep scoring_version NULL, which the app reads as
--      legacy (v1). record_scan() writes both new columns.
--   2. agent_conversations.turn_started_at: a per-conversation turn lock.
--      The server claims a conversation with one atomic UPDATE before
--      running a turn and clears it afterwards, so the same conversation
--      open in two windows cannot run two turns at once. A claim older than
--      5 minutes counts as released (crashed request).
--   3. agent_messages.cache_read_tokens, cache_write_tokens: prompt-cache
--      token counts per model call, for cost measurement.
--
-- Until this is applied:
--   * scans still save (record_scan ignores unknown keys), with v2 issues in
--     the existing `issues` column; the score breakdown is not stored, and
--     the report says the breakdown is unavailable;
--   * Ari Agent answers "not available" (it needs the new agent columns).
--
-- How to run: Supabase SQL Editor (AriClear project), after
-- 20261204000000_ari_agent.sql. Safe while the app is live. Re-runnable.
--
-- Verify afterwards:
--   select column_name from information_schema.columns
--   where table_schema = 'public'
--     and ((table_name = 'scans' and column_name in ('scoring_version', 'analysis'))
--       or (table_name = 'agent_conversations' and column_name = 'turn_started_at')
--       or (table_name = 'agent_messages' and column_name in ('cache_read_tokens', 'cache_write_tokens')))
--   order by 1;
--   -- expect 5 rows
--   select pg_get_functiondef('public.record_scan(uuid, text, text, integer, integer, jsonb)'::regprocedure)
--     like '%scoring_version%';
--   -- expect: true
--
-- Rollback (loses the stored breakdowns of v2 scans; scores stay):
--   re-run section 5 of 20261117000000_retention.sql (previous record_scan), then
--   alter table public.scans drop column if exists analysis, drop column if exists scoring_version;
--   alter table public.agent_conversations drop column if exists turn_started_at;
--   alter table public.agent_messages drop column if exists cache_read_tokens,
--     drop column if exists cache_write_tokens;

begin;

-- ─── 1. Scoring version and analysis on scans ───────────────────────────────

alter table public.scans
	add column if not exists scoring_version integer
		check (scoring_version is null or scoring_version between 1 and 100),
	add column if not exists analysis jsonb
		check (analysis is null or pg_column_size(analysis) < 262144);

comment on column public.scans.scoring_version is
	'Scoring methodology. NULL or 1 = legacy (model-picked scores); 2 = rubric computed in code.';
comment on column public.scans.analysis is
	'Scoring v2: score breakdown, technical checks and review coverage (lib/report/canonical StoredAnalysis).';

-- ─── 2. record_scan writes the new columns ──────────────────────────────────
-- Same as 20261117000000_retention.sql section 5, plus scoring_version and
-- analysis.

create or replace function public.record_scan(
	p_user_id uuid,
	p_domain text,
	p_url text,
	p_max_sites integer,
	p_max_lifetime_scans integer, -- NULL = unlimited
	p_scan jsonb
)
returns table (status text, scan_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_id uuid;
	v_domain text := normalize_domain(p_domain);
	r scans%rowtype;
begin
	v_status := claim_scan(p_user_id, v_domain, p_url, p_max_sites, p_max_lifetime_scans);
	if v_status <> 'ok' then
		return query select v_status, null::uuid;
		return;
	end if;

	r := jsonb_populate_record(null::scans, p_scan);

	insert into scans (
		user_id, domain, url,
		overall_score, human_score, ai_score, technical_score,
		human_clarity_description, human_value_prop, human_audience, human_confusions,
		ai_comprehension, ai_indexer_read, ai_missing_keywords,
		suggested_headline, suggested_subheadline, suggested_cta,
		action_plan, ai_prompt, issues, checklist, suggestions,
		scoring_version, analysis
	) values (
		p_user_id, v_domain, p_url,
		coalesce(r.overall_score, 0), coalesce(r.human_score, 0), coalesce(r.ai_score, 0),
		r.technical_score,
		r.human_clarity_description, r.human_value_prop, r.human_audience,
		coalesce(r.human_confusions, '[]'::jsonb),
		r.ai_comprehension, r.ai_indexer_read, coalesce(r.ai_missing_keywords, '[]'::jsonb),
		r.suggested_headline, r.suggested_subheadline, r.suggested_cta,
		coalesce(r.action_plan, '[]'::jsonb), r.ai_prompt,
		coalesce(r.issues, '[]'::jsonb), coalesce(r.checklist, '[]'::jsonb),
		coalesce(r.suggestions, '[]'::jsonb),
		r.scoring_version, r.analysis
	)
	returning id into v_id;

	return query select 'ok'::text, v_id;
end;
$$;

revoke all on function public.record_scan(uuid, text, text, integer, integer, jsonb)
	from public, anon, authenticated;
grant execute on function public.record_scan(uuid, text, text, integer, integer, jsonb)
	to service_role;

-- ─── 3. Agent turn lock ─────────────────────────────────────────────────────

alter table public.agent_conversations
	add column if not exists turn_started_at timestamptz;

comment on column public.agent_conversations.turn_started_at is
	'Set while a turn is running (claimed atomically by the server); NULL when idle.';

-- ─── 4. Prompt-cache token counts ───────────────────────────────────────────

alter table public.agent_messages
	add column if not exists cache_read_tokens integer check (cache_read_tokens is null or cache_read_tokens >= 0),
	add column if not exists cache_write_tokens integer check (cache_write_tokens is null or cache_write_tokens >= 0);

commit;
