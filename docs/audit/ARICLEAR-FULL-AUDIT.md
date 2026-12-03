# AriClear: Product and Technical Audit

**Date:** 2026-12-03
**Commit audited:** `f64a758` on `main`
**Purpose:** a discovery pass before a possible pivot to an AI Visibility platform for local businesses. No code was changed.

> **Snapshot.** This audit describes the code at `f64a758` and is not updated.
> Paths under `doc/` now live in `docs/archive/legacy-2026-11/`. For what has
> changed since, see [Phase 01](../phases/PHASE-01.md) and
> [SECURITY.md](../security/SECURITY.md).

## How to read this document

Every claim carries one of three labels:

- **[V] Verified:** read in the source code, or observed by running the code (build, lint, type check, the eval result files, the HTTP test suites).
- **[A] Assumed:** inferred from the code, but not confirmed against the live systems (production database, Vercel, Stripe, Google Analytics).
- **[U] Unknown:** cannot be decided from the repository alone.

File references are relative to the repo root.

---

## 0. Executive summary

1. **What AriClear is.** A single-page website audit. It fetches one URL and sends the visible text to an LLM, which plays two roles: a first-time visitor and an "AI indexer". It also runs 15 deterministic technical checks. Signed-in users get 0–100 scores, issues, rewritten copy, a rewrite tester, a PDF and weekly re-scans. [V]
2. **It does not measure AI visibility today.** No code asks ChatGPT, Perplexity, Gemini or Google AI Overviews anything. The "AI-SEO score" is gpt-4o-mini's opinion of the page text. The model never sees the page's structured data, robots.txt or llms.txt (`lib/analysis/reportPrompt.ts`, `lib/analysis/runScan.ts`). [V]
3. **There are no local-business features.** The code has nothing for Google Business Profile, NAP consistency, reviews, maps, citations or competitors. A pivot to "AI visibility for local businesses" is **mostly new work**. [V]
4. **What can be reused:**
   - Auth, Stripe one-time billing, entitlements, rate limiting and the SSRF-safe fetcher.
   - Per-site score history plus the weekly re-scan cron.
   - The technical checks (robots rules for AI bots, llms.txt, JSON-LD).
   - The dashboard and report shell.

   All of these are solid and mostly server-enforced. [V]
5. **The scores don't separate strong sites from weak ones.**
   - They are stable: 25 of 30 sites varied by 5 points or less across 3 runs.
   - But sites the eval set expected to score high averaged **42**, while mid sites averaged **48**.
   - 10 of 30 sites scored exactly 45/50.
   - The prompt's line "most sites score 20–55" compresses the scale (`scripts/eval/results/2026-11-16T22-28-32-265Z.json`). [V]
6. **Production-readiness blockers:**
   - Email isn't wired to a provider, so digests are never delivered.
   - The "Reserve my spot" waitlist form, which writes to the mail project's `mailcollection` table, is still in the hero, and its endpoint has no rate limit.
   - The plan-request popup opens on every user's first visit to any page.
   - There are no automated tests and no CI.
   - The base database schema is not in the repo.
   - Almost all docs contradict the code. [V]

---

## 1. Product overview

### 1.1 Purpose and positioning
- **Positioning [V]:** *"Do humans and AI understand your website?"* (`lib/site.ts` `SITE_TITLE`). It analyzes a homepage "like a first-time visitor and like an AI model".
- **The core promise [V]:** clarity (can a human tell what you do in about 5 seconds?) plus AI-readability (can an LLM summarize and classify you?).

### 1.2 Target customers
- **[V] (copy in `WhoItsForSection.tsx` and `PricingSection.tsx`):** founders, SaaS and small-business site owners, marketers and agencies. Legion targets agencies and teams with 4+ sites.
- **[A]:** no local-business segment is targeted anywhere.

### 1.3 Value proposition [V]
- **Free demo:** an instant score with no account.
- **Free account:** 1 full scan.
- **Paid:**
  - concrete fixes and rewritten hero copy
  - a rewrite tester that scores new copy before you publish
  - technical AI-crawler checks and a PDF
  - weekly re-scans with a trend chart and an email digest (the email part is not delivered; see 7.8)

### 1.4 User journey [V]
1. **Landing (`/`):** the anonymous demo scan (`/api/demo-scan`) shows a teaser score. Its "Get the full report free" button opens sign-up.
2. **Sign up:** email + password (`/api/auth/signup`). The verification email links to `/verify-email`, then the user logs in and lands on `/dashboard` (the signed-in home; `proxy.ts` redirects `/` there).
3. **First scan:** the dashboard's empty state goes to `/scan?url=…` and runs `POST /api/analyze`. The scan is saved server-side, and the user is redirected to `/scan/[id]`.
4. **Report (`/scan/[id]`):** scores, issues checklist, human and AI sections, suggested copy, action plan and AI prompt. Paid panels show as locked.
5. **Upgrade:** `/pricing` → Stripe Checkout (one-time payment) → `/billing/success` polls until the webhook grants the plan.
6. **Ongoing use:** re-scan from the dashboard, `/history` trend, the daily cron re-scans paid sites weekly, and `/brand-awareness` (beta).

### 1.5 Business model and plans [V] (`lib/entitlements.ts`)

