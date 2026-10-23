// lib/analyticsConfig.ts
// When Google Analytics may load (Phase 02.3). Production analytics stays on;
// development, Vercel previews and a production build opened on localhost
// never send data to the production GA property.
//
// Consent: the app has no consent configuration yet (no banner, no Consent
// Mode; SECURITY.md O7, Phase 03). When it exists, its check belongs here.

const GA_ID = /^G-[A-Z0-9]{4,20}$/;

/** Hosts that are never production (checked again in the browser). */
export const LOCAL_HOST_PATTERN = '^(localhost|127\\.\\d+\\.\\d+\\.\\d+|\\[::1\\]|::1|0\\.0\\.0\\.0)$|\\.local$';

export type AnalyticsEnv = {
	gaId?: string;
	nodeEnv?: string;
	/** Vercel: 'production' | 'preview' | 'development'; unset outside Vercel. */
	vercelEnv?: string;
};

/** The GA id to load, or null when analytics must stay off for this build. */
export function analyticsId(env: AnalyticsEnv): string | null {
	const id = env.gaId?.trim();
	if (!id || !GA_ID.test(id)) return null;
	if (env.nodeEnv !== 'production') return null;
	if (env.vercelEnv && env.vercelEnv !== 'production') return null;
	return id;
}

/**
 * Inline script run before GA loads: on a local host it sets GA's official
 * opt-out flag (window['ga-disable-<id>']), so `pnpm build && pnpm start`
 * on a laptop sends nothing. `id` must already be validated by analyticsId.
 */
export function localOptOutScript(id: string): string {
	return `if(new RegExp(${JSON.stringify(LOCAL_HOST_PATTERN)}).test(location.hostname))window[${JSON.stringify(`ga-disable-${id}`)}]=true;`;
}
