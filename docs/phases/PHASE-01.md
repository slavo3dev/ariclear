# Phase 01: Foundation, stabilization and cleanup — completion report

| | |
|---|---|
| Baseline | Audit of 2026-12-03 at commit `f64a758` ([docs/audit](../audit/ARICLEAR-FULL-AUDIT.md)) |
| Branch | `phase-01-foundation` (created from `main` at `f64a758`) |
| State | **All changes uncommitted, for the owner's review.** Nothing pushed, merged or deployed |
| Checks | lint 0 errors / 0 warnings · typecheck 0 errors · **90/90 tests** · production build OK, both locally and in a clean copy without `.env` (CI conditions) |

---

## 1. Changes implemented

### 1.1 Repository and database safety
- **Branch.** Created `phase-01-foundation`. The baseline build, lint and typecheck were verified before any change: 0 errors, 3 warnings.
- **Read-only inspection of production.** With the owner's authorization I ran `supabase migration list` and `supabase db dump --schema public`, structure only. No data was read and nothing was written.
- **Migration status is now known.**
  - Supabase's migration history table records **none** of the 7 migrations, because they were run by hand in the SQL Editor.
  - The live schema contains every object from all 7 (verified by marker columns and functions).
  - The migration headers now say **APPLIED (verified 2026-12-03)**.
- **Reproducible baseline.** `supabase/baseline/20261203_live_public_schema.sql` holds the full live `public` schema. It replaces the empty `schema.sql`.
- **Authorization policies verified live:**
  - `user_subscriptions`: SELECT own only. Users cannot change their plan. Audit finding S2 is resolved.
  - `user_websites`: SELECT own only.
  - `scans`: SELECT and DELETE own. Insert and update are revoked from client roles.
  - All write RPCs are executable by `service_role` only.
- **New finding.** Client roles still hold `GRANT ALL` on several tables; only RLS blocks them. The legacy `questions`, `comments` and `video_jobs` tables accept inserts from any signed-in user. I wrote `supabase/migrations/20261203000000_least_privilege.sql`, which is **not applied** and **not destructive**.
- **Unchanged:** no production data, no customer subscription terms.

### 1.2 Security
- **`/api/preorder` removed,** along with the waitlist form, `helpers/` and the mail-project Supabase client. Nothing else used the mail project. Its `mailcollection` data is untouched.
- **`/api/auth/update-password`:**
  - requires a session;
  - validates the body;
  - is rate limited (5/h per user, 10/h per IP);
  - returns generic messages.
  - The reset page shows the server's message instead of axios's "Request failed with status code 400", and a stale-state bug in it was removed.
- **Raw errors:** the two places that returned raw internal error text (preorder and update-password) are gone or fixed. All other client-facing messages come from typed user-facing errors.
- **AI limits and timeouts** (`lib/ai/limits.ts`, all env-configurable with safe bounds):
  - GPT calls: 60 s timeout, 1 retry, output caps (scan 4000 tokens, rewrite 1500); the demo is capped at 30 s.
  - Daily caps: 50 scans per user per day; 30 two-model scans per day, after which Legion scans continue with GPT alone instead of failing; 20 brand checks per day.
- **SSRF:** now also blocks 6to4, Teredo, documentation, discard and site-local IPv6 ranges, plus the 6to4 relay IPv4 range. Every rule is covered by tests.
- **Prompt injection:** the rewrite tester's input is now fenced like every other prompt.
- **Auth error flow:** failed email links went to a missing `/error` page. They now land on a real `/auth-error` page, and a site-wide 404 page was added.
- **Entitlement review:** every paid feature is enforced on the server. The only UI-only gate is the history trend chart, which shows the user's own data; this is accepted and documented in SECURITY.md (O8).
- **Unused credentials** to revoke are listed in [SECURITY.md §4](../security/SECURITY.md). None were deleted or changed.

### 1.3 Legacy functionality removed
| Removed | Notes |
|---|---|
| Early-access waitlist (hero form, `/api/preorder`, `helpers/`, `lib/supabase/mail`) | Hero now links to **Run my free full scan** (`/scan`) and **See plans** (`/pricing`) |
| Automatic first-visit plan-request popup | The modal still opens from plan cards and the Legion quote button |
| `ScanResultsEnhanced` (639 lines) and the unreachable inline-result branch on `/scan` | On success `/scan` goes to `/scan/[id]` as before. If a scan ever returns without an id, an error is shown instead of the old view |
| Starter SVGs (`file`, `globe`, `next`, `vercel`, `window`) | No references |
| `tailwind.config.ts` (never loaded by Tailwind 4) | `--shadow-soft` and `--font-display` migrated into `@theme`. **Visible change:** the 26 `shadow-soft` cards now show the soft shadow the design intended. Radius overrides were deliberately **not** migrated, so the current corners are unchanged |
| Duplicate scoring utilities | `lib/score.ts` now owns `clampScore`, `overallScore` (formerly copied in 4 places) and one set of score bands. Six components used thresholds of 70/40, 75/50, 70/45 or 80/60 and now share **≥70 good, ≥45 fair**. **Visible change:** some badges change colour (e.g. a 72 on History was yellow, now green) |
| Empty `schema.sql` | Replaced by the baseline |
| `Description.md`, old `doc/` folder | Moved to `docs/archive/legacy-2026-11/`, kept for history |

