# AGENTS.md: rules for AI coding agents working on AriClear

Read this file before changing anything. Humans are welcome to follow it too.

## 1. Where things are

| You need | Read |
|---|---|
| What the product is and where it is going | `docs/product/PRODUCT-VISION.md` |
| How the code works **today** (implemented) | `docs/architecture/CURRENT-ARCHITECTURE.md` |
| The planned design (**proposed, not built**) | `docs/architecture/TARGET-ARCHITECTURE.md` |
| How scores are computed (rubric v2) | `docs/architecture/SCORING-ENGINE.md` |
| The global Ari panel, page context, form actions | `docs/architecture/AGENTIC-UI.md` |
| Database: local QA stack, staging, production, migration history | `docs/architecture/DATABASE-ENVIRONMENTS.md` |
| Open QA items | `docs/qa/QA-BACKLOG.md` |
| The three product pillars | `docs/product/PRODUCT-PILLARS.md` |
| Ari Agent: product and architecture | `docs/product/ARI-AGENT.md`, `docs/architecture/AGENT-ARCHITECTURE.md` |
| What phase we are in and what comes next | `docs/roadmap/ROADMAP.md`, `docs/phases/` |
| Security model, open findings, credentials to revoke | `docs/security/SECURITY.md` |
| The baseline audit (2026-12-03, commit `f64a758`) | `docs/audit/ARICLEAR-FULL-AUDIT.md` |
| Old docs (historical, often wrong) | `docs/archive/` (do not trust them) |

## 2. Commands

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm lint         # ESLint, must be 0 errors and 0 warnings
pnpm typecheck    # tsc --noEmit, must be 0 errors
pnpm test         # Vitest (tests/**), must pass
pnpm build        # production build, must pass
pnpm check        # lint + typecheck + test
pnpm eval         # scoring eval: --set=fixtures|golden (calls real AI APIs, costs money)
pnpm agent:doctor # read-only check of agent env, tables and model (needs the owner's go-ahead for production)
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test and build on every push and PR.

## 3. Non-negotiable rules

1. **Never touch production.** Do not deploy, do not push to `main`, do not merge without the owner's approval. Do not commit unless asked.
2. **Database:** every change is a new file in `supabase/migrations/` and is **not run by you**. Write a header saying `NOT APPLIED`, what it does, how to verify it and how to roll it back. No destructive migrations (dropping tables, columns or data) without explicit approval. Read-only inspection of production (`supabase db dump`, `supabase migration list`) only when the owner authorizes it.
3. **Secrets:** never print, log, commit or delete secrets or credential files. Never send user data (emails, ids, URLs of customers) to external services or logs.
4. **Logging:** use `lib/logger.ts`. Never log user ids, emails, tokens or raw database/provider errors. Log short error codes (`errorCode(err)`).
5. **Errors to clients:** never return raw internal error text. Return a short, human message; use typed errors whose messages are written for users (`ScanError`, `BrandCheckError`, `UnsafeUrlError`).
6. **Fetching user-supplied URLs:** always through `lib/security/safeFetch.ts` (SSRF guard). Never call `fetch` on a user URL directly.
7. **Prompts:** anything from a website or a user goes to a model inside `fence()` with `UNTRUSTED_RULE` in the system prompt (`lib/analysis/untrusted.ts`).
8. **AI cost:** every model call has a timeout and an output cap, and every user-triggered AI endpoint has per-minute and per-day limits (`lib/ai/limits.ts`, `lib/security/rateLimit.ts`).
9. **Entitlements:** plan checks are enforced on the server (`lib/entitlements.ts` + `lib/entitlements.server.ts`). UI checks are only for display.
10. **Scores:** score maths and score colours come from `lib/score.ts`; rubric points from `lib/scoring/rubric.ts`. Do not add new thresholds in components.
    - Scores are computed in code from the rubric. Never ask a model for a 0–100 score, and never anchor a prompt with an expected range ("most sites score…").
    - Every finding needs evidence: a quote verified on the page (`lib/analysis/evidenceCheck.ts`) or a measured check. Never report something missing that was not inspected; "could not check" is `unknown`, not missing.
    - Issue categories come from `lib/analysis/taxonomy.ts`. Technical, accessibility, crawler and structured-data issues come only from checks.
    - Changing the rubric means a new `SCORING_VERSION`. Scores of different versions are never compared (`scoresComparable`).
    - The report page, PDF, agent and history read scans through `canonicalFromScanRow` (`lib/report/canonical.ts`). Do not parse scan rows elsewhere.
