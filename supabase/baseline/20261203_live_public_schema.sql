-- supabase/baseline/20261203_live_public_schema.sql
--
-- READ-ONLY SNAPSHOT of the production `public` schema (structure only, no
-- data), taken 2026-12-03 with:
--   supabase db dump --linked --schema public -f <file>
-- Project: AriClear (Supabase). Postgres 17.
--
-- Why it exists: the base tables (scans, user_subscriptions, user_websites,
-- plan_requests, ...) were created by hand before migrations were tracked, so
-- no migration creates them. This file is the reproducible baseline: apply it
-- to an EMPTY database (local/staging), then nothing else is needed - every
-- migration in supabase/migrations/ up to 20261118000000 is already included
-- (verified 2026-12-03, see docs/phases/PHASE-01.md).
--
-- Do NOT run this against production. Re-generate it after schema changes.
-- Legacy, unused-by-code tables are included as they exist in production:
-- admin_users, questions, comments, video_jobs.




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."apply_purchase"("p_event_id" "text", "p_event_type" "text", "p_user_id" "uuid", "p_tier" "text", "p_websites" integer, "p_term_months" integer, "p_session_id" "text", "p_payment_intent_id" "text", "p_customer_id" "text", "p_amount_total" integer, "p_currency" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
	v_sub user_subscriptions%rowtype;
	v_active boolean;
	v_rank_current integer;
	v_rank_new integer;
	v_start timestamptz;
	v_end timestamptz;
begin
	if p_tier not in ('starter', 'pro') then
		raise exception 'apply_purchase: invalid tier %', p_tier;
	end if;

	insert into stripe_events (id, type)
	values (p_event_id, p_event_type)
	on conflict (id) do nothing;
	if not found then
		return 'duplicate_event';
	end if;

	if exists (select 1 from purchases where stripe_session_id = p_session_id) then
		return 'duplicate_session';
	end if;

	select * into v_sub
	from user_subscriptions
	where user_id = p_user_id
	for update;

	if not found then
		insert into user_subscriptions (user_id, tier, websites_limit)
		values (p_user_id, 'free', 1)
		returning * into v_sub;
	end if;

	v_active := v_sub.tier in ('starter', 'pro')
		and (
			v_sub.plan_expires_at > now()
			or (v_sub.is_comp and v_sub.plan_expires_at is null)
		);
	v_rank_current := case v_sub.tier when 'pro' then 2 when 'starter' then 1 else 0 end;
	v_rank_new := case p_tier when 'pro' then 2 else 1 end;

	if v_active and v_rank_current > v_rank_new then
		insert into purchases (
			user_id, tier, status, stripe_session_id, stripe_payment_intent_id,
			amount_total, currency
		) values (
			p_user_id, p_tier, 'needs_review', p_session_id, p_payment_intent_id,
			p_amount_total, p_currency
		);
		return 'needs_review';
	end if;

	if v_active and v_rank_current = v_rank_new and v_sub.plan_expires_at is not null then
		v_start := v_sub.plan_expires_at;
	else
		v_start := now();
	end if;
	v_end := v_start + make_interval(months => p_term_months);

	update user_subscriptions
	set tier = p_tier,
		-- Keep a higher custom limit (Legion) while the plan is active.
		websites_limit = greatest(
			p_websites,
			case when v_active then coalesce(v_sub.websites_limit, 0) else 0 end
		),
		plan_expires_at = v_end,
		is_comp = false,
		trial_expires_at = null,
		stripe_customer_id = coalesce(p_customer_id, stripe_customer_id)
	where user_id = p_user_id;

	insert into purchases (
		user_id, tier, status, stripe_session_id, stripe_payment_intent_id,
		amount_total, currency, period_start, period_end
	) values (
		p_user_id, p_tier, 'applied', p_session_id, p_payment_intent_id,
		p_amount_total, p_currency, v_start, v_end
	);

	return 'applied';
end;
$$;


ALTER FUNCTION "public"."apply_purchase"("p_event_id" "text", "p_event_type" "text", "p_user_id" "uuid", "p_tier" "text", "p_websites" integer, "p_term_months" integer, "p_session_id" "text", "p_payment_intent_id" "text", "p_customer_id" "text", "p_amount_total" integer, "p_currency" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_add_website"("p_user_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
declare
  v_current_count integer;
  v_limit integer;
begin
  -- Get current count
  select count(distinct domain) into v_current_count
  from user_websites
  where user_id = p_user_id;
  
  -- Get limit
  select websites_limit into v_limit
  from user_subscriptions
  where user_id = p_user_id;
  
  -- Return true if under limit
  return v_current_count < v_limit;
end;
$$;


ALTER FUNCTION "public"."can_add_website"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
	v_used integer;
	v_sites integer;
	v_domain text := normalize_domain(p_domain);
begin
	select scans_used_total into v_used
	from user_subscriptions
	where user_id = p_user_id
	for update;

	if not found then
		return 'no_subscription';
	end if;

	if p_max_lifetime_scans is not null and v_used >= p_max_lifetime_scans then
		return 'scan_limit';
	end if;

	if exists (
		select 1 from user_websites
		where user_id = p_user_id and domain = v_domain
	) then
		update user_websites
		set last_scanned_at = now()
		where user_id = p_user_id and domain = v_domain;
	else
		select count(*) into v_sites
		from user_websites
		where user_id = p_user_id;

		if v_sites >= p_max_sites then
			return 'site_limit';
		end if;

		insert into user_websites (user_id, domain, url, last_scanned_at)
		values (p_user_id, v_domain, p_url, now());
	end if;

	update user_subscriptions
	set scans_used_total = scans_used_total + 1
	where user_id = p_user_id;

	return 'ok';
end;
$$;


ALTER FUNCTION "public"."claim_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_user_website_on_scan_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
	if not exists (
		select 1 from scans
		where user_id = old.user_id
			and domain = old.domain
	) then
		delete from user_websites
		where user_id = old.user_id
			and domain = old.domain;
	end if;
	return old;
end;
$$;


ALTER FUNCTION "public"."cleanup_user_website_on_scan_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."due_rescans"("p_limit" integer, "p_min_age" interval) RETURNS TABLE("user_id" "uuid", "domain" "text", "url" "text", "last_scanned_at" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
	select w.user_id, w.domain, w.url, w.last_scanned_at
	from user_websites w
	join user_subscriptions s on s.user_id = w.user_id
	where s.tier in ('starter', 'pro')
		and (s.plan_expires_at > now() or (s.is_comp and s.plan_expires_at is null))
		and (w.last_scanned_at is null or w.last_scanned_at < now() - p_min_age)
	order by w.last_scanned_at asc nulls first
	limit greatest(0, least(p_limit, 100))
$$;


ALTER FUNCTION "public"."due_rescans"("p_limit" integer, "p_min_age" interval) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_subscription"("p_user_id" "uuid") RETURNS TABLE("tier" "text", "websites_limit" integer, "websites_used" integer, "trial_expires_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
begin
  return query
  select 
    s.tier,
    s.websites_limit,
    coalesce(w.website_count, 0)::integer as websites_used,
    s.trial_expires_at
  from user_subscriptions s
  left join user_website_counts w on w.user_id = s.user_id
  where s.user_id = p_user_id;
end;
$$;


ALTER FUNCTION "public"."get_user_subscription"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
	insert into public.user_subscriptions (user_id, tier, websites_limit)
	values (new.id, 'free', 1)
	on conflict (user_id) do nothing;
	return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."normalize_domain"("p" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public'
    AS $$
	select regexp_replace(rtrim(lower(btrim(p)), '.'), '^www\.', '')
$$;


ALTER FUNCTION "public"."normalize_domain"("p" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rate_limit_hit"("p_key" "text", "p_max" integer, "p_window_seconds" integer) RETURNS TABLE("allowed" boolean, "retry_after_seconds" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
	v_window timestamptz;
	v_hits integer;
begin
	if p_window_seconds < 1 or p_max < 0 then
		raise exception 'rate_limit_hit: invalid arguments';
	end if;

	v_window := to_timestamp(
		floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
	);

	insert into rate_limits as rl (key, window_start, hits)
	values (p_key, v_window, 1)
	on conflict (key, window_start)
	do update set hits = rl.hits + 1
	returning rl.hits into v_hits;

	-- Opportunistic cleanup (about 1 call in 100). Longest window is 1 day.
	if random() < 0.01 then
		delete from rate_limits where window_start < now() - interval '2 days';
	end if;

	return query select
		v_hits <= p_max,
		greatest(
			0,
			ceil(extract(epoch from (v_window + make_interval(secs => p_window_seconds) - now())))::integer
		);
end;
$$;


ALTER FUNCTION "public"."rate_limit_hit"("p_key" "text", "p_max" integer, "p_window_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer, "p_scan" "jsonb") RETURNS TABLE("status" "text", "scan_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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
		action_plan, ai_prompt, issues, checklist, suggestions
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
		coalesce(r.suggestions, '[]'::jsonb)
	)
	returning id into v_id;

	return query select 'ok'::text, v_id;
end;
$$;


ALTER FUNCTION "public"."record_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer, "p_scan" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."revoke_purchase"("p_event_id" "text", "p_event_type" "text", "p_payment_intent_id" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
	v_purchase purchases%rowtype;
	v_expires timestamptz;
begin
	insert into stripe_events (id, type)
	values (p_event_id, p_event_type)
	on conflict (id) do nothing;
	if not found then
		return 'duplicate_event';
	end if;

	select * into v_purchase
	from purchases
	where stripe_payment_intent_id = p_payment_intent_id
		and status = 'applied'
	for update;

	if not found then
		return 'not_found';
	end if;

	select plan_expires_at into v_expires
	from user_subscriptions
	where user_id = v_purchase.user_id
	for update;

	if v_expires is distinct from v_purchase.period_end then
		update purchases set status = 'needs_review' where id = v_purchase.id;
		return 'needs_review';
	end if;

	update user_subscriptions
	set plan_expires_at = greatest(v_purchase.period_start, now())
	where user_id = v_purchase.user_id;

	update purchases set status = 'refunded' where id = v_purchase.id;
	return 'revoked';
end;
$$;


ALTER FUNCTION "public"."revoke_purchase"("p_event_id" "text", "p_event_type" "text", "p_payment_intent_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."update_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."admin_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "label" "text",
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."admin_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "question_id" "uuid",
    "author_id" "uuid" DEFAULT "auth"."uid"(),
    "content" "text" NOT NULL,
    "is_expert" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "author_name" "text"
);


ALTER TABLE "public"."comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."plan_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "plan" "text" NOT NULL,
    "websites" integer NOT NULL,
    "url" "text",
    "source_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "contacted_at" timestamp with time zone,
    "notes" "text",
    "phone" "text",
    "status" "text" DEFAULT 'new'::"text" NOT NULL,
    CONSTRAINT "plan_requests_status_check" CHECK (("status" = ANY (ARRAY['new'::"text", 'contacted'::"text", 'won'::"text", 'lost'::"text"])))
);


ALTER TABLE "public"."plan_requests" OWNER TO "postgres";


COMMENT ON COLUMN "public"."plan_requests"."status" IS 'Lead status, updated by hand: new -> contacted -> won | lost.';



CREATE TABLE IF NOT EXISTS "public"."purchases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tier" "text" NOT NULL,
    "status" "text" NOT NULL,
    "stripe_session_id" "text" NOT NULL,
    "stripe_payment_intent_id" "text",
    "amount_total" integer,
    "currency" "text",
    "period_start" timestamp with time zone,
    "period_end" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "purchases_status_check" CHECK (("status" = ANY (ARRAY['applied'::"text", 'needs_review'::"text", 'refunded'::"text"]))),
    CONSTRAINT "purchases_tier_check" CHECK (("tier" = ANY (ARRAY['starter'::"text", 'pro'::"text"])))
);


ALTER TABLE "public"."purchases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."questions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" DEFAULT "auth"."uid"(),
    "title" "text" NOT NULL,
    "url" "text",
    "message" "text" NOT NULL,
    "status" "text" DEFAULT 'waiting'::"text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."questions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rate_limits" (
    "key" "text" NOT NULL,
    "window_start" timestamp with time zone NOT NULL,
    "hits" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."rate_limits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rewrite_tests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "scan_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "headline" "text" NOT NULL,
    "subheadline" "text",
    "cta" "text",
    "before_score" integer NOT NULL,
    "after_score" integer NOT NULL,
    "baseline_source" "text" NOT NULL,
    "result" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "rewrite_tests_after_score_check" CHECK ((("after_score" >= 0) AND ("after_score" <= 100))),
    CONSTRAINT "rewrite_tests_baseline_source_check" CHECK (("baseline_source" = ANY (ARRAY['live'::"text", 'saved'::"text"]))),
    CONSTRAINT "rewrite_tests_before_score_check" CHECK ((("before_score" >= 0) AND ("before_score" <= 100)))
);


ALTER TABLE "public"."rewrite_tests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scans" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "url" "text" NOT NULL,
    "overall_score" integer NOT NULL,
    "human_score" integer NOT NULL,
    "ai_score" integer NOT NULL,
    "human_clarity_description" "text",
    "human_value_prop" "text",
    "human_audience" "text",
    "human_confusions" "jsonb" DEFAULT '[]'::"jsonb",
    "ai_comprehension" "text",
    "ai_indexer_read" "text",
    "ai_missing_keywords" "jsonb" DEFAULT '[]'::"jsonb",
    "suggested_headline" "text",
    "suggested_subheadline" "text",
    "suggested_cta" "text",
    "action_plan" "jsonb" DEFAULT '[]'::"jsonb",
    "ai_prompt" "text",
    "issues" "jsonb" DEFAULT '[]'::"jsonb",
    "checklist" "jsonb" DEFAULT '[]'::"jsonb",
    "suggestions" "jsonb" DEFAULT '[]'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "technical_score" integer,
    CONSTRAINT "scans_technical_score_check" CHECK ((("technical_score" IS NULL) OR (("technical_score" >= 0) AND ("technical_score" <= 100))))
);


