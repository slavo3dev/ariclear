# AriClear

AriClear checks whether people and AI systems understand a website. It reads a homepage like a first-time visitor and like an AI indexer, runs technical checks for AI crawlers, and returns scores, specific fixes and rewritten copy. Paid plans add re-scans, score history, a rewrite tester, technical checks and PDF reports. **Ari Agent** (beta, `/agent`) is a chat that explains saved scans, compares them, prioritises fixes and helps rewrite copy.

**Direction:** three pillars: Human Understanding and AI Understanding (built), and AI Visibility for local businesses (**not built yet**). They are reached through the dashboard and Ari Agent (Prototype.NEXT LLC). See [PRODUCT-PILLARS.md](docs/product/PRODUCT-PILLARS.md). See [docs/product/PRODUCT-VISION.md](docs/product/PRODUCT-VISION.md) and [docs/roadmap/ROADMAP.md](docs/roadmap/ROADMAP.md).

## Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router; `proxy.ts` is the middleware), React 19, TypeScript |
| Styling | Tailwind CSS 4 (tokens in `app/globals.css` `@theme`) |
| Auth and database | Supabase (Postgres, RLS, SECURITY DEFINER functions) |
| Payments | Stripe Checkout, one-time 6-month plans |
| AI | OpenAI `gpt-4o-mini` (all scans), Anthropic Claude Opus 5.5 (Legion two-model scans, Ari Agent), Claude Haiku 5.5 (brand alignment beta) |
| Hosting | Vercel (one daily cron) |
| Tests | Vitest; CI on GitHub Actions |

It is a single Next.js app (not a monorepo). `@ariclear/components` is a path alias for `app/components`.

## Getting started

```bash
pnpm install
cp .env.example .env.local   # fill in the values; every variable is documented there
pnpm dev                     # http://localhost:3000
```

Checks (all must pass before a change is done):

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Ari Agent set-up check (read-only; needs the env): `pnpm agent:doctor`.

## Layout

```
app/                 pages and API routes (app/api/**/route.ts), UI in app/components/
lib/analysis/        page fetch, evidence, extraction, prompts, quote checks, technical checks, two-model merge
lib/scoring/         rubric scoring v2 (criteria, points, versions)
lib/report/          canonical report model and the PDF
lib/ai/limits.ts     AI timeouts, output caps and daily limits (env-configurable)
lib/score.ts         score maths and score colours (one source of truth)
lib/entitlements*.ts plans and limits (pure + server)
lib/security/        SSRF-safe fetch, rate limiting
lib/billing/         Stripe
lib/brand/           brand alignment (beta)
lib/agent/           Ari Agent: services, tools, executor, model adapter, orchestrator, conversations
lib/email/           score digest (no email provider connected yet)
supabase/baseline/   snapshot of the live production schema (structure only)
supabase/migrations/ schema changes (run by hand in the Supabase SQL Editor)
tests/               Vitest: tests/unit, tests/api
scripts/eval/        scoring eval: labelled fixtures or golden sites (calls real AI APIs)
docs/                product, architecture, roadmap, phases, security, audit
```

## Documentation

- [AGENTS.md](AGENTS.md): rules for AI coding agents and the definition of done
- [Current architecture](docs/architecture/CURRENT-ARCHITECTURE.md) (implemented)
- [Target architecture](docs/architecture/TARGET-ARCHITECTURE.md) (proposed)
- [Ari Agent](docs/product/ARI-AGENT.md), [its architecture](docs/architecture/AGENT-ARCHITECTURE.md) and [the assistant UI](docs/architecture/AGENTIC-UI.md)
- [Scoring engine](docs/architecture/SCORING-ENGINE.md) (rubric scoring v2)
- [Manual QA, 2026-12-05](docs/qa/MANUAL-QA-2026-12-05.md) and the [QA backlog](docs/qa/QA-BACKLOG.md)
- [Database environments](docs/architecture/DATABASE-ENVIRONMENTS.md) (local QA stack: `bash scripts/localdb/setup.sh`)
- [Security](docs/security/SECURITY.md)
- [Roadmap](docs/roadmap/ROADMAP.md) and [phase reports](docs/phases/)
- [Baseline audit, 2026-12-03](docs/audit/ARICLEAR-FULL-AUDIT.md)

## Database

The production schema is captured in `supabase/baseline/20261203_live_public_schema.sql`. Migrations are written to `supabase/migrations/` and applied **by hand** in the Supabase SQL Editor after review. A migration's header says whether it is applied.

## License

Proprietary. © Prototype.NEXT LLC.
