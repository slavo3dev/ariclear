// lib/analysis/siteEvidence.ts
// SERVER ONLY. Verified technical evidence about a page, gathered ONCE per
// scan and shared by:
//   * the deterministic technical checks (lib/analysis/technicalChecks),
//   * the scoring rubric (lib/scoring/rubric),
//   * the model prompt, as a block of verified facts, so the model never
//     claims, say, "no structured data" when the page has JSON-LD (the page
//     text it reads has scripts removed).
//
// Everything here is measured, not judged. Side resources (robots.txt,
// sitemap, llms.txt) record whether they were actually checked: a timeout
// is "unknown", never "missing".
//
// Fetched content is untrusted: it is parsed, counted and truncated here,
// and anything that reaches a model goes inside fence() (lib/analysis/untrusted).

import * as cheerio from 'cheerio';
import { safeFetch } from '@/lib/security/safeFetch';

export const SCAN_USER_AGENT = 'AriClearBot/1.0 (+https://ariclear.com)';

/** Bots that fetch pages to ANSWER users (blocking them hurts AI answers). */
export const ANSWER_BOTS = [
	'OAI-SearchBot',
	'ChatGPT-User',
	'PerplexityBot',
	'Perplexity-User',
	'Claude-SearchBot',
	'Claude-User',
];
/** Bots that collect TRAINING data (blocking them is a legitimate choice). */
export const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot', 'Applebot-Extended'];

/** Schema.org types that say what the business is. */
export const BUSINESS_TYPES = new Set([
	'Organization',
	'Corporation',
	'LocalBusiness',
	'ProfessionalService',
	'Product',
	'SoftwareApplication',
	'WebApplication',
	'Service',
	'Person',
	'Store',
	'Restaurant',
	'MedicalBusiness',
	'LegalService',
	'HomeAndConstructionBusiness',
	'AutomotiveBusiness',
	'FoodEstablishment',
	'HealthAndBeautyBusiness',
	'FinancialService',
	'EducationalOrganization',
	'NGO',
]);

export type Tri = 'yes' | 'no' | 'unknown';

export type SiteEvidence = {
	requestedUrl: string;
	finalUrl: string;
	origin: string;
	https: boolean;
	/** Best guess at the site's name (og:site_name, title, host). */
	name: string;
	title: string;
	metaDescription: string;
	/** Content of <meta name="robots">, if any. */
	metaRobots: string | null;
	noindex: boolean;
	canonical: string | null;
	lang: string | null;
	viewport: boolean;
	h1s: string[];
	h2s: string[];
	og: { title: string | null; description: string | null; image: string | null };
	jsonLd: {
		blocks: number;
		parseErrors: number;
		types: string[];
		businessType: boolean;
		/** Business facts found inside the JSON-LD. */
		hasAddress: boolean;
		hasPhone: boolean;
		hasOpeningHours: boolean;
	};
	/** Characters of text in the raw HTML (no JavaScript run). */
	rawTextChars: number;
	images: { total: number; missingAlt: number };
	links: { tel: boolean; mailto: boolean };
	navLinks: { text: string; href: string }[];
	robots: {
		status: Tri; // yes = a robots.txt was read; no = none; unknown = could not check
		blockedAnswerBots: string[];
		blockedTrainingBots: string[];
		/** "User-agent: *" disallows the whole site. */
		allBlocked: boolean;
		sitemaps: string[];
	};
	sitemap: { status: Tri; source: 'robots' | 'sitemap.xml' | null };
	llmsTxt: { status: Tri };
};

// ─── robots.txt ─────────────────────────────────────────────────────────────

type RobotsGroup = { agents: string[]; disallow: string[]; allow: string[] };