ALTER TABLE "public"."scans" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stripe_events" (
    "id" "text" NOT NULL,
    "type" "text" NOT NULL,
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."stripe_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tier" "text" DEFAULT 'free'::"text" NOT NULL,
    "websites_limit" integer DEFAULT 1 NOT NULL,
    "trial_expires_at" timestamp with time zone,
    "trial_websites_requested" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "plan_expires_at" timestamp with time zone,
    "is_comp" boolean DEFAULT false NOT NULL,
    "stripe_customer_id" "text",
    "scans_used_total" integer DEFAULT 0 NOT NULL,
    "email_digest" boolean DEFAULT true NOT NULL,
    CONSTRAINT "user_subscriptions_tier_check" CHECK (("tier" = ANY (ARRAY['free'::"text", 'trial'::"text", 'starter'::"text", 'pro'::"text", 'business'::"text", 'agency'::"text"])))
);


ALTER TABLE "public"."user_subscriptions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."user_subscriptions"."plan_expires_at" IS 'End of the paid 6-month term. NULL with is_comp = true means no expiry.';



COMMENT ON COLUMN "public"."user_subscriptions"."is_comp" IS 'Complimentary (hand-granted) plan, not paid through Stripe.';



COMMENT ON COLUMN "public"."user_subscriptions"."scans_used_total" IS 'Lifetime scans claimed. Never decremented (deleting a scan does not refund it).';



