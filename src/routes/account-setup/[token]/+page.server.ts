import { fail, isHttpError, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { authBackend } from '$lib/server/auth/backend';
import { checkRateLimit } from '$lib/server/rate-limit';

const EXPIRED = 'This link has expired or was already used. Ask for a new one.';

// The link itself is the credential: keep it out of caches and Referer headers.
export const load: PageServerLoad = async ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	return {};
};

export const actions: Actions = {
	default: async ({ request, params, cookies, getClientAddress }) => {
		const data = await request.formData();
		const password = String(data.get('password') ?? '');
		if (password.length < 8) return fail(400, { error: 'Password must be at least 8 characters.' });
		if (password !== String(data.get('confirm') ?? '')) return fail(400, { error: 'Passwords do not match.' });
		const rate = await checkRateLimit(`reset-use:${getClientAddress()}`, { limit: 20, windowMs: 60 * 60 * 1000 });
		if (!rate.allowed) return fail(429, { error: 'Too many attempts. Try again later.' });
		let done = false;
		try {
			done = await (await authBackend()).finishPasswordReset(params.token, password, cookies);
		} catch (cause) {
			return fail(isHttpError(cause) ? cause.status : 503, { error: 'Your password could not be saved. Try again.' });
		}
		if (!done) return fail(410, { error: EXPIRED, expired: true });
		throw redirect(303, '/');
	}
};
