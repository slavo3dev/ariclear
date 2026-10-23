# Security

**Status as of Phase 02.3 (2026-12-05).** Phase 01, 02 and 02.2 are on `main` and deployed (commits `f751e8c`, `6614a94`); Phase 02.3 is uncommitted. Each control below is marked **implemented** (in code, with tests where noted) or **open**. Update this file whenever a finding is fixed or found (see `AGENTS.md`).

## 1. Security model

| Layer | Control | Where | Status |
|---|---|---|---|
| Sessions | Supabase cookies set on the server; every route calls `auth.getUser()` (validated with Supabase, not just the cookie) | `app/api/**`, `lib/supabase/auth/server.ts` | implemented |
| Auth gate | `proxy.ts` redirects signed-out page requests and returns 401 to account APIs; `?next=` is limited to same-site paths | `proxy.ts` | implemented, tested (`tests/api/auth.test.ts`) |
| Authorization | Plan limits and paid features are checked on the server (`resolveEntitlements`, `scanDenial`, `featureDenial`); the scan count, site slot and report are saved atomically by `record_scan()` | `lib/entitlements*.ts`, `app/api/analyze` | implemented, tested |
| Database | RLS on every table; users can only SELECT their own rows (and DELETE their own scans); all writes go through the service role or SECURITY DEFINER functions executable by `service_role` only | live schema: `supabase/baseline/` | implemented (verified live 2026-12-03) |
| AI agent (Ari) | Session required; the conversation must belong to the user; 10 messages/min and a daily cap by plan; every tool call is checked in code (tool exists, input validated against a closed schema, 40 calls/min, 15 s timeout) and reads only through the user's RLS client plus a `user_id` filter; tools are read-only; a scan is only *proposed* and runs through `/api/analyze` after the user presses a button; tool results are size-capped and fenced as untrusted; replies render without HTML and link only to AriClear pages; errors to the browser are short fixed messages | `lib/agent/**`, `app/api/agent/**`, `app/agent/components/RichText.tsx` | implemented, tested (`tests/unit/agent-*.test.ts`, `tests/api/agent.test.ts`) |
| Payments | Stripe signature verified on the raw body; plan granted only by the webhook; idempotent on event id and session id; DB errors return 500 so Stripe retries | `app/api/billing/webhook` | implemented, tested (`tests/api/webhook.test.ts`) |
| SSRF | Every user-supplied URL is fetched through `safeFetch`: http(s) only, ports 80/443, no credentials, DNS resolved and every address must be public, redirects re-checked on each hop, time and size caps | `lib/security/safeFetch.ts` | implemented, tested (`tests/unit/safeFetch.test.ts`) |
| Prompt injection | Page and user text is fenced as untrusted data with a fixed rule in every system prompt; scores are clamped in code; output is schema-checked and size-capped | `lib/analysis/untrusted.ts`, `scanRow.ts` | implemented, tested |
| Abuse and cost | Per-minute and per-day limits on every AI endpoint; timeouts and output caps on every model call; daily cap on two-model (Claude Opus) scans. Since Phase 02.2 the AI endpoints (scan, rewrite test, brand check, demo scan, Ari chat and Ari tool calls) **fail closed**: if the shared limit store errors, or production has none, the request is refused with 503 and no model is called | `lib/ai/limits.ts`, `lib/security/rateLimit.ts` | implemented, tested (`tests/unit/rateLimit-failclosed.test.ts`, `tests/api/analyze.test.ts`) |
| Errors | Clients receive short, written-for-users messages; raw provider and database errors are never returned | all routes | implemented, tested for analyze, update-password, webhook |
| Logging | Structured logs with error codes only; no user ids, emails or tokens | `lib/logger.ts` | implemented |
| Cron | `Bearer CRON_SECRET`, compared in constant time; 503 when unset | `app/api/cron/rescan` | implemented |
| Unsubscribe | HMAC-signed links | `lib/email/unsubscribe.ts` | implemented |

## 2. Phase 01 changes