export function parseRobots(text: string): { groups: RobotsGroup[]; sitemaps: string[] } {
	const groups: RobotsGroup[] = [];
	const sitemaps: string[] = [];
	let current: RobotsGroup | null = null;
	let lastWasAgent = false;

	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.split('#')[0].trim();
		if (!line) continue;
		const idx = line.indexOf(':');
		if (idx < 0) continue;
		const key = line.slice(0, idx).trim().toLowerCase();
		const value = line.slice(idx + 1).trim();

		if (key === 'user-agent') {
			if (!current || !lastWasAgent) {
				current = { agents: [], disallow: [], allow: [] };
				groups.push(current);
			}
			current.agents.push(value.toLowerCase());
			lastWasAgent = true;
		} else {
			lastWasAgent = false;
			if (key === 'sitemap') sitemaps.push(value);
			else if (current && key === 'disallow') current.disallow.push(value);
			else if (current && key === 'allow') current.allow.push(value);
		}
	}
	return { groups, sitemaps };
}

/** true if this agent is blocked from the whole site ("Disallow: /"). */
export function blocksWholeSite(groups: RobotsGroup[], agent: string): boolean {
	const a = agent.toLowerCase();
	const specific = groups.filter((g) => g.agents.includes(a));
	const applicable = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
	return applicable.some((g) => g.disallow.includes('/') && !g.allow.includes('/'));
}

// ─── HTML ───────────────────────────────────────────────────────────────────

function collectJsonLd(node: unknown, out: { types: Set<string>; keys: Set<string> }) {
	if (Array.isArray(node)) {
		node.forEach((n) => collectJsonLd(n, out));
		return;
	}
	if (node && typeof node === 'object') {
		const obj = node as Record<string, unknown>;
		const t = obj['@type'];
		if (typeof t === 'string') out.types.add(t);
		else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && out.types.add(x));
		for (const k of Object.keys(obj)) out.keys.add(k);
		for (const v of Object.values(obj)) if (v && typeof v === 'object') collectJsonLd(v, out);
	}
}

