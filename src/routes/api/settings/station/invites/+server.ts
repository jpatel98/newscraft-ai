import type { RequestHandler } from './$types';
import { createInvite } from '$lib/server/db/stations';
import { checkRateLimit } from '$lib/server/rate-limit';
import { readJson, requireUser, stationResponse } from '$lib/server/station-http';
import { json } from '@sveltejs/kit';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const user = requireUser(locals);
	const body = await readJson(request);
	const rate = await checkRateLimit(`station-invite:${user.id}`, { limit: 30, windowMs: 60 * 60 * 1000 });
	if (!rate.allowed) return json({ error: 'Too many invite links. Try again later.', code: 'rate_limited' }, { status: 429 });
	return stationResponse(async () => {
		const { invite, token } = await createInvite(user.id, { role: body.role, label: body.label });
		// The link is shown once. Only a hash of the token is stored.
		return { invite, url: `${url.origin}/join/${token}` };
	}, 201);
};