| Plan | Internal tier | Price | Sites | Term | Notes |
|---|---|---|---|---|---|
| Free | `free` | $0 | 1 | for life | 1 full scan for life |
| Gladiator | `starter` | $39 | 1 | 6 months, one payment | paid features, unlimited scans |
| Centurion | `pro` | $99 | 3 | 6 months, one payment | same features as Gladiator |
| Legion | `pro` with `websites_limit` > 3 | custom quote | 4–1000 | set by hand | adds the two-model scan (GPT + Claude Opus) |
| Comp | any tier, `is_comp=true` | – | – | never expires | given by hand |

There is no subscription or auto-renewal. Renewal means buying again, and the same-plan term is extended.

---

## 2. Feature inventory

**Status key:**
- **Functional:** the code path is complete and was exercised.
- **Partial:** works, but has a known gap.
- **Mocked:** simulated or fake.
- **Unused:** present but not reachable or not wired.

| # | Feature | Purpose / how it works | Status | Dependencies | Known limitations | Key files |
|---|---|---|---|---|---|---|
| F1 | Homepage demo scan | Anonymous, about 20 s. Fetch + gpt-4o-mini; returns the overall score, verdict and 2 issues | Functional [V] | OpenAI, safeFetch, rate limits (3/min, 15/day per IP, 1000/day for the whole site) | Different prompt and input size (4000 chars) from the full scan, so the same site can score differently [A] | `app/api/demo-scan/route.ts`, `app/components/DemoScanSection/` |
| F2 | Accounts (email/password) | Sign up with email verification, login, reset, logout | Functional [V] | Supabase Auth | No OAuth. Sign-up reveals whether an email is already registered (409). Minimum password length is 6. `/api/auth/confirm` redirects to a missing `/error` page | `app/api/auth/*`, `app/components/Auth/AuthModal.tsx` |
| F3 | Full scan | Fetch → extract → gpt-4o-mini report → technical checks → atomic save | Functional [V] | OpenAI, Supabase RPC `record_scan` | One page, no JavaScript rendering, text cut at 5000 chars. Score anchoring (see 4.6) | `app/api/analyze/route.ts`, `lib/analysis/*` |
| F4 | Two-model scan (Legion) | GPT and Claude Opus review in parallel; scores averaged in code; Opus merges the text | Functional [V] (real run: 86 s) | Anthropic | About $0.20–0.25 per scan; 1–2 min. No daily cap | `lib/analysis/claudeScan.ts`, `combineReports.ts` |
| F5 | Scan report page | Score rings, issues, human/AI read, suggested copy, action plan, AI prompt | Functional [V] | – | Issue category is guessed from keywords; severity comes from list position (`lib/report/build.ts`) | `app/scan/[id]/*` |
| F6 | Issues checklist | Users tick off issues; saved on the server | Functional [V] | `PATCH /api/scans/[id]` | Checklist items are the issue titles only | `IssuesChecklist.tsx` |
| F7 | Technical checks | 15 deterministic checks: robots rules for AI bots, llms.txt, JSON-LD, title, meta, H1, Open Graph… | Functional, paid [V] | safeFetch | JSON-LD check is type-only; robots path rules are ignored; not part of the overall score | `lib/analysis/technicalChecks.ts` |
| F8 | Rewrite tester | Scores a new headline/sub/CTA against the live page | Functional, paid [V] | OpenAI | Its header comment says "nothing persisted", but attempts are saved | `app/api/scans/[id]/rewrite-test/route.ts` |
| F9 | PDF report | Built in the browser with jsPDF | Partial [V] | jspdf (loaded on demand) | Has no technical checks. On `/scan`, the old fallback view gates the PDF in the UI only | `lib/report/pdf.ts` |
| F10 | Dashboard | Site cards, score changes, fixes left, re-scan, brand card | Functional [V] | – | Everything is fetched in the browser | `app/dashboard/page.tsx` |
| F11 | History and trend | Scans grouped by domain; score trend chart (paid) | Partial [V] | – | The trend is gated in the UI only (`/api/scans` returns every scan) | `app/history/*` |
| F12 | Weekly re-scans (cron) | Daily at 07:00 UTC; paid sites older than 7 days; batches of 10 | Functional [V] | Vercel Cron, `CRON_SECRET` | Vercel Hobby allows 1 daily cron with a 300 s limit [A]; about 10 sites a day of throughput | `app/api/cron/rescan/route.ts`, `vercel.json` |
| F13 | Score digest email | Before/after scores, with HMAC-signed unsubscribe | **Mocked [V]** | – | The only providers are "disabled" and "log". **Nothing is delivered** | `lib/email/*` |
| F14 | Brand alignment (beta) | User pastes bios; Claude Haiku checks them against the site | Functional [V] (real run: 14 s) | Anthropic | Profiles are never fetched. Result kept in localStorage only. Open to free users (20/day) | `lib/brand/*`, `app/brand-awareness/page.tsx` |
| F15 | Stripe checkout and webhook | One-time Checkout; idempotent webhook; full refunds revoke the plan | Functional [V] in tests; production [U] | Stripe | No proration on upgrade; partial refunds only logged | `app/api/billing/*`, migrations |
| F16 | Legion plan request | Quote form → `plan_requests` row | Partial [V] | – | Nobody is notified; granting Legion is a manual SQL change | `app/api/plan-request/route.ts`, `PreorderForm.tsx` |
| F17 | Hero "early access" waitlist | "Reserve my spot" → `/api/preorder` → mail project | **Legacy [V]** | Second Supabase project (service role) | Contradicts the live paid product; no rate limit; returns the inserted row | `HeroSection.tsx`, `helpers/preorderRequest.ts`, `app/api/preorder/route.ts` |
| F18 | First-visit popup | Auto-opens the plan-request modal 600 ms into a user's first visit to *any* page | Functional, but harmful [V] | localStorage | Fires on dashboard and report pages too | `PreorderProvider.tsx:24-30` |
| F19 | `ScanResultsEnhanced` | Old result view on `/scan` | **Unused [V]** (the branch that renders it can't be reached) | – | 639 lines of duplicate UI | `app/components/ScanResultsEnhanced/` |
| F20 | SEO and AI-discovery for ariclear.com | Metadata, OG images, JSON-LD, sitemap, robots, llms.txt | Functional [V] | – | No `not-found.tsx` or `error.tsx` | `app/layout.tsx`, `lib/site.ts`, `app/llms.txt/route.ts` |
| F21 | GA4 funnel events | 16 typed events from demo through purchase | Functional [V] (unit tested); in GA [U] | `NEXT_PUBLIC_GA_ID` | No consent banner; the purchase event is sent from the browser | `lib/analytics.ts` |
| F22 | Score-stability eval | 30 golden URLs, N runs, single or combined mode | Functional (manual) [V] | OpenAI/Anthropic keys | Measures stability, not accuracy; no labels | `scripts/eval/*` |
| F23 | "AI visibility check" | Advertised on pricing as "coming soon" | **Not implemented [V]** | – | – | `PricingSection.tsx:147` |
| F24 | "30-min expert review" add-on | Listed in plan features | Calendly link only [V] | Calendly | No payment or booking logic | `Navbar.tsx:21`, `PreorderForm.tsx:12` |

---

## 3. Technical architecture

### 3.1 Stack [V] (`package.json`)

| Area | Technology |
|---|---|
| Framework | Next.js 16.0.7 (App Router, `proxy.ts` as middleware), React 19.2, TypeScript 5 |
| Styling | Tailwind CSS 4 |
| Data and auth | Supabase (`@supabase/ssr`, `supabase-js`): one app project, plus one "mail" project for the waitlist |
| Payments | Stripe 23 |
| AI | `openai` 6 (gpt-4o-mini), `@anthropic-ai/sdk` 1.4 (Claude Opus 5.5 and Haiku 5.5) |
| Page parsing | cheerio |
| PDF | jsPDF + autotable |
| Other | axios (6 calls; everything else uses `fetch`), react-hot-toast, `@next/third-parties` (GA) |

Package manager is pnpm. It is a single app: the README's "monorepo" description is wrong, and `@ariclear/*` are tsconfig path aliases.

### 3.2 Folder structure [V]
```
app/                 routes (pages + app/api/**/route.ts), app/components/** (UI)
lib/analysis/        fetch/extract/prompt/score/technical checks/two-model merge
lib/brand/           brand alignment
lib/billing/         Stripe client and price IDs
lib/email/           digest + unsubscribe (no provider)
lib/report/          report model + PDF
lib/security/        rateLimit, safeFetch (SSRF guard)
lib/supabase/        browser/server/admin/mail clients
lib/entitlements*.ts plan logic (pure + server)
lib/analytics.ts     GA4 events
supabase/migrations/ 7 migrations (no base schema)
scripts/eval/        score-stability eval
doc/                 architecture/business docs (largely stale; see 8.5)
helpers/             one legacy waitlist helper
proxy.ts             auth gate and signed-in redirect
```

### 3.3 Frontend and backend architecture [V]
- **Marketing pages** (`/`, `/pricing`, legal) are server components with client sections.
- **App pages** (`/dashboard`, `/history`, `/brand-awareness`, `/scan`) are fully `'use client'` and fetch their data in the browser. `/scan/[id]` is the exception: it loads on the server.
- **All privileged logic lives in route handlers.** Plan checks use `lib/entitlements.server.ts` with the service role.
- **Scans are written only by SECURITY DEFINER RPCs.** Users have no insert or update rights on `scans`.

### 3.4 API endpoints [V]

| Route | Auth | Rate limit | Notes |
|---|---|---|---|
| `POST /api/analyze` | session | 10/min per user | maxDuration 300; plan gate; atomic `record_scan` |
| `POST /api/demo-scan` | public | 3/min, 15/day per IP; 1000/day site-wide | |
| `POST /api/auth/{signup,login,reset}` | public | yes (per IP and/or per email) | |
| `GET /api/auth/confirm` | public | none | redirects to the missing `/error` page on failure |
| `POST /api/auth/update-password` | session | **none** | leaks the raw error message; no input validation |
| `GET /api/auth/user`, `POST /api/auth/logout` | cookie | none | |
| `GET /api/scans`, `/api/scans/limit`, `/api/scans/stats` | session | none | protected by RLS |
| `GET/PATCH/DELETE /api/scans/[id]` | session + owner | none | PATCH (checklist) uses the service role after an owner check |
| `GET /api/scans/[id]/report` | session + `pdf` | none | |
| `GET /api/scans/[id]/technical` | session + `technicalChecks` | 10/min | |
| `POST /api/scans/[id]/rewrite-test` | session + `rewriteTest` | 6/min, 60/day | |
| `POST /api/brand-awareness/analyze` | session (no plan gate) | 5/min, 20/day | |
| `POST /api/billing/checkout` | session | 5/min | |
| `POST /api/billing/webhook` | Stripe signature | none | idempotent |
| `GET /api/cron/rescan` | `Bearer CRON_SECRET` | – | 503 if the secret is unset |
| `GET/POST /api/email/unsubscribe` | HMAC token | none | |
| `POST /api/plan-request` | public | 5 per 10 min per IP | |
| `POST /api/preorder` | public | **none** | legacy waitlist; mail-project service role |
| `GET /api/subscription` | session | none | |
| `GET /llms.txt`, `/sitemap.xml`, `/robots.txt` | public | – | |

### 3.5 Database [V for migrations / A for base tables]
**The base schema is missing.** `schema.sql` is **0 bytes**. No migration creates `scans`, `user_subscriptions`, `user_websites` or `plan_requests`; the migrations only alter them.

**Migration headers are out of date.** Every migration except the security hotfix says "NOT APPLIED". The running code needs `record_scan`, `rate_limit_hit`, `due_rescans` and `rewrite_tests`. [A]: migrations A–D were run during this project and the headers were never updated. Confirm against the live database.

| Table | Purpose | RLS (from migrations) |
|---|---|---|
| `user_subscriptions` | tier, websites_limit, plan_expires_at, is_comp, scans_used_total, email_digest | user UPDATE dropped. SELECT/INSERT/DELETE policies are not in the repo **[U]** |
| `user_websites` | the sites a user tracks | user writes dropped; SELECT kept |
| `scans` | one row per scan: scores, text fields, JSON arrays, technical_score | insert/update revoked; SELECT and DELETE by the owner |
| `rewrite_tests` | rewrite tester attempts | owner SELECT only |
| `purchases` | Stripe purchases and terms | owner SELECT |
| `stripe_events` | webhook idempotency | no policies (service role only) |
| `plan_requests` | Legion and plan leads, with status | no policies |
| `rate_limits` | fallback rate-limit counters | no policies |
| mail project: `mailcollection` | waitlist emails | **[U]** |

**RPCs:** `record_scan`, `claim_scan`, `apply_purchase`, `revoke_purchase`, `rate_limit_hit` and `due_rescans`. All are SECURITY DEFINER and executable by service_role only. **Triggers:** `handle_new_user` creates the free row; a delete-cleanup trigger removes the site when its last scan is deleted.

**Unused objects:** `user_website_counts`, `can_add_website`, `get_user_subscription`, and the columns `stripe_customer_id` and `trial_expires_at`.

### 3.6 Authentication and authorization [V]
- **Sessions:** Supabase cookies set on the server; every route uses `auth.getUser()`.
- **`proxy.ts`:** gates `/dashboard`, `/history`, `/brand-awareness`, `/scan/[id]` and the account APIs. Pages redirect to `/?signin=1&next=…`; APIs return 401.
- **Server-enforced gates:** scan and site limits, rewrite tester, technical checks, PDF API, two-model scan.
- **UI-only gates:** the history trend, and the PDF in the unreachable `/scan` fallback view.

### 3.7 Third-party integrations [V]
- OpenAI, Anthropic, Stripe
- Supabase: two projects
- Upstash Redis (optional; falls back to Supabase, then to memory)
- Google Analytics 4
- Calendly (links only)
- Google favicon service (history page)

`google-tts-credentials.json` sits on disk but is gitignored and unused. **The key should be revoked.**

### 3.8 AI providers, models and prompts [V]

| Use | Model | Settings | Prompt |
|---|---|---|---|
| Full scan (every plan) | `gpt-4o-mini` (hard-coded, no env override) | temp 0.15, `json_object`, **no max_tokens, no explicit timeout** | `lib/analysis/reportPrompt.ts` `INSTRUCTIONS` |
| Legion second review | `claude-opus-5-5` (`ANTHROPIC_SCAN_MODEL`) | effort medium, JSON schema, 120 s, max_tokens 16k | same prompt |
| Legion merge | `claude-opus-5-5` (`ANTHROPIC_MERGE_MODEL`) | effort low, 90 s | `MERGE_INSTRUCTIONS` in `claudeScan.ts` |
| Demo | `gpt-4o-mini` | temp 0.15, max_tokens 500 | inline in `demo-scan/route.ts` |
| Rewrite tester | `gpt-4o-mini` | temp 0 | inline in `rewrite-test/route.ts` |
| Brand alignment | `claude-haiku-5-5` (`ANTHROPIC_BRAND_MODEL`) | effort medium, 45 s, max_tokens 8k | `lib/brand/check.ts` |

Page text is fenced as untrusted data (`lib/analysis/untrusted.ts`). The rewrite tester's prompt is the exception: it is not fenced.

### 3.9 Infrastructure and deployment
- **Vercel [A]:** the Hobby plan, per earlier project notes. Hobby is **not licensed for commercial use**, and it caps cron at once a day and functions at 300 s.
- **Supabase:** tier **[U]**.
- **Environments:** no staging is described **[U]**.
- **Deploys:** by pushing to `main` (assumed Vercel Git integration) **[A]**.

### 3.10 Background jobs and monitoring [V]
- **The only job:** `/api/cron/rescan` at 07:00 UTC daily.
- **Logging:** structured logger (`lib/logger.ts`) with PII-free error codes.
- **Not in place:** error tracking (Sentry or similar), uptime monitoring, alerting, and admin metrics (Phase 6 was planned but not built).

---

## 4. Website analysis engine [V]

### 4.1 Crawling and extraction
- **Fetching** (`lib/security/safeFetch.ts`):
  - **one URL only**, with **no JavaScript rendering**
  - 10 s timeout and a 2 MB cap (longer pages are cut off without notice)
  - up to 3 redirects, each re-checked against the SSRF rules
- **Bot-check and empty-page detection** applies only to thin pages, under 1000 characters (`extractPage.ts:148-170`).
- **Extracted** (`lib/analysis/extractPage.ts`): title, meta and OG description, the first visible H1, up to 6 H2s, 12 nav labels, and 5000 characters of visible main text.
- **Not sent to the LLM:** JSON-LD, robots, sitemap, llms.txt, links, images, canonical. Only the technical checks use those, and they fetch the page **a second time**.

### 4.2 Human readability
- The LLM role-plays a first-time visitor with about 5 seconds and answers: what is it, who is it for, what do I do next?
- It returns: `clarityScore`, `whatItSeemsLike`, `oneSentenceValueProp`, `bestGuessAudience`, 3–6 `confusions`, and 3–6 `topIssues{issue, whyItHurts, fix}`.

### 4.3 AI readability
- The LLM role-plays "an AI indexer". It returns `aiSeoScore`, `aiSummary`, `indexerRead`, `missingKeywords` and `structuredDataSuggestions`.
- **It is an opinion, not a measurement.** No AI search engine is queried.
- The prompt's top band says "structured data likely present", yet the model never sees the structured data.
- The marketing copy (`HowItWorksSection.tsx:73`) says it tests whether ChatGPT or Perplexity "can… cite you". **The code does not do that.**

### 4.4 SEO and technical checks (`technicalChecks.ts`)
The 15 checks, weighted high 3 / medium 2 / low 1, with pass 1 / warn 0.5 / fail 0:

| Weight | Checks |
|---|---|
| High | raw-HTML text amount; robots blocking AI *answer* bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot…; whole-site `Disallow: /` only); JSON-LD business type; title; meta description |
| Medium | https; sitemap; JSON-LD validity; H1 count; viewport; Open Graph |
| Low | llms.txt; H2 count; canonical; `lang` |