| Finding (audit id) | Change | Status |
|---|---|---|
| S1 `/api/preorder` public, no rate limit, service-role key of a second project, returned the row and raw errors | Endpoint, `helpers/preorderRequest.ts`, the hero waitlist form and the mail-project client (`lib/supabase/mail`) removed. `SUPABASE_MAIL_*` env vars no longer used | **fixed** |
| S2 `user_subscriptions` write policies unknown | Live schema inspected: only a SELECT policy exists, so users cannot insert, update or delete their plan row | **verified safe**; defence in depth in migration `20261203000000_least_privilege.sql` (applied 2026-12-03) |
| S3 `/api/auth/update-password` no validation, no rate limit, raw error text | Requires a session, validates the body, 5/hour per user and 10/hour per IP, generic messages; reset page shows the server message instead of axios text | **fixed**, tested |
| S4 no daily AI cost cap | `AI_SCANS_PER_DAY` (50), `AI_TWO_MODEL_SCANS_PER_DAY` (30; over it the scan uses GPT alone), `AI_BRAND_CHECKS_PER_DAY` (20); GPT calls now have a timeout (60 s), 1 retry and an output cap | **fixed**, tested |
| S7 6to4, Teredo, site-local and documentation IPv6 ranges not blocked | Added `2002::/16`, `2001::/32`, `2001:db8::/32`, `100::/64`, `fec0::/10`, `192.88.99.0/24` | **fixed**, tested |
| Rewrite tester prompt not fenced | Copy is fenced and `UNTRUSTED_RULE` added | **fixed** |
| Broken auth error redirect (`/error` did not exist) | `/api/auth/confirm` now redirects to `/auth-error`; site-wide `not-found.tsx` added | **fixed** |
| Grants wider than needed (live): `GRANT ALL` to `anon`/`authenticated` on account, billing and server-only tables; legacy `questions`, `comments`, `video_jobs` still accept inserts from any signed-in user | Migration `20261203000000_least_privilege.sql`: revokes client write/TRUNCATE privileges and drops the three legacy INSERT policies. No data is deleted | **fixed** (applied by the owner on 2026-12-03) |

## 2a. Phase 02 (Ari Agent) review

| Risk | Control | Status |
|---|---|---|
| Model asked (or tricked by website text) to read another user's data | Tools take no user id; `UserScope` comes from the session; every query filters `user_id` and runs under RLS | **controlled**, tested (foreign scan id and conversation id → not found) |
| Prompt injection through scan text (quoted website copy) | Tool results fenced as `<untrusted_tool_result>`, `UNTRUSTED_RULE` in the system prompt; tools are read-only, so injected text cannot cause writes | **controlled** (residual: the model may repeat injected text; links in replies are limited to AriClear pages) |
| Model starts paid or external actions | No write tools; `propose_scan` returns a card only; the scan button calls `/api/analyze` (all plan limits and caps) | **controlled**, tested |
| Cost abuse | Per-minute and per-day message caps by plan; at most `AI_AGENT_MAX_STEPS` model calls per message; output cap and timeout per call; conversation size cap (200 rows) | **controlled** (O2 applies: memory fallback if both stores fail) |
| Raw errors to the browser | Model, database and tool errors map to fixed messages; logs carry codes only (no ids, no content) | **controlled**, tested |
| Conversation tampering | `agent_*` tables: SELECT own only for clients; writes only by the server with the session's user id; rename and delete check ownership | **controlled** once migration `20261204000000` is applied |
| Stored chat content | Conversations may contain business details the user types; kept until the user deletes them (or the account is deleted, by cascade) | **open:** retention policy to decide (O12) |

## 2b. Phase 02.2 (QA remediation, global assistant, form actions)

