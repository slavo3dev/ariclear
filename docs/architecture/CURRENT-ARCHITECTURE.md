# Current architecture (IMPLEMENTED)

This document describes **only what exists in the code** on `main` (Phase 02.2 committed and deployed) plus the uncommitted Phase 02.3 work (2026-12-05). Planned work is in [TARGET-ARCHITECTURE.md](TARGET-ARCHITECTURE.md) and is labelled **PROPOSED** there. Keep this file in sync with the code (see `AGENTS.md`).

## 1. Overview

AriClear is one Next.js 16 application on Vercel, backed by one Supabase project.

- **Sign-up and access:** users sign up with email and password.
- **Scans:** a user scans a homepage. The server fetches the page safely, parses verifiable evidence (headings, meta, JSON-LD, robots.txt, sitemap, llms.txt), asks `gpt-4o-mini` to rate a rubric with quotes, verifies the quotes, computes the scores in code (scoring v2), runs technical checks on the same evidence, and saves the result atomically.
- **Paid plans:** one-time Stripe payments covering 6 months. They unlock re-scans, technical checks, the rewrite tester, PDF reports and the score trend.
- **Weekly re-scans:** a daily cron re-scans each paid site once a week.

```
Browser ──► proxy.ts (auth gate) ──► app/** pages (React 19)
   │
   └──► app/api/** route handlers ──► lib/** (analysis, entitlements, billing, security)
                                       ├─► Supabase (Postgres + Auth)      [service role / user client]
                                       ├─► OpenAI gpt-4o-mini              [every scan]
                                       ├─► Anthropic Claude                [Legion scans, brand beta]
                                       ├─► Stripe                          [checkout, webhook]
                                       └─► target website                  [via safeFetch only]
Vercel Cron (daily 07:00 UTC) ──► /api/cron/rescan
```

## 2. Stack

Next.js 16.0.7 (App Router; `proxy.ts` = middleware), React 19.2, TypeScript 5, Tailwind CSS 4 (tokens in `app/globals.css`), Supabase (`@supabase/ssr`, `supabase-js`), Stripe 23, `openai` 6, `@anthropic-ai/sdk` 1.4, cheerio, jsPDF (loaded on demand), Vitest 3 (tests). Package manager: pnpm 10.

## 3. Code layout

| Path | Contents |
|---|---|
| `app/` | Pages, `app/api/**/route.ts` handlers, `app/components/**` UI |
| `lib/analysis/` | `runScan` (pipeline), `extractPage`, `siteEvidence` (parsed facts + robots/sitemap/llms side fetches), `evidenceCheck` (quote verification), `taxonomy` (issue enums), `reportPrompt` (prompt + strict schema), `claudeScan` and `combineReports` (two-model), `technicalChecks`, `scanRow` (verify → score → DB row), `fetchFailure`, `untrusted` (prompt fencing) |
| `lib/scoring/` | Rubric scoring v2: `rubric.ts` (criteria, maths), `types.ts` (versions, breakdown). See [SCORING-ENGINE.md](SCORING-ENGINE.md) |
| `lib/ai/limits.ts` | AI timeouts, output caps and daily limits (env-configurable) |
| `lib/score.ts` | `clampScore`, `overallScore`, score bands and colours (single source of truth) |
| `lib/entitlements.ts` / `.server.ts` | Plans, limits, gates (pure) / loading and `record_scan` (server) |
| `lib/security/` | `safeFetch` (SSRF guard), `rateLimit` (Upstash → Supabase → memory) |
| `lib/billing/stripe.ts` | Stripe client, price ids |
| `lib/brand/` | Brand alignment beta (Claude Haiku) |
| `lib/agent/` | Ari Agent: services, tools, executor, Claude adapter, orchestrator, conversations, page context (`pageContext`, `services/context`), form action registry (`actions`), cost estimate (`cost`) (see [AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md)) |
| `app/components/agent/` | Global Ari assistant: provider, panel, chat hook, form proposal card (see [AGENTIC-UI.md](AGENTIC-UI.md)) |
| `lib/email/` | Score digest and unsubscribe (no provider connected) |
| `lib/report/` | `canonical.ts` (one report model for the scan page, PDF, agent and history), `pdf.ts` + `pdfLayout.ts` (PDF built in the browser, measured pagination), `liveTechnical.ts` |
| `lib/analytics.ts` | GA4 events (browser) |
| `lib/analyticsConfig.ts` | When GA loads: production builds on the production host only (never dev, previews or localhost) |
| `lib/api/sharedGet.ts` | Browser: identical GETs made at the same moment share one request (e.g. `/api/subscription`) |
| `lib/scans/stats.ts` | `/history` statistics (the average uses current-method scans only) and the summary column list |
| `scripts/localdb/` | Isolated local QA database from the baseline plus migrations ([DATABASE-ENVIRONMENTS.md](DATABASE-ENVIRONMENTS.md)) |
| `supabase/baseline/` | Read-only snapshot of the live `public` schema |
| `supabase/migrations/` | Schema changes, applied by hand |
| `tests/` | Vitest: `unit/`, `api/` (route handlers with mocked services) |
| `scripts/eval/` | Scoring eval: labelled fixtures or golden sites; repeatability, accuracy, discrimination (real AI calls) |
| `scripts/agent-doctor.ts` | `pnpm agent:doctor`: read-only check of agent env, tables, columns and model |

