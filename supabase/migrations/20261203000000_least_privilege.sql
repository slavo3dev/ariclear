-- 20261203000000_least_privilege.sql
-- Phase 01 (security). STATUS: APPLIED in production by the owner (SQL Editor,
-- 2026-12-03). Non-destructive: revokes privileges and
-- drops two legacy write policies. No table, column or row is deleted.
--
-- Why (live schema inspected 2026-12-03, supabase/baseline/):
--   * anon/authenticated hold GRANT ALL on user_subscriptions, user_websites,
--     purchases, plan_requests, stripe_events, rate_limits and admin_users.
--     Today only RLS (no write policy) stops writes. If a write policy were
--     ever added by mistake, users could edit their own plan. The app writes
--     these tables only with the service role or SECURITY DEFINER functions.
--   * TRUNCATE ignores RLS. It is not reachable through the REST API, but no
--     client role needs it.
--   * questions, comments and video_jobs belong to removed features (Ask Ari,
--     video). Their INSERT policies still let any signed-in user add rows
--     through the public API. No code reads or writes them.
--
-- How to run: Supabase SQL Editor (AriClear project). Safe to run while the
-- app is live. Re-runnable.
--
-- Verify afterwards (expect only SELECT/DELETE where the app needs them):
--   select table_name, grantee, privilege_type
--   from information_schema.role_table_grants
--   where table_schema = 'public' and grantee in ('anon','authenticated')
--   order by 1, 2, 3;
--
-- Rollback: GRANT the same privileges back (see the baseline file for the
-- previous grants).

begin;

-- 1. Account and billing tables: users may only read their own rows (RLS).
revoke insert, update, delete, truncate, references, trigger
	on public.user_subscriptions, public.user_websites, public.purchases
	from anon, authenticated;

-- 2. Server-only tables: no client access at all.
revoke all
	on public.plan_requests, public.stripe_events, public.rate_limits, public.admin_users
	from anon, authenticated;

-- 3. Scans and rewrite tests keep SELECT (and DELETE for own scans, used by
--    the history page); TRUNCATE is never needed by a client.
revoke truncate, references, trigger on public.scans, public.rewrite_tests from anon, authenticated;
revoke delete on public.scans from anon;

-- 4. Legacy features (Ask Ari, video): stop new rows from the public API.
--    Existing rows and the tables are kept.
drop policy if exists "Users insert own questions" on public.questions;
drop policy if exists "Users insert comments on own questions" on public.comments;
drop policy if exists "Users insert own video jobs" on public.video_jobs;
revoke insert, update, delete, truncate on public.questions, public.comments, public.video_jobs
	from anon, authenticated;

commit;