| Risk | Control | Status |
|---|---|---|
| `/agent` 503 in production | Root cause confirmed read-only on 2026-12-05: `agent_conversations` / `agent_messages` do not exist (PostgREST `PGRST205`); the key and model are fine. Logs now carry a diagnostic `cause` (`db_missing_table:PGRST205`, `db_permission:42501`, `config_missing:ANTHROPIC_API_KEY`, `provider_<status>`, `rate_limit_store_unavailable`, …) with no ids or raw text; `pnpm agent:doctor` is read-only | **diagnosed**; fixed when the owner applies the migrations (O11) |
| Page context sent by the browser to Ari (scan id, issue id, domain, form values) used to reach another user's data, or to inject instructions | Two steps: `parsePageContext` accepts only a closed schema; `verifyPageContext` then drops any scan, issue or domain that is not the user's (via `UserScope`). Form values: allowlisted fields only, sensitive-looking keys dropped, size-capped, fenced as untrusted | **controlled**, tested (`tests/unit/agent-context.test.ts`) |
| Agent writes to forms or submits on its own | Proposals only (`propose_*_fill`): closed action registry (`lib/agent/actions.ts`), fields allowlisted per form, lengths capped, control characters stripped, URLs checked; validated on the server and again on the client; Apply, Replace/Keep and Undo need clicks; nothing is ever submitted by the agent | **controlled**, tested (`tests/unit/agent-actions.test.ts`) |
| Duplicate or concurrent chat turns (double-click, two tabs) costing twice | Turn lock (`agent_conversations.turn_started_at`, stale after 5 minutes): a second request gets 409 `busy`. Cancelled turns save nothing and release the lock | **controlled**, tested; atomicity verified live on a local database |
| Cost visibility | Cache read/write tokens stored per message; estimated cost in the `turn` log | implemented |
| Fabricated findings in scan reports | Quotes verified against the page; unverified quotes removed and the finding marked inferred; absence claims dropped when the text was truncated; technical findings only from measured checks; AI Visibility never shown (not measured) | implemented, tested (`tests/unit/scoring.test.ts`) |
| Cross-user isolation (live) | Local Supabase with the real Claude API: user B got 404 on user A's conversation (GET/POST/PATCH/DELETE); with B's own token, RLS returned none of A's rows and refused writes; A's scan id planted in B's page context was dropped | verified 2026-12-05 (local) |

## 3. Open findings

| # | Finding | Severity | Plan |
|---|---|---|---|
| O2 | Rate limits fall back to a per-instance memory counter if both Upstash and Supabase fail | Low | **Fixed for AI endpoints in Phase 02.2** (fail closed). Non-AI endpoints (auth, PATCH) keep the soft fallback by design |
| O3 | Sign-up reveals whether an email is registered (409); minimum password length is 6 | Low | Phase 03: neutral sign-up reply; raise minimum to 8 in Supabase Auth settings and in code together |
| O4 | DNS-rebinding window in `safeFetch` (resolve, then fetch resolves again) | Low | Phase 03: pin the resolved address (custom dispatcher) |
| O5 | `EMAIL_SIGNING_SECRET` falls back to `CRON_SECRET` | Low | Set a separate `EMAIL_SIGNING_SECRET` in Vercel before email goes live |
| O6 | No security headers (CSP, HSTS, `frame-ancestors`, `X-Content-Type-Options`) | Low–medium | Phase 03: add in `next.config.ts` (CSP must allow GA and Stripe) |
| O7 | GA loads without a consent banner (EU visitors) | Medium (privacy/legal) | Phase 03: Consent Mode v2 plus a banner |
| O8 | History trend chart is gated in the UI only; the data is the user's own scans | Low (revenue, not data) | Accepted; revisit with the visibility product |
| O9 | Brand alignment (Claude Haiku) is open to free accounts (20/day) | Low (cost ≈ $0.002/check) | Product decision |
| O10 | No error tracking or alerting | Medium (operations) | Phase 03 |
| O11 | The Ari Agent migrations were missing in production (the 503, PGRST205) | — | **Fixed:** the owner applied `20261204000000` and `20261205000000` on 2026-12-05; `pnpm agent:doctor` 16/16 OK. Still to confirm: `record_scan` writes `scoring_version` (query in DATABASE-ENVIRONMENTS.md §4); CLI history repair (§5) |
| O12 | No retention period for Ari conversations; the privacy page does not mention them yet | Low–medium (privacy) | Owner decides a period; update the privacy page (Anthropic is already listed as a provider) |
| O13 | Ari Agent was not exercised against the live Claude API in Phase 02 | — | **Done in Phase 02.2** against a local database (8 real turns). Re-check on production after the migrations |
| O14 | The agent's daily message cap counted rejected requests (404/409) | — | **Fixed in Phase 02.3:** the daily quota is counted only for a turn that will run (per-minute limit still counts every request), tested. A turn that fails at the provider still counts |
| O15 | Scoring fixture labels were written by the developer, not independent raters | Low (accuracy claims) | Relabel independently before quoting accuracy publicly |
| O16 | Local development uses the production database and service-role key | Medium (privacy) | Use the local QA stack or a staging project (DATABASE-ENVIRONMENTS.md) |

