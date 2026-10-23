# Roadmap

Statuses: **done**, **in review**, **proposed**. Each phase ends with a report in `docs/phases/PHASE-XX.md`, and the owner approves it before the next phase starts.

The product has three pillars (Human Understanding, AI Understanding, AI Visibility) and two ways in (the dashboard and Ari Agent). See [PRODUCT-PILLARS.md](../product/PRODUCT-PILLARS.md).

| Phase | Name | Status |
|---|---|---|
| 01 | Foundation, stabilization and cleanup | **done** (merged to `main`) |
| 02 | Ari Agent foundation | **in review** (uncommitted on `main`) |
| 02.2 | QA remediation and contextual agentic experience | **done** (on `main`, deployed 2026-12-05) |
| 02.3 | Final stabilization and agent UI fixes | **in review** (uncommitted on `main`) |
| 03 | Production hardening and decisions | proposed |
| 04 | AI Visibility engine (MVP) | proposed |
| 05 | Local business signals | proposed |
| 06 | Monitoring, alerts and subscriptions | proposed |
| 07 | Agency features and scale | proposed |

Phase 02 was redefined by the owner's Phase 02 addendum (2026-12-03). The earlier "production hardening" Phase 02 moved to Phase 03, unchanged. Every later phase moved down by one.

## Phase 01: Foundation (done)
- **Database:** a reproducible baseline (live schema snapshot), migration status verified, and the least-privilege migration (applied by the owner on 2026-12-03).
- **Security fixes:** the preorder endpoint, update-password, AI limits and timeouts, SSRF ranges, rewrite-tester prompt fencing, raw error text.
- **Legacy removed:** waitlist, first-visit popup, `ScanResultsEnhanced`, starter assets, the dead Tailwind config, duplicate score utilities.
- **Testing:** Vitest (90 tests) and CI.
- **Documentation:** new structure, `README.md`, `AGENTS.md`.

Report: [PHASE-01.md](../phases/PHASE-01.md).

## Phase 02: Ari Agent foundation (in review)
- **`/agent`:** conversational chat with streaming replies, persistent conversations (list, rename, delete), suggested starters, structured cards, tool progress and error states, links to reports.
- **Seven read-only tools:** business overview, latest scan, Human Understanding, AI Understanding, scan history, recommendations, and a scan *proposal* (the user presses the button; `/api/analyze` runs it).
- **Agent layer:** provider-independent modules: services, tools, executor, model adapter (Claude Opus 5.5), orchestrator, conversations. Authorization, validation and rate limits are enforced in code for every tool call.
- **Entry points:** nav "Ask Ari", dashboard, scan report.
- **Migration** `20261204000000_ari_agent.sql` (additive; **not applied**).
- **Docs:** pillars, Ari Agent, agent architecture (including the PROPOSED MCP design).

Report: [PHASE-02.md](../phases/PHASE-02.md).

## Phase 02.2: QA remediation and contextual agentic experience (done)
Added by the owner after the 2026-12-05 manual QA ([MANUAL-QA-2026-12-05.md](../qa/MANUAL-QA-2026-12-05.md)). Several items planned for Phase 03 were pulled forward and are now **done in the working tree**:
- **`/agent` 503:** diagnosed (migration not applied on production, PGRST205); diagnostic causes in logs; `pnpm agent:doctor`.
- **Scoring v2:** rubric points computed in code; evidence verification; no prompt anchoring; versioned; labelled fixture eval. See [SCORING-ENGINE.md](../architecture/SCORING-ENGINE.md). This replaces the Phase 03 "scoring accuracy" item.
- **Terminology and copy:** Human Understanding and AI Understanding everywhere; the "cite you" and "70% of AI answers" claims were removed. This replaces part of the Phase 03 "copy" item.
- **PDF:** rebuilt on one canonical report model with dynamic pagination.
- **Global Ari assistant:** a panel on every signed-in page, page context verified on the server, contextual suggestions and "Ask Ari about this issue". See [AGENTIC-UI.md](../architecture/AGENTIC-UI.md).
- **Agent-assisted forms:** proposals only, with preview, apply and undo; never submitted by the agent.
- **Rate limits fail closed** for every AI endpoint. This replaces that part of the Phase 03 "operations" item.
- **Migration** `20261205000000_scoring_v2_and_agent_turns.sql` (additive; **not applied**).

Report: [PHASE-02.2.md](../phases/PHASE-02.2.md).

## Phase 02.3: Final stabilization and agent UI fixes (in review)
After the owner applied the migrations and found more issues in manual QA:
- one shared, safe Markdown renderer (tables, streaming);
- responsive agent cards using container queries;
- awareness of scoring versions in Ari, plus a portfolio card;
- the `/history` average uses current-method scans only;
- fewer duplicate requests (subscription, scans summary, conversation list);
- GA restricted to production;
- the daily quota counts only turns that run;
- a reproducible local QA database;
- migration verification.

Report: [PHASE-02.3.md](../phases/PHASE-02.3.md).

## Phase 03: Production hardening and decisions (proposed)
- **Owner actions:**
  - confirm `record_scan` writes `scoring_version` and repair the CLI migration history (migrations applied 2026-12-05);
  - set up a staging project, and stop using the production database from localhost;
  - revoke the unused credentials;
  - move Vercel to Pro;
  - choose an email provider.
- **Email:** connect the provider. Digests and alerts depend on it.
- **Scoring follow-ups:** independent relabelling of the fixtures; more fixtures (e-commerce, long pages); performance checks (Core Web Vitals) if wanted.
- **Copy:** check the remaining marketing claims ("PDF included", the time claims).
- **Security headers and consent:** CSP and HSTS, plus GA Consent Mode v2 with a banner.
- **Operations:** error tracking and alerting.
- **Ari Agent follow-ups:**
  - review real usage and cost (token columns, `turn` log);
  - an eval of answers (grounding: no invented facts);
  - decide whether rejected requests count against the daily message cap (SECURITY O14);
  - reduce the per-conversation cache write (~$0.03).
- **Decisions:** D1–D8 in [TARGET-ARCHITECTURE.md](../architecture/TARGET-ARCHITECTURE.md).

## Phase 04: AI Visibility engine MVP (proposed)
- Business, location and competitor onboarding.
- A prompt library, generated and editable.
- Two engines to start (chosen in D1), behind one adapter interface.
- An answer parser (mentions, citations, competitors) and weekly metrics.
- A visibility dashboard showing the evidence (answers and sources).
- Ari Agent read tools for visibility results, available only once real data exists.
- Background jobs (D3) and a cost budget per account.

## Phase 05: Local business signals (proposed)
- GBP and listing data (D5).
- NAP consistency across the website, schema and listings.
- `LocalBusiness` schema validation (address, geo, opening hours, phone).
- Recommendations that link signals to visibility gaps.

## Phase 06: Monitoring and subscriptions (proposed)
- Recurring Stripe subscriptions with a customer portal (D4).
- Weekly runs, alerts and the email digest.
- Monitoring set-up from Ari Agent, only with explicit approval.
- Migration path for one-time customers, with their existing terms honoured.

## Phase 07: Agencies and scale (proposed)
- Multi-client workspaces and white-label reports.
- Bulk onboarding and API access; the authenticated MCP server (D8).