The resulting `technical_score` is saved but **not included in the overall score**.

### 4.5 Structured data detection
- Checks that the JSON-LD parses and that its `@type` (including inside `@graph`) is one of 11 business types.
- No property validation, no microdata or RDFa, no LocalBusiness field checks (address, geo, openingHours, telephone).
- When the check fails, it generates an Organization + WebSite JSON-LD snippet.

### 4.6 Scoring
- `clarityScore` and `aiSeoScore` are **chosen by the model**, then clamped to 0–100.
- Overall = `round((clarity + ai) / 2)`, computed in code (`lib/analysis/scanRow.ts:132`).
- Legion runs average the GPT and Claude scores in code.
- **Eval findings** (30 sites × 3 runs, GPT path):

  | Measure | Result |
  |---|---|
  | Stability | 25/30 sites varied ≤5 points; largest overall swing 8 points |
  | Separating good from weak | expected-"high" sites averaged **42.3**; "mid" **47.9**; "low" **27.1** |
  | Range | overall scores spanned only 0 to 67.7 |
  | Clustering | 10 sites scored exactly 45/50; scores are mostly multiples of 5 |
  | Top issue | changed between runs on 17/30 sites |

  **Interpretation [A]:** the anchor "most websites score 20–55" in `reportPrompt.ts:10` compresses scores. Stability partly reflects that compression rather than precision. The planned Phase 5 fix (checklist scoring in code, temperature 0 plus seed, removing the anchor) was deferred.

