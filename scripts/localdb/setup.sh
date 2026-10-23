#!/usr/bin/env bash
# scripts/localdb/setup.sh
# Build and start the isolated local QA database ("ariclear-localqa") from the
# repo: the production baseline snapshot plus every migration after it.
# Needs Docker and the Supabase CLI. Touches nothing remote.
#
#   bash scripts/localdb/setup.sh          # build .localdb/ and start
#   bash scripts/localdb/setup.sh --reset  # rebuild the schema (drops local data)
#   cd .localdb && supabase stop           # stop it
#
# Ports 553xx (API http://127.0.0.1:55321, DB 55322), so it can run next to
# another local Supabase project on the default 543xx ports.
# `supabase status` (run in .localdb) prints the local URL and keys for
# .env.local; they are the CLI's public demo keys, not secrets.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$ROOT/.localdb"
BASELINE="$ROOT/supabase/baseline/20261203_live_public_schema.sql"
# Migrations already contained in the baseline snapshot end here.
BASELINE_INCLUDES_UP_TO="20261118000000"

mkdir -p "$WORK/supabase/migrations"
cp "$ROOT/scripts/localdb/config.toml" "$WORK/supabase/config.toml"
rm -f "$WORK/supabase/migrations/"*.sql
cp "$BASELINE" "$WORK/supabase/migrations/20261201000000_baseline.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
	v="$(basename "$f" | cut -d_ -f1)"
	if [[ "$v" > "$BASELINE_INCLUDES_UP_TO" ]]; then cp "$f" "$WORK/supabase/migrations/"; fi
done

cd "$WORK"
echo "Migrations:"; ls supabase/migrations
supabase start
if [[ "${1:-}" == "--reset" ]]; then supabase db reset --local; fi
supabase status
