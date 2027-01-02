import type { RequestHandler } from './$types';
import { leaveStation } from '$lib/server/db/stations';
import { requireUser, stationResponse } from '$lib/server/station-http';

export const POST: RequestHandler = async ({ locals }) => {
	const user = requireUser(locals);
	return stationResponse(async () => ({ station: await leaveStation(user.id) }));
};