### 4.7 Recommendation engine
- **From the model:** `topIssues`, `nextSteps{impact, effort}`, suggested headline/sub/CTA, and a ready-to-paste `aiSeoPrompt`.
- **Added in code** (`lib/report/build.ts`): category by keyword match (an "seo" issue becomes "performance"; the default is "accessibility"), severity by list position, and time estimates from effort.
- **Rewrite tester:** scores the old and new copy side by side. It uses the saved score if the live page can't be fetched.

### 4.8 Accuracy and limitations
- Coverage: homepage-only, no JavaScript (single-page-app sites are refused), 5000-character text cut.
- The AI score has no ground truth and is never checked against what AI search engines actually return.
- Prompt anchoring; nondeterminism (temp 0.15; Claude has no temperature control).
- The demo and full scan use different prompts.
- Scan results are not cached.
- The bot-check heuristic misses challenge pages with plenty of text.

---

## 5. AI visibility capabilities (pivot-critical)

| Capability | Status | Evidence |
|---|---|---|
| Querying AI search (ChatGPT, Perplexity, Gemini, AI Overviews, Copilot) | **Not implemented [V]** | only chat-completions/messages calls exist |
| Brand discovery and recognition in AI answers | **Not implemented [V]** | brand alignment compares pasted bios with the site; it never asks an AI about the brand |
| Competitor analysis | **Not implemented [V]** | no code, no data model |
| Citation detection (is the site cited or linked by AI answers) | **Not implemented [V]** | only mentioned in a terms-page disclaimer |
| Local business analysis (GBP, NAP, reviews, maps, local schema, service area) | **Not implemented [V]** | `LocalBusiness` appears only in the JSON-LD type list and one prompt hint |
| AI-crawler access | **Partial [V]** | robots rules for answer bots plus the llms.txt check |
| Historical tracking | **Partial [V]** | per-site score history and trend; no visibility metrics stored |
| Monitoring | **Partial [V]** | weekly cron re-scan; digest email not delivered; no alerts |

