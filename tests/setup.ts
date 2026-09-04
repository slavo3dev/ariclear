// tests/setup.ts
// Runs before every test file. Keeps tests hermetic: no shared rate-limit
// store, no real credentials, silent logger.

for (const key of [
	'UPSTASH_REDIS_REST_URL',
	'UPSTASH_REDIS_REST_TOKEN',
	'SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY',
	'NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL',
	'NEXT_PUBLIC_SUPABASE_ARI_CLEAR_ANON_KEY',
	'OPENAI_API_KEY',
	'ANTHROPIC_API_KEY',
	'STRIPE_SECRET_KEY',
	'STRIPE_WEBHOOK_SECRET',
	'SCAN_MODE',
]) {
	delete process.env[key];
}
for (const key of Object.keys(process.env)) {
	if (key.startsWith('AI_')) delete process.env[key];
}
process.env.LOG_LEVEL = 'silent';