## 2c. Phase 02.3 review (2026-12-05)

| Item | Finding | Status |
|---|---|---|
| Unexpected commit `f751e8c` | Authored and committed by the owner's git identity (`slavo3dev`), with back-dated author and committer dates (2026-10-07, also in the reflog), pushed to `origin/main` and **auto-deployed to Production by Vercel at 17:30 UTC on 2026-12-05**, while Phase 02.2 was still being written. `6614a94` ("Update phase 2") followed and was deployed at 17:39 UTC. Neither commit was made by an agent (no `git commit` in either agent's log). Production therefore ran in-progress code for about 9 minutes | **explained**; recommend: push to a branch and merge by PR (CI runs), and do not back-date commits (it hides when code reached production) |
| Deployment history | Production deploys (GitHub deployments API): `bc745fc`, `2f2fca4`, `f64a758` (Nov 17), `b48a2b1` (Dec 3, PR #11), `5af19ee` (Dec 3), `f751e8c`, `6614a94` (Dec 5). Every push to `main` deploys | recorded |
| Local development against production | `.env` points localhost at the production Supabase project with the service-role key, so local testing reads and writes real customer data | **open (O16):** use the local QA stack (`scripts/localdb/setup.sh`) or a staging project; keep production keys off laptops where possible |
| Analytics from development | `NEXT_PUBLIC_GA_ID` in `.env` made `pnpm dev` send events to the production GA property | **fixed:** GA loads only in production builds on Vercel production (or outside Vercel), never on a local host (`lib/analyticsConfig.ts`, tested) |
| Consent | No consent configuration exists (no banner, no Consent Mode) | **open (O7)**, unchanged; Phase 03 |
| Sessions left by QA | The local QA Chrome profile (signed in as local test users only) and `local.env.sh` (local demo keys) are in the session scratchpad; no production session or key was copied there | low; deleted when the scratchpad is cleared |
| Rate limits | All AI endpoints fail closed (unchanged) | controlled |
| Conversation persistence, ownership and cross-site context | Covered by tests (`tests/api/agent.test.ts`: 404 on foreign conversations for GET/POST/PATCH/DELETE, nothing saved; `tests/unit/agent-context.test.ts`: foreign scan, issue or domain dropped) and the Phase 02.2 live check | verified |

## 4. Credentials to revoke (owner action)

These exist in the local `.env` (not committed; `.env*` is gitignored and absent from git history) but **no code uses them** after Phase 01. Revoke or rotate them at the provider, then remove them from `.env` and from Vercel. Agents must not delete them.

**Checked 2026-12-05 (names only):** all of them are still in the local `.env`, and `google-tts-credentials.json` is still on disk (gitignored). None has been revoked yet.

| Variable / file | Used by | Action |
|---|---|---|
| `google-tts-credentials.json`, `GOOGLE_TTS_CREDENTIALS_PATH` | nothing (removed video feature) | Delete the key in Google Cloud → IAM → Service accounts, then delete the file |
| `GEMINI_API_KEY` | nothing | Revoke in Google AI Studio |
| `REPLICATE_API_TOKEN` | nothing | Revoke in Replicate |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | nothing | Rotate/revoke in Cloudinary |
| `NEXT_PUBLIC_SUPABASE_MAIL_URL`, `NEXT_PUBLIC_SUPABASE_MAIL_ANON_KEY`, `SUPABASE_MAIL_SERVICE_ROLE_KEY` | nothing after `/api/preorder` was removed | Remove from Vercel; rotate the mail project's service-role key if the project is kept (it holds the old waitlist emails in `mailcollection`, which are kept) |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (unprefixed) | nothing (the app uses the `*_ARI_CLEAR_*` names) | Check which project they point to; remove if unused |
| `NEXT_PUBLIC_ADMIN_EMAILS` | nothing | Remove (it would also be shipped to browsers) |

## 5. Reporting

Report security issues privately to hello@ariclear.com.
