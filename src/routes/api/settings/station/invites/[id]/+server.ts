import type { RequestHandler } from './$types';
import { revokeInvite } from '$lib/server/db/stations';
import { requireUser, stationResponse } from '$lib/server/station-http';

export const DELETE: RequestHandler = async ({ locals, params }) => {
	const user = requireUser(locals);
	return stationResponse(async () => {
		await revokeInvite(user.id, params.id);
		return { ok: true };
	});
};
