# Target architecture (PROPOSED: NOT IMPLEMENTED)

> **Everything in this document is a proposal** unless a line says IMPLEMENTED. What exists today is in [CURRENT-ARCHITECTURE.md](CURRENT-ARCHITECTURE.md). The Ari Agent layer (Phase 02, extended in 02.2) is IMPLEMENTED (beta) and described in [AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md) and [AGENTIC-UI.md](AGENTIC-UI.md). Rubric scoring v2 is IMPLEMENTED: [SCORING-ENGINE.md](SCORING-ENGINE.md). Decisions marked **OPEN** need the owner's approval before the AI Visibility work (Phase 04) starts.

**Product frame (Phase 02 addendum):** three pillars (Human Understanding, AI Understanding, AI Visibility) and two interaction models (dashboard, Ari Agent) over **one service layer**. AI Visibility is added next to the understanding pillars; it never replaces them. See [PRODUCT-PILLARS.md](../product/PRODUCT-PILLARS.md).

## 1. Principles

- **Keep the monolith.** One Next.js app on Vercel plus one Supabase project. No microservices and no framework migration (Phase 01 scope rules).
- **Reuse what works:** auth, entitlements, Stripe, `safeFetch`, rate limits, AI limits, prompt fencing, the scan pipeline, the cron, the dashboard and report shell.
- **Measure, don't guess.** Visibility numbers come from real answers returned by AI search engines, stored with their sources, not from one model's opinion of a page.
- **Long work runs in background jobs**, not inside an HTTP request.
- **Every engine call is metered:** timeouts, caps, a cost per run and a monthly budget per account.
- **One service layer, two interfaces.** Every capability is an application service with an authorization scope (`UserScope`) first. The dashboard routes and Ari Agent's tools both call it; an authenticated MCP server can expose the same tools later (AGENT-ARCHITECTURE §7).

## 2. Proposed components

```
                 ┌───────────────────────── Next.js app (Vercel) ─────────────────────────┐
 Browser ───────►│ pages: onboarding (business + locations + competitors), visibility      │
                 │        dashboard, reports, settings, billing, /agent (Ari, IMPLEMENTED)│
                 │ api:   CRUD for businesses/locations/prompts; run status; reports      │
                 │        └──► enqueue jobs                                               │
                 │ jobs:  visibility-run, website-scan, local-signals, alerts, digest     │
                 └───────────────┬───────────────────────────────┬────────────────────────┘
                                 │                               │
                    ┌────────────▼───────────┐       ┌───────────▼─────────────────┐
                    │ Engine adapters        │       │ Local signal sources        │
                    │ (one interface)        │       │ - Google Places / GBP data  │
                    │ - OpenAI (web search)  │       │ - site NAP + LocalBusiness  │
                    │ - Perplexity           │       │   schema (existing checks)  │
                    │ - Gemini (grounded)    │       │ - review counts/ratings     │
                    │ - Google AI Overviews  │       └─────────────────────────────┘
                    │   via a SERP provider  │
                    │ - Claude (web search)  │
                    └────────────┬───────────┘
                                 ▼
                    Answer parser: brand mentions, rank/position, sentiment,
                    citations (URLs/domains), competitor mentions
                                 ▼
                    Metrics: visibility score, share of voice, citation rate,
                    by engine / prompt / location / week
                                 ▼
                    Supabase: time series + raw answers (retention policy)
```

### 2.1 Visibility run (core of the pivot)
1. **Load the run's inputs.** For each business and location, load the prompt set, for example "best emergency plumber in Austin" or "who fixes water heaters near 78704". Prompts are generated from the category and location, and the owner can edit them.
2. **Ask every enabled engine every prompt.** Store the full answer, the cited sources, the engine, the model version and the cost.
3. **Parse each answer:**
   - Is the brand mentioned, and at what position?
   - Is its domain cited?
   - Which competitors appear?
   - What is the sentiment?