## 4. Pages

| Route | Access | Purpose |
|---|---|---|
| `/` | public (signed-in users go to `/dashboard`) | Marketing page and demo scan. Hero buttons link to `/scan` and `/pricing` |
| `/scan` | public page; scanning needs an account | Scan form; after a scan the user goes to `/scan/[id]` |
| `/scan/[id]` | owner | Report: "Ask Ari" buttons, Human Understanding / AI Understanding / overall / technical scores, "AI Visibility: not measured", issues with category, severity and evidence (each with "Ask Ari about this issue"), score breakdown (v2; legacy note for v1), human and AI read, suggested copy, rewrite tester\*, technical checks\* (stored at scan time, or live), action plan, AI prompt, PDF\* |
| `/dashboard` | signed in | Site cards, score changes, re-scan, brand card, "Ask Ari" button |
| `/history` | signed in | Scans by domain, trend chart\* |
| `/brand-awareness` | signed in | Brand alignment beta |
| `/agent` | signed in | Ari Agent (beta): chat over the user's saved scans; `?c=<id>` opens a conversation, `?ask=<key>&scan=<id>` comes from a report or the dashboard |
| `/pricing` | public | Plans; Stripe checkout; Legion quote form |
| `/billing/success`, `/billing/cancel` | public (noindex) | After checkout |
| `/verify-email`, `/reset-password`, `/confirm`, `/auth-error` | public (noindex) | Auth email flows |
| `/privacy`, `/terms`, `/refund` | public | Legal (draft banner until `LEGAL_REVIEWED`) |
| `not-found` | — | 404 page |

**Global Ari assistant** (signed in, every page except `/agent` and auth/legal pages): floating button, resizable right panel (mobile drawer), same conversations and backend as `/agent`, contextual suggestions from the page, and form proposals on `/scan`, the report's rewrite tester and `/brand-awareness`. Mounted in `app/layout.tsx`.

\* paid feature, enforced by the API.

## 5. API

| Route | Auth | Limits | Notes |
|---|---|---|---|
| `POST /api/analyze` | session | 10/min, `AI_SCANS_PER_DAY`/day per user; two-model capped by `AI_TWO_MODEL_SCANS_PER_DAY`; fail closed (503) | plan gate, atomic `record_scan`, maxDuration 300; returns `{scanId, scoringVersion, scores}` |
| `POST /api/demo-scan` | public | 3/min and 15/day per IP; `DEMO_DAILY_CAP` site-wide; fail closed | 30 s model timeout |
| `POST /api/auth/signup`, `login`, `reset` | public | per IP and/or email | |
| `POST /api/auth/update-password` | session | 5/h per user, 10/h per IP | validated; generic errors |
| `GET /api/auth/confirm` | public | — | redirects to `next` or `/auth-error` |
| `GET /api/auth/user`, `POST /api/auth/logout` | cookie | — | |
| `GET /api/scans`, `/api/scans/limit`, `/api/scans/stats` | session | — | RLS. `GET /api/scans?view=summary` returns only scores, dates, issues and checklist (dashboard, brand page). `stats.averageScore` covers current-method scans only (`null` if none) with `averageBasis` |
| `GET/PATCH/DELETE /api/scans/[id]` | owner | — | PATCH = checklist |
| `GET /api/scans/[id]/report` | owner + `pdf` | — | returns `{report}` (canonical model) with live technical checks attached when they finish in ~8 s |
| `GET /api/scans/[id]/technical` | owner + `technicalChecks` | 10/min | |
| `POST /api/scans/[id]/rewrite-test` | owner + `rewriteTest` | 6/min, 60/day; fail closed | |
| `POST /api/brand-awareness/analyze` | session | 5/min, `AI_BRAND_CHECKS_PER_DAY`/day; fail closed | |
| `POST /api/agent/chat` | session | 10/min (every request); per day `AI_AGENT_MESSAGES_PER_DAY_FREE` (15) or `_PAID` (100), counted only for turns that run (not for 404/409); 40 tool calls/min | streams NDJSON; conversation must be the user's; optional `context` (page context, verified on the server); 409 `busy` while a turn runs; limits fail closed; outside production a 503 caused by a missing table adds a `hint` naming the migrations; maxDuration 300 |
| `GET /api/agent/conversations` | session | 60/min | own conversations |
| `GET/PATCH/DELETE /api/agent/conversations/[id]` | owner | 60/min | open, rename, delete (the page asks to confirm) |
| `POST /api/billing/checkout` | session | 5/min | |
| `POST /api/billing/webhook` | Stripe signature | — | idempotent |
| `GET /api/cron/rescan` | `Bearer CRON_SECRET` | — | |
| `GET/POST /api/email/unsubscribe` | HMAC token | — | |
| `POST /api/plan-request` | public | 5 per 10 min per IP | Legion and plan leads |
| `GET /api/subscription` | session | — | |

