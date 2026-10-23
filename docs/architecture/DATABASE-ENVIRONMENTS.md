# Database environments: reproducing the schema

Status: **IMPLEMENTED** for local and production. A staging project is **PROPOSED**; none exists yet.

## 1. Sources of truth

| File | What it is |
|---|---|
| `supabase/baseline/20261203_live_public_schema.sql` | A snapshot of the live `public` schema taken on 2026-12-03. It already contains every migration up to `20261118000000`. |
| `supabase/migrations/*.sql` | Every change since. Each file's header says whether it has been applied, how to verify it and how to roll it back. |
| `scripts/localdb/config.toml` | The Supabase CLI config for the isolated local QA stack (project id `ariclear-localqa`, ports 553xx). |
| `scripts/localdb/setup.sh` | Builds `.localdb/` (gitignored) from the baseline plus the newer migrations, then starts the stack. |

**Schema = baseline + every migration newer than `20261118000000`, in filename order.** Today that means:
1. `20261203000000_least_privilege.sql`
2. `20261204000000_ari_agent.sql`
3. `20261205000000_scoring_v2_and_agent_turns.sql`

## 2. Local (isolated QA database)

```bash
bash scripts/localdb/setup.sh           # first time, or to start it again (keeps data)
bash scripts/localdb/setup.sh --reset   # rebuild the schema from scratch (drops local data)
cd .localdb && supabase status          # local URL and keys (public CLI demo keys)
cd .localdb && supabase stop            # stop
```

- **To point the app at it:** put the local URL and keys in `.env.local`. Never use the production `.env` while testing.
- **Verified:** this stack runs the same schema as production (same baseline file, byte for byte, plus the same three migrations). The agent doctor passes 16 of 16 checks against it.
- **What it is used for:**
  - Ari's live checks: conversations, the turn lock and isolation between users;
  - browser QA;
  - the screenshots in `docs/phases/screenshots/`.
- **Seed data:** none is committed. Create test users in the local Auth (Studio at `http://127.0.0.1:55323`) and run scans against public sites.

**Important:** localhost development has so far used the **production** Supabase project (`.env`). That runs real customer data through a laptop, with the service-role key on disk. Use the local stack, or a staging project, for development.

## 3. Staging (PROPOSED)

There is no staging project yet. To create one:
1. Create a new Supabase project.
2. In its SQL Editor, run the baseline file, then each newer migration in order.
3. Run the verify queries in each migration header.
4. Set the staging URL and keys in the Vercel *Preview* environment only.

Analytics stay off in previews (`lib/analyticsConfig.ts`).

## 4. Production

Migrations are applied **by hand** in the Supabase SQL Editor by the owner, after review. Agents never apply them.

**State on 2026-12-05:** the owner applied `20261204000000` and `20261205000000`.

Verified read-only on 2026-12-05 (`pnpm agent:doctor`, 16 of 16 OK):
- the agent tables are reachable with the service role and refused for anon (42501);
- the columns `turn_started_at`, `cache_read_tokens`, `cache_write_tokens`, `scans.scoring_version` and `scans.analysis` are present;
- the model is available.

Ari saves messages with cache token counts.

**Not yet verified:** that `record_scan()` writes the new columns. No scan has run since the migration. Run this check, which should return `true`:

```sql
select pg_get_functiondef('public.record_scan(uuid, text, text, integer, integer, jsonb)'::regprocedure)
  like '%scoring_version%';
```

You can also run one scan and check that its row has `scoring_version = 2`.

## 5. Migration history (CLI bookkeeping)

The SQL Editor does not record migrations in `supabase_migrations.schema_migrations`, so the CLI's history does not match the real schema. To reconcile it, **after** the checks in §4 pass:

```bash
supabase migration list            # asks for the database password
# For each version shown as local-only that is verified as applied:
supabase migration repair --status applied 20261204000000 20261205000000
```

- `repair` writes only the history table; it does not run any SQL.
- Do **not** mark a migration as applied unless its schema changes were verified.
- Older versions (up to `20261203000000`) may also show as local-only. Mark each one only after checking its effect. The baseline already contains everything up to `20261118000000`, and `20261203000000` was verified live on 2026-12-03.

Agents do not run `repair` (it writes to production). The owner runs it.
