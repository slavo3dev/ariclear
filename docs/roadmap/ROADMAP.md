# Roadmap

Statuses: **done**, **in review**, **proposed**. Each phase ends with a report in `docs/phases/PHASE-XX.md`, and the owner approves it before the next phase starts.

| Phase | Name | Status |
|---|---|---|
| 01 | Foundation, stabilization and cleanup | **in review** (branch `phase-01-foundation`) |
| 02 | Production hardening and decisions | proposed |
| 03 | AI Visibility engine (MVP) | proposed |
| 04 | Local business signals | proposed |
| 05 | Monitoring, alerts and subscriptions | proposed |
| 06 | Agency features and scale | proposed |

## Phase 01: Foundation (in review)
- **Database:** a reproducible baseline (live schema snapshot), migration status verified, and the least-privilege migration (applied by the owner on 2026-12-03).
- **Security fixes:** the preorder endpoint, update-password, AI limits and timeouts, SSRF ranges, rewrite-tester prompt fencing, raw error text.
- **Legacy removed:** waitlist, first-visit popup, `ScanResultsEnhanced`, starter assets, the dead Tailwind config, duplicate score utilities.
- **Testing:** Vitest (90 tests) and CI.
- **Documentation:** new structure, `README.md`, `AGENTS.md`.

Report: [PHASE-01.md](../phases/PHASE-01.md).

## Phase 02: Production hardening and decisions (proposed)
- **Owner actions:**
  - revoke the unused credentials;
  - move Vercel to Pro;
  - choose an email provider.
- **Email:** connect the provider. Digests and alerts depend on it.
- **Scoring accuracy** (the deferred eval fix):
  - remove the "20–55" anchor from the prompt;
  - score from a checklist in code;
  - temperature 0 and a seed;
  - a labelled accuracy eval, not only stability.
- **Copy:** make the marketing copy match the product: "cite you", "PDF included" and the time claims.
- **Security headers and consent:** CSP and HSTS, plus GA Consent Mode v2 with a banner.
- **Operations:** error tracking and alerting, and rate limits that fail closed for AI endpoints.
- **Decisions:** D1–D7 in [TARGET-ARCHITECTURE.md](../architecture/TARGET-ARCHITECTURE.md).

## Phase 03: AI Visibility engine MVP (proposed)
- Business, location and competitor onboarding.
- A prompt library, generated and editable.
- Two engines to start (chosen in D1), behind one adapter interface.
- An answer parser (mentions, citations, competitors) and weekly metrics.
- A visibility dashboard showing the evidence (answers and sources).
- Background jobs (D3) and a cost budget per account.

## Phase 04: Local business signals (proposed)
- GBP and listing data (D5).
- NAP consistency across the website, schema and listings.
- `LocalBusiness` schema validation (address, geo, opening hours, phone).
- Recommendations that link signals to visibility gaps.

## Phase 05: Monitoring and subscriptions (proposed)
- Recurring Stripe subscriptions with a customer portal (D4).
- Weekly runs, alerts and the email digest.
- Migration path for one-time customers, with their existing terms honoured.

## Phase 06: Agencies and scale (proposed)
- Multi-client workspaces and white-label reports.
- Bulk onboarding and API access.