## 6. Scan pipeline (`lib/analysis/runScan.ts`, scoring v2)

Details: [SCORING-ENGINE.md](SCORING-ENGINE.md).

1. **Fetch once:** `safeFetch(url)`, with a 10 s timeout, a 2 MB cap and 3 redirects (each hop re-checked). No JavaScript is rendered.
2. **Evidence** (`gatherSiteEvidence`): title, meta, robots meta, canonical, lang, viewport, H1/H2, Open Graph, JSON-LD (types, business type, address/phone/hours, parse errors), raw text size, image alt, links. Side fetches: robots.txt, sitemap, llms.txt. A failed side fetch is `unknown`, never "missing".
3. **Extract** (`extractPage`): visible text, up to 12,000 characters reviewed (`REVIEW_CHARS`). Elements marked `hidden`, `aria-hidden="true"`, `display:none` or `data-nosnippet` (sample/demo content) are skipped, so they are never reviewed or quoted. Bot-check and empty pages are refused and not counted against the plan.
4. **Model assessment:** `gpt-4o-mini` with a strict JSON schema. It rates 8 rubric criteria from 0 to 4 with exact quotes, and lists issues in semantic categories only. The verified facts and the fenced page text are given; there is no score anchoring. **Legion:** Claude Opus reviews in parallel; per-criterion ratings are averaged in code and Claude merges only the text.
5. **Verify and score** (`buildAnalysis`): quotes checked against the page (a rating of 3+ with no verified quote is capped at 2); unverified evidence removed; absence claims dropped on truncated pages; visual claims (size, colour, contrast, placement) dropped; "missing" keywords that are on the page removed. Model findings are always `inferred` (a verified quote is evidence kind `page_text`); only checks are `confirmed`. Four AI criteria are measured from the evidence. Each criterion stores why points were lost (`gap`) and how to earn them (`fix`); measured criteria store every sub-check. Every lost AI Understanding point not covered by another issue becomes a `gap-…` issue with a fix. Pillar scores are rubric point sums; `overall = overallScore(human, ai)`, the mean of the rounded pillar scores, rounded half up (the report prints the formula).
6. **Technical checks** (`technicalReportFromEvidence`): 17 checks from the same evidence (status pass/warn/fail/unknown; unknown is excluded from the score). Saved as `technical_score` and in `analysis.technical`; **not** part of the overall score. Technical, accessibility, crawler and structured-data issues come only from these checks.
7. **Save:** `record_scan()` atomically checks the plan limits, reserves the site slot, increments the scan count and inserts the row, including `scoring_version` and `analysis` once migration `20261205000000` is applied.

The AI Understanding score measures whether the page can be read and classified. **No AI search engine is queried**; AI Visibility is not measured.

## 6a. Ari Agent (`lib/agent/`, beta)

Full design: [AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md). In short:
1. `POST /api/agent/chat` checks the session, validates the message, applies the per-minute and per-day caps (by plan) and checks that the conversation belongs to the user.
2. A turn lock (`turn_started_at`) stops a second concurrent turn (409). The page context sent by the browser is parsed against a closed schema and verified against the user's own data; the user message is saved with a context block (plan, websites, latest scans, the verified page context and fenced form values).
3. The orchestrator calls Claude (`ANTHROPIC_AGENT_MODEL`, default `claude-opus-5-5`, effort medium, server-side refusal fallback, prompt caching) and streams the text.
4. Tool calls go through the executor: the tool must exist, the input is validated against its schema, a rate limit applies, and the tool reads with the user's own Supabase client plus a `user_id` filter. Tools: business overview, portfolio (`get_portfolio`: every site's latest scan with scoring version, scores and open issues; flags mixed versions), latest scan, human understanding, AI understanding, scan history, recommendations, `get_issue`, `get_plan_options`, `open_report`, and the proposals `propose_scan`, `propose_scan_url_fill`, `propose_rewrite_fill`, `propose_brand_fill`.
5. Tool results are capped at 12,000 characters and fenced as untrusted data; up to `AI_AGENT_MAX_STEPS` (6) model calls per message, the last one without tools.
6. The turn (provider-native blocks for replay + provider-independent display parts) is appended to `agent_messages`.

