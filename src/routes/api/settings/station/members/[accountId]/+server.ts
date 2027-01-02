import type { RequestHandler } from './$types';
import { removeMember, setMemberRole } from '$lib/server/db/stations';
import { readJson, requireUser, stationResponse } from '$lib/server/station-http';

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const user = requireUser(locals);
	const body = await readJson(request);
	return stationResponse(async () => ({ member: await setMemberRole(user.id, params.accountId, body.role) }));
};

export const DELETE: RequestHandler = async ({ locals, params }) => {
	const user = requireUser(locals);
	return stationResponse(async () => {
		await removeMember(user.id, params.accountId);
		return { ok: true };
	});
};