CREATE TABLE IF NOT EXISTS "public"."user_websites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "url" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_scanned_at" timestamp with time zone
);


ALTER TABLE "public"."user_websites" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."user_website_counts" AS
 SELECT "user_id",
    "count"(DISTINCT "domain") AS "website_count"
   FROM "public"."user_websites"
  GROUP BY "user_id";


ALTER VIEW "public"."user_website_counts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."video_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "scan_id" "uuid",
    "url" "text" NOT NULL,
    "style" "text" NOT NULL,
    "format" "text" NOT NULL,
    "script" "jsonb" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text",
    "cloudinary_url" "text",
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."video_jobs" OWNER TO "postgres";


ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."plan_requests"
    ADD CONSTRAINT "plan_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE "public"."plan_requests"
    ADD CONSTRAINT "plan_requests_plan_check" CHECK (("plan" = ANY (ARRAY['starter'::"text", 'pro'::"text", 'legion'::"text"]))) NOT VALID;



ALTER TABLE "public"."plan_requests"
    ADD CONSTRAINT "plan_requests_websites_check" CHECK ((("websites" >= 1) AND ("websites" <= 1000))) NOT VALID;



ALTER TABLE ONLY "public"."purchases"
    ADD CONSTRAINT "purchases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchases"
    ADD CONSTRAINT "purchases_stripe_session_id_key" UNIQUE ("stripe_session_id");