### 1.4 Testing and CI
- **Vitest 3.2.4** is the only new dependency (dev only). Reason: Phase 01 requires a test runner, and Vitest runs the TypeScript, path aliases and ESM code as-is.
- **New scripts:** `pnpm test`, `pnpm test:watch`, `pnpm typecheck`, `pnpm check`.
- **CI:** `.github/workflows/ci.yml` runs lint, typecheck, test and build on every push to `main` and on every PR. It needs no secrets.
- **Coverage:** see §4.

### 1.5 Documentation
- **New:**
  - `docs/README.md` (index)
  - `docs/product/PRODUCT-VISION.md`
  - `docs/architecture/CURRENT-ARCHITECTURE.md` (implemented)
  - `docs/architecture/TARGET-ARCHITECTURE.md` (**PROPOSED**)
  - `docs/roadmap/ROADMAP.md`
  - `docs/security/SECURITY.md`
  - this report
- **Rewritten:** `README.md`, and `AGENTS.md` (rules plus a definition of done that requires docs and tests after every phase).
- **Updated:** `.github/copilot-instructions.md` now points to `AGENTS.md`; `.env.example` gains the AI limit variables and drops the mail project.

## 2. Files

**Added**
```
AGENTS.md
vitest.config.ts
.github/workflows/ci.yml
app/auth-error/page.tsx
app/not-found.tsx
lib/ai/limits.ts
lib/score.ts
supabase/baseline/20261203_live_public_schema.sql
supabase/migrations/20261203000000_least_privilege.sql   (applied by the owner, 2026-12-03)
tests/setup.ts, tests/helpers/supabase.ts
tests/unit/{score,entitlements,safeFetch,misc,analytics}.test.ts
tests/api/{analyze,auth,webhook,runScan}.test.ts
docs/README.md, docs/product/PRODUCT-VISION.md,
docs/architecture/{CURRENT,TARGET}-ARCHITECTURE.md, docs/roadmap/ROADMAP.md,
docs/phases/PHASE-01.md, docs/security/SECURITY.md,
docs/archive/legacy-2026-11/** (moved from doc/ and Description.md)
```

**Modified**
```
README.md, .env.example, package.json, pnpm-lock.yaml, tsconfig.json,
.github/copilot-instructions.md, app/globals.css, app/robots.ts
app/api/analyze/route.ts                 daily caps, two-model cap
app/api/auth/confirm/route.ts            /auth-error redirect
app/api/auth/update-password/route.ts    session, validation, rate limit, generic errors
app/api/brand-awareness/analyze/route.ts configurable daily cap
app/api/cron/rescan/route.ts             shared overallScore
app/api/demo-scan/route.ts               timeout/retries, shared score maths
app/api/scans/[id]/rewrite-test/route.ts timeout, cap, fenced input
app/api/scans/stats/route.ts             lint fix
app/scan/page.tsx                        old inline result view removed
app/reset-password/page.tsx              error handling
app/components/section/{HeroSection,HeroPreviewCard}.tsx   waitlist removed
app/components/providers/PreorderProvider.tsx              auto-popup removed
app/components/index.ts                  exports cleaned
app/{dashboard,history,brand-awareness}/page.tsx, app/scan/[id]/{ScanResultsClient,TechnicalChecks}.tsx,
app/components/DemoScanSection/DemoScanSection.tsx         shared score bands
lib/analysis/{runScan,scanRow}.ts, lib/report/build.ts      limits, shared score maths
lib/security/safeFetch.ts                more reserved ranges
supabase/migrations/2026111*.sql (6)     header: APPLIED (verified)
```

**Removed**
```
app/api/preorder/route.ts, helpers/index.ts, helpers/preorderRequest.ts, lib/supabase/mail/server.ts,
app/components/ScanResultsEnhanced/{index.tsx,scan-results-enhanced.tsx},
public/{file,globe,next,vercel,window}.svg, tailwind.config.ts, schema.sql
(doc/** and Description.md moved to docs/archive/legacy-2026-11/)
```

## 3. Security improvements

See [SECURITY.md §2](../security/SECURITY.md) for the full table.

- **Fixed:** S1, S3, S4 and S7; the rewrite-tester prompt fencing; the broken auth error redirect.
- **Verified safe:** S2.
- **Applied by the owner on 2026-12-03:** the least-privilege migration.