4. **Aggregate** into weekly metrics, then compare with the previous run and raise alerts.

### 2.1a Pillars as services
| Pillar | Services | Status |
|---|---|---|
| Human Understanding | scan pipeline (`lib/analysis`), saved scans, `lib/agent/services/scans` (read) | IMPLEMENTED |
| AI Understanding | scan pipeline, technical checks, saved scans | IMPLEMENTED; `LocalBusiness` checks PROPOSED |
| AI Visibility | visibility runs, answer parser, metrics (2.1–2.2) | PROPOSED |

When the visibility services exist, Ari Agent gets read tools for them (for example `get_visibility_summary` and `get_competitor_mentions`), and only then. Running a visibility measurement from chat will need explicit user approval and the account's budget check, like `propose_scan` today.

### 2.2 Data model sketch (new tables, additive only)
- `businesses` (owner, name, website, category)
- `locations` (business, address, city, geo, GBP place id)
- `competitors` (business, name, domain)
- `prompts` (business, location, text, source: generated or custom, active)
- `visibility_runs` (business, started_at, status, cost_usd)
- `engine_answers` (run, prompt, engine, model, answer_text, raw_json, cost_usd)
- `answer_mentions` (answer, entity: brand or competitor, position, sentiment)
- `answer_citations` (answer, url, domain, is_own_domain)
- `visibility_metrics_weekly` (business, location, engine, week, visibility, share_of_voice, citation_rate)
- `alerts` (business, kind, payload, sent_at)

All tables get RLS (owner reads their own rows) and writes go through the service role or SECURITY DEFINER functions, as today.

### 2.3 Jobs
**OPEN:** the queue technology. Options:
- **Vercel Queues / Workflow:** the same platform as today.
- **Inngest or Trigger.dev:** managed queues with retries.
- **Supabase Queues (pgmq) plus cron:** everything stays in Postgres.

The criteria are retries, per-account concurrency limits, cost visibility and a local development story.

### 2.4 Billing
**OPEN:** monitoring is recurring by nature. The proposal is Stripe subscriptions (monthly or annual) with a customer portal, keeping one-time plans for existing customers until their terms end. Existing customer terms must not change (Phase 01 rule).

### 2.5 Cost control
- Each plan has a budget: prompts × engines × runs per month.
- A run is refused or downgraded before it starts if it would exceed the budget.
- `lib/ai/limits.ts` grows into a per-account budget table.

## 3. Open decisions (owner)

| # | Decision | Notes |
|---|---|---|
| D1 | Which engines at launch | Cost and terms differ per provider; AI Overviews needs a SERP vendor |
| D2 | Official APIs vs SERP/scraping vendors | Terms of service, stability, cost per answer |
| D3 | Queue technology | See 2.3 |
| D4 | Subscription pricing and migration of one-time plans | See 2.4 |
| D5 | GBP data source and its terms | Google Places API vs third-party listings data |
| D6 | Answer retention period | Raw answers are large; metrics are small |
| D7 | Email provider (needed for digests and alerts) | e.g. Resend |
| D8 | MCP server: when, and which scopes first | Design in AGENT-ARCHITECTURE §7; not before Phase 04 |

**Decided in Phase 02.2:**
- Scores are rubric points computed in code (scoring v2) and versioned; scores from different versions are never compared.
- One canonical report model (`lib/report/canonical.ts`) serves the report page, PDF, agent and history; future visibility data is added to it as a separate, measured section.
- Ari is one assistant with one backend: the side panel and `/agent` share conversations. Page context comes from the browser but is verified on the server before use.
- Agent form help is proposal-only, through a closed action registry; agents never submit forms.

**Decided in Phase 02:**
- Ari Agent uses Claude Opus 5.5, through the Messages API with our own loop (provider-independent adapters).
- Ari Agent is open to all signed-in accounts with daily caps: 15 messages a day on free accounts, 100 on paid plans.