ALTER TABLE ONLY "public"."questions"
    ADD CONSTRAINT "questions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rate_limits"
    ADD CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key", "window_start");



ALTER TABLE ONLY "public"."rewrite_tests"
    ADD CONSTRAINT "rewrite_tests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scans"
    ADD CONSTRAINT "scans_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stripe_events"
    ADD CONSTRAINT "stripe_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."user_websites"
    ADD CONSTRAINT "user_websites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_websites"
    ADD CONSTRAINT "user_websites_user_id_domain_key" UNIQUE ("user_id", "domain");



ALTER TABLE ONLY "public"."video_jobs"
    ADD CONSTRAINT "video_jobs_pkey" PRIMARY KEY ("id");



CREATE INDEX "plan_requests_created_at_idx" ON "public"."plan_requests" USING "btree" ("created_at" DESC);



CREATE INDEX "purchases_user_id_idx" ON "public"."purchases" USING "btree" ("user_id");



CREATE INDEX "rewrite_tests_scan_idx" ON "public"."rewrite_tests" USING "btree" ("scan_id", "created_at" DESC);



CREATE INDEX "scans_created_at_idx" ON "public"."scans" USING "btree" ("created_at" DESC);



CREATE INDEX "scans_domain_idx" ON "public"."scans" USING "btree" ("domain");