**What a local AI-visibility product would need (none exists yet):**
- a prompt/query library per business and location
- multi-engine answer collection, with web-grounded responses and citations
- brand-mention and citation parsing
- competitor sets
- a share-of-voice metric
- GBP/NAP data sources
- time-series storage and alerting

---

## 6. UI/UX analysis

| Area | Findings |
|---|---|
| Landing | Demo-first hero, how it works, who it's for, pricing. **The hero still has a waitlist ("Get early access / Reserve my spot / private alpha")** next to a live paid product. Time claims conflict: "5 seconds", "8 seconds", "under 10 seconds", "10–20 seconds", "~20 seconds" [V] |
| Onboarding | Email verification, then the dashboard's empty state ("FirstScan"). `/scan` is titled **"AriClear Demo"** and says "Demo mode", yet it uses up the real free scan. Navbar "Try demo" opens login instead of the demo. Auth failures land on a missing `/error` page (default 404) [V] |
| Dashboard | Clear site cards with score change, fixes left, re-scan, brand card. Data fetched in the browser, with `/api/subscription` fetched twice (Navbar + page) [V] |
| Navigation | One 490-line Navbar with marketing and app modes; tabs Dashboard / History / Brand. The footer is identical in app and marketing [V] |
| Reports | `/scan/[id]` is coherent. Three different ScoreRing implementations and four copies of the score-colour helpers [V] |
| Pricing | Clear 3-plan layout. Inaccurate claims: "AI visibility check (coming soon)"; "30-min expert review" (a Calendly link only); "Weekly re-scans" listed as Legion-only, though every paid plan gets them; HowItWorks says "PDF included" for all, but it is paid-only [V] |
| Modal behaviour | **The plan-request modal auto-opens on a user's first visit to any page**, including the dashboard and reports [V] |
| Design system | Tokens live in `globals.css` `@theme` (choco/cream). **`tailwind.config.ts` is never loaded under Tailwind 4**, so `shadow-soft` (39 uses) and `font-display` produce no CSS [V]. Some classes reference colours that don't exist (`text-cream-400`, `hover:bg-cream-200`). `DemoScanSection` uses 47 raw hex colours and inline styles. The Button and Modal primitives are thin (the Modal has no Escape key, close button or `aria-modal`). No dark mode |
| Mobile | Responsive prefixes are used widely. Likely tight spots [A]: the history domain header at 375 px; the modal form has no scroll on short screens; the usage pill is hidden below `lg` |
| Naming | `PreorderProvider`/`PreorderForm` actually serve plan requests; `app/components/Froms/` is misspelled; tier ids (`starter`/`pro`) differ from the plan names; Legion is derived from a site count |