## 4. Test results

```
pnpm lint       0 errors, 0 warnings
pnpm typecheck  0 errors
pnpm test       9 files, 90 tests passed
pnpm build      OK (also OK in a clean copy with no .env and CI placeholder env)
```

| Area | Tests |
|---|---|
| Authentication and authorization | proxy gate (home, redirect, open-redirect guard, 401 for APIs); 401s on analyze, update-password and brand |
| Subscription entitlements | free, paid, expired, comp and Legion resolution; feature gates; `record_scan` limits |
| Scan limits | free scan used, plan expired, site slots, daily cap, two-model cap and fallback, `record_scan` refusal → 409 |
| Scoring | clamping, overall formula, bands, two-model averaging and gap |
| URL fetching and SSRF | 25 refused targets (schemes, ports, credentials, private v4/v6, mapped, NAT64, 6to4, Teredo, DNS to private, mixed answers), public targets allowed, redirect re-check, redirect limit, size cap |
| Stripe webhook idempotency | bad signature, grant with event and session id, replayed event, unpaid, bad metadata, DB error → 500 with no leak, full vs partial refund |
| API error handling | generic 500s with no internal text (analyze, webhook, update-password); malformed body → 400 |
| Core scan | full pipeline with mocked network: fetch → extract → model → clamp → technical checks → row; prompt fenced and capped; bad model output → `ScanError`; private target refused before any request |
| Other | AI limit parsing, rate-limit windows, prompt fencing, brand result cleaning, GA purchase de-duplication |

**Manual smoke test** of the production build:
- home renders without the waitlist and with the new CTA;
- `POST /api/preorder` → 404;
- `/auth-error` and the 404 page render;
- `/api/auth/confirm` without a code → `/auth-error`;
- update-password without a session → 401 with a clean message;
- the analyze API signed out → 401;
- `/dashboard` signed out → sign-in redirect;
- the `shadow-soft` CSS is now emitted.

**Not covered:** signed-in browser flows against real Supabase. They need a test account and environment; see §6.

## 5. Remaining technical debt

| Item | Notes |
|---|---|
| Two ScoreRing components (demo and report) | Different visual styles. Merging them is a design task |
| `DemoScanSection` uses raw hex colours and inline styles | Design-system work |
| `PreorderProvider` / `PreorderForm` names, the `Froms/` folder typo | Rename to PlanRequest*; touches many imports |
| Scan runs synchronously inside the request (about 20 s; 1–2 min for Legion) | A job queue is planned (TARGET-ARCHITECTURE §2.3) |
| Page fetched twice per scan (analysis + technical checks) | Share one fetch |
| Demo and full scan use different prompts | Align them in the scoring fix |
| Score anchoring ("20–55") and weak separation of good vs weak sites | The deferred eval fix |
| axios used only for 6 auth calls | Replace with `fetch`, then drop the dependency |
| App pages fetch everything in the browser; `/api/subscription` fetched twice | Server components or a shared provider |
| Marketing copy promising more than the product ("cite you", "PDF included", time claims) | Copy pass in Phase 02 |
| Legacy tables `questions`, `comments`, `video_jobs`, `admin_users`; unused functions `can_add_website`, `get_user_subscription` | Drop them only with explicit approval (destructive) |
| No integration tests against a real database | A local Supabase (`supabase start`) loaded with the baseline |

## 6. Unresolved blockers (owner action needed)

1. ~~Run the least-privilege migration~~ **done 2026-12-03.**
2. **Revoke the unused credentials** listed in SECURITY.md §4: Google TTS key, Gemini, Replicate, Cloudinary, the mail project's service-role key, and the unprefixed Supabase keys if unused.
3. **Review the two visible changes:** card shadows and unified score colours.
4. **Enable CI on GitHub** when the branch is pushed; the workflow file is ready.
5. **Signed-in end-to-end testing** needs a test Supabase project or a local `supabase start`, plus test Stripe keys. This is not possible with read-only production access.

## 7. Recommendations for Phase 02

1. Apply the migration and revoke the keys (above). Move Vercel to Pro (commercial use). Choose an email provider and connect it.
2. Fix scoring accuracy: remove the anchor, score from a checklist in code, set temperature 0 with a seed, and add a labelled eval measuring whether scores separate good from weak sites.
3. Add security headers (CSP, HSTS, `frame-ancestors`) and GA Consent Mode v2 with a banner. Make rate limits fail closed for AI endpoints.
4. Add error tracking and alerting.
5. Do a copy pass so marketing claims match the product.
6. Take decisions D1–D7 (engines, query method, queue, subscription pricing, GBP data, retention, email). These gate the AI Visibility MVP in Phase 03.
7. Set up a local and CI database from the baseline for integration tests of the SQL functions (`record_scan`, `apply_purchase` idempotency).

**Phase 01 stops here. Phase 02 has not been started.**