CREATE INDEX "scans_user_domain_created_idx" ON "public"."scans" USING "btree" ("user_id", "domain", "created_at" DESC);



CREATE INDEX "scans_user_id_idx" ON "public"."scans" USING "btree" ("user_id");



CREATE INDEX "user_subscriptions_user_id_idx" ON "public"."user_subscriptions" USING "btree" ("user_id");



CREATE INDEX "user_websites_domain_idx" ON "public"."user_websites" USING "btree" ("domain");



CREATE INDEX "user_websites_user_id_idx" ON "public"."user_websites" USING "btree" ("user_id");



CREATE OR REPLACE TRIGGER "trigger_cleanup_user_website" AFTER DELETE ON "public"."scans" FOR EACH ROW EXECUTE FUNCTION "public"."cleanup_user_website_on_scan_delete"();



CREATE OR REPLACE TRIGGER "update_scans_updated_at" BEFORE UPDATE ON "public"."scans" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_user_subscriptions_updated_at" BEFORE UPDATE ON "public"."user_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "video_jobs_updated_at" BEFORE UPDATE ON "public"."video_jobs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchases"
    ADD CONSTRAINT "purchases_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."questions"
    ADD CONSTRAINT "questions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."rewrite_tests"
    ADD CONSTRAINT "rewrite_tests_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rewrite_tests"
    ADD CONSTRAINT "rewrite_tests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scans"
    ADD CONSTRAINT "scans_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_websites"
    ADD CONSTRAINT "user_websites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."video_jobs"
    ADD CONSTRAINT "video_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



CREATE POLICY "Service role full access on comments" ON "public"."comments" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Service role full access on questions" ON "public"."questions" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Users can delete own scans" ON "public"."scans" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own purchases" ON "public"."purchases" FOR SELECT TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own rewrite tests" ON "public"."rewrite_tests" FOR SELECT TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own scans" ON "public"."scans" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own subscription" ON "public"."user_subscriptions" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own websites" ON "public"."user_websites" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users insert comments on own questions" ON "public"."comments" FOR INSERT WITH CHECK (("question_id" IN ( SELECT "questions"."id"
   FROM "public"."questions"
  WHERE ("questions"."user_id" = "auth"."uid"()))));



CREATE POLICY "Users insert own questions" ON "public"."questions" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users insert own video jobs" ON "public"."video_jobs" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users read comments on own questions" ON "public"."comments" FOR SELECT USING (("question_id" IN ( SELECT "questions"."id"
   FROM "public"."questions"
  WHERE ("questions"."user_id" = "auth"."uid"()))));