---

## 7. Business and operational analysis

### 7.1 Subscription management [V]
- One-time 6-month purchases with idempotent webhooks.
- Same-plan renewals extend the term. Upgrades start immediately, and the old term is forfeited (no proration).
- Full refunds revoke the plan; partial refunds are only logged.
- Legion and comp accounts are managed by hand in SQL. There is no admin UI and no customer billing portal.

### 7.2 Feature restrictions by plan [V]

| Feature | Free | Gladiator | Centurion | Legion | Enforced |
|---|---|---|---|---|---|
| Sites | 1 | 1 | 3 | 4–1000 | server |
| Full scans | 1 for life | unlimited | unlimited | unlimited | server |
| Technical checks, rewrite tester, PDF | – | ✓ | ✓ | ✓ | server |
| Trend chart | – | ✓ | ✓ | ✓ | **UI only** |
| Weekly auto re-scan | – | ✓ | ✓ | ✓ | server (cron) |
| Two-model scan | – | – | – | ✓ | server |
| Brand alignment (beta) | ✓ | ✓ | ✓ | ✓ | – |

### 7.3 AI cost per call [A]

Assumes these list prices (USD per million input/output tokens): gpt-4o-mini $0.15/$0.60, Claude Opus 5.5 $4/$20, Claude Haiku 5.5 $0.10/$0.50. Token counts are estimated from the prompt and input sizes.

| Call | Tokens (in / out) | Cost |
|---|---|---|
| Demo scan | ~1.5k / ≤500 | ≈ $0.0005 |
| Full scan (GPT) | ~3.5k / ~2k | ≈ $0.002 |
| Legion two-model scan | GPT review + Opus review (~3.5k / ~4k) + Opus merge (~9k / ~3k) | ≈ $0.20–0.25 |
| Rewrite test | ~1k / ~0.5k | ≈ $0.0005 |
| Brand check | ~2.5k / ~3k | ≈ $0.002 |

### 7.4 Infrastructure cost [A]
- **Vercel Pro:** $20/month per seat. Required for commercial use.
- **Supabase Pro:** $25/month. The free tier pauses idle projects.
- **Upstash:** optional (free tier).
- **Total:** about **$45–70/month** before AI usage, which is negligible at current volume except for Legion.

### 7.5 Estimated cost per scan [A]
- About $0.002 on GPT plans, plus about $0.0001 of compute.
- About $0.25 on Legion.
- **Weekly re-scans:**
  - each site costs about $0.10 per 6-month term on GPT plans, and about $6.50 on Legion
  - re-scans of Legion sites alone come to about $6.50 per site per term
  - **[A]** a 20-site Legion account therefore costs about $130 in model fees per 6 months, before any manual scans. Price Legion with that in mind.

