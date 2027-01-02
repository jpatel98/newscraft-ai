import type { RequestHandler } from './$types';
import { renameStation } from '$lib/server/db/stations';
import { loadStationView } from '$lib/server/station-view';
import { readJson, requireUser, stationResponse } from '$lib/server/station-http';

export const GET: RequestHandler = async ({ locals }) => {
	const user = requireUser(locals);
	return stationResponse(() => loadStationView(user.id));
};

export const PATCH: RequestHandler = async ({ locals, request }) => {
	const user = requireUser(locals);
	const body = await readJson(request);
	return stationResponse(async () => {
		await renameStation(user.id, body.name);
		return loadStationView(user.id);
	});
};