CREATE POLICY "Users read own questions" ON "public"."questions" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users see own video jobs" ON "public"."video_jobs" FOR SELECT USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."admin_users" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "admin_users: users read own row" ON "public"."admin_users" FOR SELECT USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."plan_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."purchases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."questions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rate_limits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rewrite_tests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scans" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."stripe_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_websites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."video_jobs" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."apply_purchase"("p_event_id" "text", "p_event_type" "text", "p_user_id" "uuid", "p_tier" "text", "p_websites" integer, "p_term_months" integer, "p_session_id" "text", "p_payment_intent_id" "text", "p_customer_id" "text", "p_amount_total" integer, "p_currency" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."apply_purchase"("p_event_id" "text", "p_event_type" "text", "p_user_id" "uuid", "p_tier" "text", "p_websites" integer, "p_term_months" integer, "p_session_id" "text", "p_payment_intent_id" "text", "p_customer_id" "text", "p_amount_total" integer, "p_currency" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_add_website"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_add_website"("p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_user_website_on_scan_delete"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_user_website_on_scan_delete"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_user_website_on_scan_delete"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."due_rescans"("p_limit" integer, "p_min_age" interval) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."due_rescans"("p_limit" integer, "p_min_age" interval) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_user_subscription"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_subscription"("p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."normalize_domain"("p" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."normalize_domain"("p" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."normalize_domain"("p" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."rate_limit_hit"("p_key" "text", "p_max" integer, "p_window_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rate_limit_hit"("p_key" "text", "p_max" integer, "p_window_seconds" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer, "p_scan" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_scan"("p_user_id" "uuid", "p_domain" "text", "p_url" "text", "p_max_sites" integer, "p_max_lifetime_scans" integer, "p_scan" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."revoke_purchase"("p_event_id" "text", "p_event_type" "text", "p_payment_intent_id" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_purchase"("p_event_id" "text", "p_event_type" "text", "p_payment_intent_id" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";



GRANT ALL ON TABLE "public"."admin_users" TO "anon";
GRANT ALL ON TABLE "public"."admin_users" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_users" TO "service_role";



GRANT ALL ON TABLE "public"."comments" TO "anon";
GRANT ALL ON TABLE "public"."comments" TO "authenticated";
GRANT ALL ON TABLE "public"."comments" TO "service_role";



GRANT ALL ON TABLE "public"."plan_requests" TO "anon";
GRANT ALL ON TABLE "public"."plan_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."plan_requests" TO "service_role";



GRANT ALL ON TABLE "public"."purchases" TO "anon";
GRANT ALL ON TABLE "public"."purchases" TO "authenticated";
GRANT ALL ON TABLE "public"."purchases" TO "service_role";



GRANT ALL ON TABLE "public"."questions" TO "anon";
GRANT ALL ON TABLE "public"."questions" TO "authenticated";
GRANT ALL ON TABLE "public"."questions" TO "service_role";



GRANT ALL ON TABLE "public"."rate_limits" TO "anon";
GRANT ALL ON TABLE "public"."rate_limits" TO "authenticated";
GRANT ALL ON TABLE "public"."rate_limits" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."rewrite_tests" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."rewrite_tests" TO "authenticated";
GRANT ALL ON TABLE "public"."rewrite_tests" TO "service_role";



GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scans" TO "anon";
GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scans" TO "authenticated";
GRANT ALL ON TABLE "public"."scans" TO "service_role";



GRANT ALL ON TABLE "public"."stripe_events" TO "anon";
GRANT ALL ON TABLE "public"."stripe_events" TO "authenticated";
GRANT ALL ON TABLE "public"."stripe_events" TO "service_role";



GRANT ALL ON TABLE "public"."user_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."user_websites" TO "anon";
GRANT ALL ON TABLE "public"."user_websites" TO "authenticated";
GRANT ALL ON TABLE "public"."user_websites" TO "service_role";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."user_website_counts" TO "anon";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."user_website_counts" TO "authenticated";
GRANT ALL ON TABLE "public"."user_website_counts" TO "service_role";



GRANT ALL ON TABLE "public"."video_jobs" TO "anon";
GRANT ALL ON TABLE "public"."video_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."video_jobs" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