### 7.6 Scalability [V/A]
- **Cron throughput:** about 10 sites per day by default (max 50 per run), with one run a day on Hobby. At 7-day freshness, that covers at most about 70–350 paid sites.
- **Scan latency:** about 20 s (GPT) and 1–2 min (Legion), inside a synchronous HTTP request with no job queue.
- **No caching**, and no queue or worker infrastructure.

### 7.7 Security and privacy [V]

**Strengths**
- SSRF guard on every user-URL fetch (DNS check, manual redirect checks, size and time caps).
- Server-only writes through SECURITY DEFINER RPCs.
- Rate limiting on the costly and auth endpoints.
- Timing-safe cron secret.
- HMAC-signed unsubscribe links.
- PII-free logs.
- Untrusted page text fenced in prompts.
- Secrets gitignored and absent from git history.

**Issues**

| # | Issue | Severity |
|---|---|---|
| S1 | `/api/preorder`: public, **no rate limit**, uses the mail project's **service role**, returns the inserted row, leaks raw errors, and reveals whether an email exists (409) | High |
| S2 | `user_subscriptions` INSERT/DELETE policies are not in the repo **[U]**. If users could delete or insert their own row, they could reset `scans_used_total` or set their own tier | High until checked |
| S3 | `/api/auth/update-password`: no rate limit, no validation, leaks the error message | Medium |
| S4 | No daily cost cap on `/api/analyze`. A Legion user can run Opus scans nonstop at 10 per minute. Brand check is open to free users (20/day each) | Medium (cost) |
| S5 | Rate limits drop to a per-instance memory counter if Redis and Supabase both error | Low–medium |
| S6 | Sign-up reveals whether an account exists; minimum password length is 6 | Low |
| S7 | DNS-rebinding window in safeFetch (documented); 6to4 and some reserved IPv6 ranges not blocked | Low |
| S8 | `EMAIL_SIGNING_SECRET` falls back to `CRON_SECRET` (one key used for two purposes) | Low |
| S9 | The trend chart is gated in the UI only | Low (revenue) |
| S10 | No security headers (CSP, HSTS, frame-ancestors) in `next.config.ts` | Low–medium |
| S11 | `google-tts-credentials.json` still on disk; the key has not yet been revoked **[U]** | Hygiene |

**Privacy**
- Privacy page lists OpenAI and Anthropic.
- GA loads with no consent banner, a GDPR exposure for EU visitors.
- Legal pages show a "Draft" banner until `LEGAL_REVIEWED` is set.

### 7.8 Production readiness

| Area | Ready? |
|---|---|
| Core scan and billing paths | Yes (server-enforced and idempotent) |
| Email delivery | **No** |
| Tests and CI | **None** |
| Error tracking and alerting | **None** |
| Base schema in the repo | **No** |
| Migration status documented | **No** (headers out of date) |
| Waitlist and popup leftovers | **Still live** |
| Hosting plan | Hobby **[A]**; needs Pro for commercial use |
| Legal pages | Draft banner until `LEGAL_REVIEWED` is set |

---

## 8. Technical debt

