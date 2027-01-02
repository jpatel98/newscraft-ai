import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { acceptInvite, getStation, previewInvite, StationError } from '$lib/server/db/stations';
import { checkRateLimit } from '$lib/server/rate-limit';

export const load: PageServerLoad = async ({ locals, params }) => {
	// Signed-out visitors are sent to /login?next=/join/<token> by hooks.server.ts.
	if (!locals.user) throw redirect(303, `/login?next=${encodeURIComponent(`/join/${params.token}`)}`);
	const rate = await checkRateLimit(`station-join:${locals.user.id}`, { limit: 30, windowMs: 10 * 60 * 1000 });
	if (!rate.allowed) return { invite: null, current: null, limited: true };
	const [invite, current] = await Promise.all([previewInvite(params.token), getStation(locals.user.id)]);
	return {
		invite,
		current: { name: current.name, isPersonal: current.isPersonal, memberCount: current.memberCount },
		limited: false
	};
};

export const actions: Actions = {
	default: async ({ locals, params }) => {
		if (!locals.user) throw redirect(303, '/login');
		const rate = await checkRateLimit(`station-join:${locals.user.id}`, { limit: 30, windowMs: 10 * 60 * 1000 });
		if (!rate.allowed) return fail(429, { error: 'Too many tries. Wait a few minutes.' });
		try {
			await acceptInvite(locals.user.id, params.token);
		} catch (cause) {
			if (cause instanceof StationError) return fail(cause.status, { error: cause.message });
			return fail(503, { error: 'Could not join the station right now. Try again.' });
		}
		throw redirect(303, '/settings?joined=1#station');
	}
};