function siteName(origin: string, title: string, ogSiteName: string): string {
	if (ogSiteName) return ogSiteName;
	const part = title.split(/\s[|\-–—·:]\s/)[0]?.trim();
	return part || new URL(origin).hostname.replace(/^www\./, '');
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Everything that can be read from the HTML alone (no network). */
export function evidenceFromHtml(
	html: string,
	urls: { requestedUrl: string; finalUrl: string },
): Omit<SiteEvidence, 'robots' | 'sitemap' | 'llmsTxt'> {
	const final = new URL(urls.finalUrl);
	const origin = final.origin;
	const $ = cheerio.load(html);

	const title = clean($('title').first().text());
	const metaDescription = clean($('meta[name="description"]').attr('content') ?? '');
	const ogSite = clean($('meta[property="og:site_name"]').attr('content') ?? '');
	const metaRobots = $('meta[name="robots"]').attr('content')?.trim() || null;

	// JSON-LD before scripts are removed for text counting.
	const ld = { types: new Set<string>(), keys: new Set<string>() };
	let blocks = 0;
	let parseErrors = 0;
	$('script[type="application/ld+json"]').each((_, el) => {
		blocks++;
		try {
			collectJsonLd(JSON.parse($(el).contents().text()), ld);
		} catch {
			parseErrors++;
		}
	});
	const types = [...ld.types].slice(0, 30);

	const navLinks: { text: string; href: string }[] = [];
	const seen = new Set<string>();
	$('nav a[href], header a[href]').each((_, el) => {
		const text = clean($(el).text());
		const href = $(el).attr('href') ?? '';
		if (!text || text.length > 40 || /^(#|mailto:|tel:|javascript:)/i.test(href)) return;
		try {
			const abs = new URL(href, origin);
			if (abs.origin !== origin || seen.has(abs.pathname)) return;
			seen.add(abs.pathname);
			navLinks.push({ text, href: abs.toString() });
		} catch {
			/* ignore malformed links */
		}
	});

	const images = $('img').toArray();
	const missingAlt = images.filter((el) => {
		const alt = $(el).attr('alt');
		// alt="" is valid for decorative images; only a missing attribute counts.
		return alt === undefined && $(el).attr('role') !== 'presentation' && $(el).attr('aria-hidden') !== 'true';
	}).length;

	const tel = $('a[href^="tel:"]').length > 0;
	const mailto = $('a[href^="mailto:"]').length > 0;

	const $b = cheerio.load(html);
	$b('script, style, noscript, svg, template').remove();
	const rawTextChars = clean($b('body').text()).length;

	return {
		requestedUrl: urls.requestedUrl,
		finalUrl: urls.finalUrl,
		origin,
		https: final.protocol === 'https:',
		name: siteName(origin, title, ogSite),
		title,
		metaDescription,
		metaRobots,
		noindex: !!metaRobots && /\bnoindex\b|\bnone\b/i.test(metaRobots),
		canonical: $('link[rel="canonical"]').attr('href')?.trim() || null,
		lang: $('html').attr('lang')?.trim() || null,
		viewport: $('meta[name="viewport"]').length > 0,
		h1s: $('h1')
			.toArray()
			.map((el) => clean($(el).text()).slice(0, 200))
			.filter(Boolean),
		h2s: $('h2')
			.toArray()
			.map((el) => clean($(el).text()).slice(0, 200))
			.filter(Boolean),
		og: {
			title: $('meta[property="og:title"]').attr('content')?.trim() || null,
			description: $('meta[property="og:description"]').attr('content')?.trim() || null,
			image: $('meta[property="og:image"]').attr('content')?.trim() || null,
		},
		jsonLd: {
			blocks,
			parseErrors,
			types,
			businessType: types.some((t) => BUSINESS_TYPES.has(t)),
			hasAddress: ld.keys.has('address'),
			hasPhone: ld.keys.has('telephone'),
			hasOpeningHours: ld.keys.has('openingHours') || ld.keys.has('openingHoursSpecification'),
		},
		rawTextChars,
		images: { total: images.length, missingAlt },
		links: { tel, mailto },
		navLinks: navLinks.slice(0, 20),
	};
}

// ─── Side resources ─────────────────────────────────────────────────────────

type SideResult = { status: 'ok'; ok: boolean; body: string } | { status: 'error' };

async function sideFetch(url: string, readBody: boolean): Promise<SideResult> {
	try {
		const r = await safeFetch(url, {
			timeoutMs: 6_000,
			maxBytes: 300_000,
			readBody,
			headers: { 'User-Agent': SCAN_USER_AGENT },
		});
		return { status: 'ok', ok: r.ok, body: r.body };
	} catch {
		return { status: 'error' };
	}
}

const looksLikeHtml = (body: string) => /<html[\s>]/i.test(body.slice(0, 500));

/**
 * Full evidence for a page whose HTML was already fetched (the scan's single
 * page fetch). Fetches robots.txt and llms.txt in parallel, and sitemap.xml
 * only when robots.txt lists no sitemap.
 */
export async function gatherSiteEvidence(
	html: string,
	urls: { requestedUrl: string; finalUrl: string },
): Promise<SiteEvidence> {
	const base = evidenceFromHtml(html, urls);
	const [robotsRes, llmsRes] = await Promise.all([
		sideFetch(`${base.origin}/robots.txt`, true),
		sideFetch(`${base.origin}/llms.txt`, true),
	]);

	let robots: SiteEvidence['robots'] = {
		status: 'unknown',
		blockedAnswerBots: [],
		blockedTrainingBots: [],
		allBlocked: false,
		sitemaps: [],
	};
	if (robotsRes.status === 'ok') {
		const found = robotsRes.ok && !looksLikeHtml(robotsRes.body);
		if (!found) {
			robots = { ...robots, status: 'no' };
		} else {
			const parsed = parseRobots(robotsRes.body);
			robots = {
				status: 'yes',
				blockedAnswerBots: ANSWER_BOTS.filter((b) => blocksWholeSite(parsed.groups, b)),
				blockedTrainingBots: TRAINING_BOTS.filter((b) => blocksWholeSite(parsed.groups, b)),
				allBlocked: parsed.groups.some((g) => g.agents.includes('*') && g.disallow.includes('/')),
				sitemaps: parsed.sitemaps.slice(0, 10),
			};
		}
	}

	let sitemap: SiteEvidence['sitemap'] = { status: 'unknown', source: null };
	if (robots.sitemaps.length > 0) {
		sitemap = { status: 'yes', source: 'robots' };
	} else {
		const sm = await sideFetch(`${base.origin}/sitemap.xml`, false);
		if (sm.status === 'ok') sitemap = sm.ok ? { status: 'yes', source: 'sitemap.xml' } : { status: 'no', source: null };
	}

	const llmsTxt: SiteEvidence['llmsTxt'] = {
		status:
			llmsRes.status === 'error'
				? 'unknown'
				: llmsRes.ok && !looksLikeHtml(llmsRes.body)
					? 'yes'
					: 'no',
	};

	return { ...base, robots, sitemap, llmsTxt };
}

/**
 * The verified facts block given to the model with the page text. Short,
 * factual, no instructions. Page-derived strings are truncated; the whole
 * block goes inside fence() with the page.
 */
export function verifiedFacts(e: SiteEvidence): string {
	const yn = (t: Tri, yes: string, no: string) => (t === 'yes' ? yes : t === 'no' ? no : 'could not be checked');
	const lines = [
		`Final URL: ${e.finalUrl}`,
		`HTTPS: ${e.https ? 'yes' : 'no'}`,
		`Title tag: ${e.title ? `"${e.title.slice(0, 120)}"` : 'none'}`,
		`Meta description: ${e.metaDescription ? `present (${e.metaDescription.length} characters)` : 'none'}`,
		`H1 headings: ${e.h1s.length}${e.h1s[0] ? ` (first: "${e.h1s[0].slice(0, 120)}")` : ''}`,
		`H2 headings: ${e.h2s.length}`,
		`Structured data (JSON-LD): ${
			e.jsonLd.blocks === 0
				? 'none found'
				: `${e.jsonLd.blocks} block(s); types: ${e.jsonLd.types.join(', ') || 'none readable'}${
						e.jsonLd.parseErrors ? `; ${e.jsonLd.parseErrors} invalid block(s)` : ''
					}; business address ${e.jsonLd.hasAddress ? 'present' : 'absent'}, telephone ${e.jsonLd.hasPhone ? 'present' : 'absent'}, opening hours ${e.jsonLd.hasOpeningHours ? 'present' : 'absent'} in JSON-LD`
		}`,
		`Canonical link: ${e.canonical ? 'present' : 'none'}`,
		`Meta robots: ${e.metaRobots ?? 'none'}${e.noindex ? ' (NOINDEX)' : ''}`,
		`Page language attribute: ${e.lang ?? 'none'}`,
		`Open Graph: title ${e.og.title ? 'yes' : 'no'}, description ${e.og.description ? 'yes' : 'no'}, image ${e.og.image ? 'yes' : 'no'}`,
		`robots.txt: ${yn(e.robots.status, 'found', 'not found')}${
			e.robots.status === 'yes'
				? e.robots.blockedAnswerBots.length
					? `; blocks AI answer bots: ${e.robots.blockedAnswerBots.join(', ')}`
					: '; AI answer bots allowed'
				: ''
		}`,
		`Sitemap: ${yn(e.sitemap.status, 'found', 'not found')}`,
		`llms.txt: ${yn(e.llmsTxt.status, 'found', 'not found')}`,
		`Text readable without JavaScript: ${e.rawTextChars} characters`,
		`Phone link on page: ${e.links.tel ? 'yes' : 'no'}; email link on page: ${e.links.mailto ? 'yes' : 'no'}`,
		`Images: ${e.images.total}, without alt attribute: ${e.images.missingAlt}`,
	];
	return lines.join('\n');
}