11. **Dependencies:** no new dependency without a stated reason in the PR/report.
12. **Labels in docs:** mark anything not built as **PROPOSED** (or PLANNED), and beta features as EXPERIMENTAL/beta. Never describe planned features as existing.
13. **Pillars:** Human Understanding and AI Understanding are core. Never remove or replace them with AI Visibility work, and never show a visibility number that was not measured. Use these names (not "clarity score", "AI-SEO" or "AI readability"), and never claim a scan measures what ChatGPT, Gemini or Perplexity say or cite.
14. **Ari Agent tools** (`lib/agent/tools.ts`):
    - every tool calls an application service in `lib/agent/services/` (no duplicated analysis logic);
    - every tool takes a closed input schema and reads through `UserScope`;
    - every tool runs through `executeTool` (validation, rate limit, timeout, safe errors).
    - Never add a tool for a capability that is not built.
    - Any tool that writes, spends money, reaches outside, deletes or commits to something recurring must require explicit user approval in the UI (like `propose_scan`) and the same server-side checks as the existing route.
    - Keep the agent system prompt fixed: per-turn data goes in the user message (`contextBlock`).
    - The message history is append-only. Never edit or trim saved assistant content.
    - Page context from the browser is untrusted: parse it (`parsePageContext`) and verify it against the user's data (`verifyPageContext`) before use; form values are allowlisted and fenced.
    - Form help is proposal-only (`lib/agent/actions.ts`): new forms are added to the registry with allowlisted fields and caps. The agent never submits a form or touches arbitrary DOM.
15. **Rate limits for AI work fail closed:** call `rateLimit`/`rateLimitAll` with `{ failClosed: true }` and return 503 on `storeUnavailable`. Count a daily quota only for work that will run (after ownership and busy checks).
16. **Scoring versions everywhere:** any average, ranking, delta or trend over scans uses only scans with the same `scoring_version` (`scoresComparable`); otherwise show each score with its version and say they are not directly comparable. Agent tools and cards carry `scoringVersion`.
17. **Development data:** test against the local QA stack (`bash scripts/localdb/setup.sh`), never the production database. Analytics never load outside production (`lib/analyticsConfig.ts`).
18. **Agent replies** render through the one shared Markdown renderer (no raw HTML, safe links only), used by both `/agent` and the side panel.

## 4. Definition of done (every task, every phase)

- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` all pass.
- [ ] New or changed behaviour has tests in `tests/` (unit in `tests/unit`, route handlers in `tests/api`). No test may call a real network service or database.
- [ ] **Documentation updated in the same change:**
  - `docs/architecture/CURRENT-ARCHITECTURE.md` when routes, tables, models, env vars or flows change;
  - `docs/security/SECURITY.md` when a finding is fixed or found;
  - `.env.example` for every new env var;
  - `docs/phases/PHASE-XX.md` for the current phase (what changed, files, tests, open items);
  - `docs/roadmap/ROADMAP.md` when scope or order changes.
- [ ] A short report: what changed, files added/modified/removed, how to test, SQL the owner must run, open questions.

## 5. Conventions

- TypeScript strict; tabs; single quotes in new code.
- Path aliases: `@/…` is the repo root; `@ariclear/components` is `app/components`.
- Route files (`app/api/**/route.ts`) may only export handlers and Next config (`runtime`, `maxDuration`, `dynamic`); helpers go in `lib/`.
- Plan names: internal tiers are `free`, `starter` (Gladiator), `pro` (Centurion). Legion is `pro` with `websites_limit` > 3.
