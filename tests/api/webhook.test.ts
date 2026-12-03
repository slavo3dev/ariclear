// POST /api/billing/webhook: signature check, idempotent grant, retries.
// Idempotency itself lives in SQL (apply_purchase records the event id and
// the session id); here we check the route hands both to it and maps its
// answers to the right HTTP status for Stripe's retry logic.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { NextRequest } from 'next/server';

const rpc = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ supabaseAriClearAdmin: () => ({ rpc }) }));

const SECRET = 'whsec_test_secret';
let POST: (req: NextRequest) => Promise<Response>;

beforeAll(async () => {
	process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
	process.env.STRIPE_WEBHOOK_SECRET = SECRET;
	POST = (await import('@/app/api/billing/webhook/route')).POST;
});

beforeEach(() => {
	rpc.mockReset();
	rpc.mockResolvedValue({ data: 'applied', error: null });
});

const USER = '11111111-2222-4333-8444-555555555555';
const stripe = new Stripe('sk_test_dummy');

function signed(event: object, secret = SECRET) {
	const payload = JSON.stringify(event);
	const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
	return new NextRequest('http://localhost/api/billing/webhook', {
		method: 'POST',
		body: payload,
		headers: { 'stripe-signature': header },
	});
}

const checkout = (id: string, over: Record<string, unknown> = {}) => ({
	id,
	type: 'checkout.session.completed',
	data: {
		object: {
			id: 'cs_test_1',
			mode: 'payment',
			payment_status: 'paid',
			metadata: { user_id: USER, tier: 'starter' },
			payment_intent: 'pi_1',
			customer: 'cus_1',
			amount_total: 3900,
			currency: 'usd',
			...over,
		},
	},
});

describe('POST /api/billing/webhook', () => {
	it('400 on a missing or wrong signature, without touching the DB', async () => {
		expect((await POST(signed(checkout('evt_1'), 'whsec_wrong'))).status).toBe(400);
		const unsigned = new NextRequest('http://localhost/api/billing/webhook', { method: 'POST', body: '{}' });
		expect((await POST(unsigned)).status).toBe(400);
		expect(rpc).not.toHaveBeenCalled();
	});

	it('grants the plan once per event: passes event id and session id to apply_purchase', async () => {
		const res = await POST(signed(checkout('evt_2')));
		expect(res.status).toBe(200);
		expect(rpc).toHaveBeenCalledWith(
			'apply_purchase',
			expect.objectContaining({ p_event_id: 'evt_2', p_session_id: 'cs_test_1', p_user_id: USER, p_tier: 'starter' }),
		);
	});

	it('a replayed event is acknowledged with 200 so Stripe stops retrying', async () => {
		rpc.mockResolvedValue({ data: 'duplicate', error: null });
		const res = await POST(signed(checkout('evt_2')));
		expect(res.status).toBe(200);
		expect((await res.json()).result).toBe('duplicate');
	});

	it('does nothing until an async payment is actually paid', async () => {
		const res = await POST(signed(checkout('evt_3', { payment_status: 'unpaid' })));
		expect(res.status).toBe(200);
		expect(rpc).not.toHaveBeenCalled();
	});

	it('ignores sessions without valid metadata (no retry)', async () => {
		const res = await POST(signed(checkout('evt_4', { metadata: { user_id: 'not-a-uuid', tier: 'gold' } })));
		expect(res.status).toBe(200);
		expect(rpc).not.toHaveBeenCalled();
	});

	it('500 on a database error so Stripe retries, without leaking the error', async () => {
		rpc.mockResolvedValue({ data: null, error: { code: '57P01', message: 'terminating connection' } });
		const res = await POST(signed(checkout('evt_5')));
		expect(res.status).toBe(500);
		expect(JSON.stringify(await res.json())).not.toContain('terminating');
	});

	it('a full refund revokes; a partial refund does not', async () => {
		const refund = (refunded: boolean) => ({
			id: `evt_r_${refunded}`,
			type: 'charge.refunded',
			data: { object: { id: 'ch_1', payment_intent: 'pi_1', refunded } },
		});
		await POST(signed(refund(false)));
		expect(rpc).not.toHaveBeenCalled();
		await POST(signed(refund(true)));
		expect(rpc).toHaveBeenCalledWith('revoke_purchase', expect.objectContaining({ p_payment_intent_id: 'pi_1' }));
	});
});
