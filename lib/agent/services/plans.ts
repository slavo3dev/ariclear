// lib/agent/services/plans.ts
// SERVER ONLY. Read-only plan information for Ari Agent ("Which plan
// supports the features I need?"). The plan catalogue comes from
// lib/entitlements (the single source of plan limits); the user's current
// plan is read on the server. Nothing here changes billing.

import {
	CUSTOM_PLAN,
	FEATURE_LABELS,
	FREE_LIMITS,
	PAID_PLANS,
	PLAN_TERM_MONTHS,
	type Feature,
} from '@/lib/entitlements';
import { getEntitlements } from '@/lib/entitlements.server';
import { getTierLabel } from '@/lib/plans';
import { aiLimits } from '@/lib/ai/limits';
import { ServiceError, type UserScope } from './scans';

const ALL_FEATURES = Object.keys(FEATURE_LABELS) as Feature[];

export async function getPlanOptions(scope: UserScope) {
	let current;
	try {
		const ent = await getEntitlements(scope.userId);
		current = {
			plan: ent.isExpired ? 'Free (paid plan ended)' : getTierLabel(ent.tier, ent.websitesLimit),
			isPaid: ent.isPaid,
			websitesLimit: ent.websitesLimit,
			websitesUsed: ent.websitesUsed,
			features: ALL_FEATURES.filter((f) => ent.features[f]).map((f) => FEATURE_LABELS[f]),
		};
	} catch {
		throw new ServiceError('unavailable', 'Could not load your plan right now.');
	}
	const limits = aiLimits();
	const paidFeatures = ALL_FEATURES.map((f) => FEATURE_LABELS[f]);
	return {
		current,
		pricingPage: '/pricing',
		payment: `One-time payment for ${PLAN_TERM_MONTHS} months. No subscription.`,
		plans: [
			{
				name: 'Free',
				priceUsd: 0,
				websites: FREE_LIMITS.websites,
				scans: `${FREE_LIMITS.lifetimeScans} full scan`,
				features: [],
				ariMessagesPerDay: limits.agentMessagesPerDayFree,
			},
			{
				name: PAID_PLANS.starter.label,
				priceUsd: PAID_PLANS.starter.priceUsd,
				websites: PAID_PLANS.starter.websites,
				scans: 'Scans and re-scans of your site',
				features: paidFeatures,
				ariMessagesPerDay: limits.agentMessagesPerDayPaid,
			},
			{
				name: PAID_PLANS.pro.label,
				priceUsd: PAID_PLANS.pro.priceUsd,
				websites: PAID_PLANS.pro.websites,
				scans: 'Scans and re-scans of your sites',
				features: paidFeatures,
				ariMessagesPerDay: limits.agentMessagesPerDayPaid,
			},
			{
				name: CUSTOM_PLAN.label,
				priceUsd: null,
				websites: `${CUSTOM_PLAN.minWebsites} or more`,
				scans: 'Scans and re-scans; two-model analysis (GPT and Claude)',
				features: paidFeatures,
				ariMessagesPerDay: limits.agentMessagesPerDayPaid,
				note: 'Price by request (contact form on the pricing page).',
			},
		],
		notOffered: ['AI visibility measurement', 'competitor comparison', 'monitoring alerts set up from chat'],
	};
}