### 8.1 Unused code and files [V]
- `app/components/ScanResultsEnhanced/` (639 lines; the branch that renders it can't be reached)
- `tailwind.config.ts` (never loaded)
- `schema.sql` (empty)
- `public/{file,globe,next,vercel,window}.svg`
- `Description.md` (describes a different product state)
- `.github/copilot-instructions.md` (stale paths)
- DB objects `user_website_counts`, `can_add_website`, `get_user_subscription`; columns `stripe_customer_id` and `trial_expires_at`
- The waitlist trio (`HeroSection` form, `helpers/preorderRequest.ts`, `/api/preorder`) is reachable but obsolete.

### 8.2 Duplicate functionality [V]
- Three ScoreRing implementations and four copies of the score-colour helpers.
- Two results views (`ScanResultsEnhanced` vs `ScanResultsClient`).
- Two PDF entry points.
- Three user-agent strings.
- The page is fetched twice per scan (analysis plus technical checks).
- The demo and full-scan prompts are separate.
- The overall-score formula is repeated in 4 places.
- The Calendly URL is hard-coded twice.

### 8.3 Architectural problems [V/A]
- Long AI calls run synchronously inside HTTP requests, with no job queue. The Legion scan relies on a 300 s maxDuration.
- The gpt-4o-mini call has no timeout or max_tokens, so the SDK defaults (10 min, 2 retries) could exceed the function limit [A].
- The app pages fetch everything in the browser, causing loading waterfalls and duplicate `/api/subscription` calls.
- The plan model is spread out: Legion is derived from `websites_limit`, and `tier === 'pro'` checks appear in several components.
- The components barrel imports itself, which risks circular imports [A].
- Two Supabase projects are used, one of them only for a legacy waitlist.

### 8.4 Missing tests [V]
- **None in the repo:** no test runner, no `test` script, no CI workflow.
- **Session-only tests:** the unit and HTTP tests from this project live outside the repo.
- **The eval** (`scripts/eval`) checks score stability only, not accuracy.

### 8.5 Documentation inconsistencies [V]
| Document | What contradicts the code |
|---|---|
| `README.md` | Calls the repo a monorepo. Lists wrong paths, routes (`POST /api/scans`, `/api/webhooks/stripe`), columns and prices. Says Claude scores scans |
| `doc/status-update-2026-11.md` ("start here") | Says no Stripe, no proxy, no migrations, no trend; brand "parked"; Anthropic used only for brand |
| `doc/architecture/tech-doc.md` | Says "Payments: none". Lists routes that were removed. Has old prices ($149/$499). Has the wrong AI provider split |
| `doc/architecture/features/*` | Describe the trial, video, Ask Ari, uptime and old brand features. Say "nothing gated server-side" |
| `doc/business/*` | Propose endpoint names and prices that differ from what shipped |
| Migration headers | All except the hotfix say "NOT APPLIED" |
| `rewrite-test/route.ts:5` | Says "Nothing is persisted", but it saves attempts |

### 8.6 Performance bottlenecks [V/A]
- About 20 s for a GPT scan and 1–2 min for Legion, both synchronous.
- The page is fetched twice per scan.
- The whole marketing above-the-fold area is client-rendered, so it all hydrates [A].
- Every page load calls `/api/auth/user`, and signed-in pages also call `/api/subscription`.
- jsPDF is correctly loaded only on demand.
- Lint: 0 errors, 3 warnings. TypeScript: 0 errors.

### 8.7 Security vulnerabilities
See section 7.7 (S1–S11).

---

## 9. Final summary: feature classification

| Feature | Classification | Why / pivot relevance |
|---|---|---|
| Accounts and auth (F2) | **KEEP** (small fixes) | Solid. Add an `/error` page, neutral sign-up errors, and a rate limit on update-password |
| Stripe one-time billing + entitlements (F15) | **KEEP** / IMPROVE | Robust. A pivot to monitoring likely wants recurring subscriptions and a customer portal |
| Rate limiting, SSRF fetcher, logger | **KEEP** | Reusable infrastructure |
| Full scan pipeline (F3) | **REFACTOR** | Fix the score anchoring, add timeouts, a job queue and shared fetching. Feed JSON-LD and robots data to the model |
| Two-model scan (F4) | IMPROVE | Valuable for premium; needs a daily cap and cost monitoring |
| Technical checks (F7) | **KEEP** / IMPROVE | Core of an AI-visibility offering. Add LocalBusiness field validation and path-aware robots rules; count toward the score |
| Report page + checklist (F5, F6) | KEEP / IMPROVE | Good shell. Merge the duplicated components |
| Rewrite tester (F8) | KEEP | Distinctive; cheap |
| PDF (F9) | IMPROVE | Add technical checks; one entry point |
| Dashboard / history / trend (F10, F11) | KEEP / IMPROVE | Basis for visibility monitoring. Enforce the trend gate on the server |
| Weekly re-scan cron (F12) | REFACTOR | Needs a real queue and more throughput for monitoring |
| Digest email (F13) | **NOT IMPLEMENTED** (mocked) | Choose a provider (e.g. Resend); essential for monitoring |
| Brand alignment (F14) | IMPROVE | Could grow into "how AI describes your brand" once AI answers are queried |
| Demo scan (F1) | KEEP / IMPROVE | Align its prompt with the full scan |
| Legion plan request (F16) | IMPROVE | Add a notification and an admin view |
| Hero waitlist (F17) | **REMOVE** | Obsolete; insecure endpoint |
| First-visit popup (F18) | **REMOVE** | Harms UX on app pages |
| ScanResultsEnhanced (F19) | **REMOVE** | Unreachable duplicate |
| `tailwind.config.ts`, empty `schema.sql`, starter SVGs, `Description.md` | **REMOVE** | Dead files (replace `schema.sql` with a real base-schema migration) |
| GA4 events (F21) | KEEP | Add a consent banner; send purchase from the server |
| Eval (F22) | IMPROVE | Add labelled accuracy, not only stability |
| AI search querying (ChatGPT, Perplexity, Gemini, AI Overviews) | **NOT IMPLEMENTED** | Core of the pivot |
| Brand mentions and citation detection | **NOT IMPLEMENTED** | Core of the pivot |
| Competitor tracking / share of voice | **NOT IMPLEMENTED** | Core of the pivot |
| Local business signals (GBP, NAP, reviews, local schema) | **NOT IMPLEMENTED** | Core of the local-business pivot |
| Alerts and monitoring | **NOT IMPLEMENTED** (only partial re-scans) | Needed for a subscription product |
| Tests + CI | **NOT IMPLEMENTED** | Prerequisite for a refactor |
| Docs (README, status, tech-doc, features) | **REFACTOR** (rewrite) | Currently misleading |
| "AI visibility check (coming soon)", "expert review" copy | **REMOVE** or implement | Advertises features that don't exist |

### Verified vs assumed
- **Verified:** routes, gates, models, prompts, schema migrations, eval statistics, lint/tsc/build state, the dead files and the UI issues listed above.
- **Assumed:**
  - token counts and costs (list prices × estimated tokens)
  - the Vercel plan and its limits
  - that migrations A–D are applied
  - mobile layout problems (from class inspection, no device testing)
  - hydration cost
- **Unknown, check in the live systems:**
  - RLS policies on the base tables (S2)
  - the `mailcollection` schema
  - the Supabase tier
  - whether GA receives data
  - whether the Google TTS key has been revoked

### Checks to do before the roadmap
1. Export the live schema and policies (`supabase db dump --schema public`) and commit them as the base migration. This settles S2.
2. Confirm which migrations are applied and fix their headers.
3. Decide on recurring billing vs one-time payments for a monitoring product.
4. Pick the AI engines and the query method (official APIs with web search vs SERP providers) for visibility measurement. This drives cost per location per month.

*No code was changed in this audit. Implementation waits for an approved strategy and refactoring roadmap.*