The agent never starts a scan or writes a form: proposals return cards. A scan runs only when the user presses its button (through `POST /api/analyze`); form values are applied only on a click, with undo, and never submitted by the agent. Cancelled turns save nothing. No AI-visibility or competitor tool exists.

## 7. Data (Supabase, `public` schema)

The source of truth is `supabase/baseline/20261203_live_public_schema.sql`, a live snapshot. Migrations up to `20261118000000` are included in it.

| Table | Purpose | Client access (RLS) |
|---|---|---|
| `user_subscriptions` | tier, websites_limit, plan_expires_at, is_comp, scans_used_total, email_digest | SELECT own |
| `user_websites` | sites per user | SELECT own |
| `scans` | one row per scan; `scoring_version` and `analysis` (breakdown, stored checks, review coverage) after migration `20261205000000` | SELECT own, DELETE own |
| `rewrite_tests` | rewrite tester attempts | SELECT own |
| `purchases` | Stripe purchases and terms | SELECT own |
| `stripe_events` | webhook idempotency | none |
| `plan_requests` | leads | none |
| `rate_limits` | rate-limit fallback | none |
| `admin_users`, `questions`, `comments`, `video_jobs` | legacy, unused by code | see SECURITY.md |
| `agent_conversations`, `agent_messages` | Ari Agent history (migration `20261204000000`; `turn_started_at` and cache token columns from `20261205000000`) | SELECT own; writes by the server only |

**SECURITY DEFINER functions** (callable by `service_role` only): `record_scan`, `claim_scan`, `apply_purchase`, `revoke_purchase`, `rate_limit_hit`, `due_rescans`.

**Triggers:**
- `handle_new_user` creates the free subscription row for each new user.
- Deleting a site's last scan removes the site.

**Latest applied migrations:** `20261204000000_ari_agent.sql` and `20261205000000_scoring_v2_and_agent_turns.sql` (applied by the owner on 2026-12-05; verified with `pnpm agent:doctor`; `record_scan` check and CLI history repair pending, see [DATABASE-ENVIRONMENTS.md](DATABASE-ENVIRONMENTS.md)).

## 8. Plans (`lib/entitlements.ts`)

| Plan | Tier | Price | Sites | Scans | Paid features |
|---|---|---|---|---|---|
| Free | `free` | $0 | 1 | 1 for life | — |
| Gladiator | `starter` | $39 / 6 months | 1 | unlimited\*\* | yes |
| Centurion | `pro` | $99 / 6 months | 3 | unlimited\*\* | yes |
| Legion | `pro`, `websites_limit` > 3 | quote | 4–1000 | unlimited\*\* | yes, plus two-model scans |

\*\* subject to `AI_SCANS_PER_DAY`.

Comp accounts (`is_comp`, no end date) never expire. An expired plan behaves as free, and saved scans stay readable.

## 9. Background jobs

`/api/cron/rescan` runs daily at 07:00 UTC (`vercel.json`).
- It re-scans paid sites whose last scan is older than `RESCAN_MIN_AGE_DAYS` (default 7), `RESCAN_BATCH` at a time (default 10), two in parallel.
- Legion two-model scans start only in the first 80 s of a run.
- The digest email is built, but **no email provider is connected**: `EMAIL_PROVIDER` is unset or `log`, so nothing is delivered.

## 10. Configuration

All variables are documented in `.env.example`. Required in production:
- the `NEXT_PUBLIC_SUPABASE_ARI_CLEAR_*` URL and anon key
- `SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`
- the `STRIPE_*` variables
- `CRON_SECRET`

`ANTHROPIC_API_KEY` is needed for Legion scans, brand checks and Ari Agent; Upstash is optional. The AI limits (`AI_*`) and `ANTHROPIC_AGENT_MODEL` / `AGENT_PROVIDER` are optional.

## 11. Quality gates

- **CI:** `.github/workflows/ci.yml` runs lint, type check, Vitest and the production build, using placeholder environment values with no secrets.
- **Tests:** 234 tests in 21 files. Phase 02.2 added 97: scoring v2 (evidence, rubric, verification, versions), the canonical report and PDF layout, the report route, page context and verification, the form action registry and proposal tools, fail-closed rate limits, the turn lock and diagnostics. Phase 02 added 47 for the agent (schema validation, tool ownership and rate limits, the loop, the Claude adapter request shape, display helpers, the chat and conversation routes). Phase 01 tests cover entitlements and scan limits, scoring, SSRF, rate limits, AI limits, prompt fencing, the analyze route, auth routes and the proxy, Stripe webhook idempotency, and the scan pipeline end to end with the network mocked.
