import { error, json } from '@sveltejs/kit';
import { StationError } from '$lib/server/db/stations';

export const NO_STORE = { 'Cache-Control': 'no-store' };

export function requireUser(locals: App.Locals): NonNullable<App.Locals['user']> {
	if (!locals.user) throw error(401, 'unauthorized');
	return locals.user;
}

/** Station refusals become their own status; anything else is a 503. */
export async function stationResponse<T>(work: () => Promise<T>, status = 200): Promise<Response> {
	try {
		return json(await work(), { status, headers: NO_STORE });
	} catch (cause) {
		if (cause instanceof StationError) return json({ error: cause.message, code: cause.code }, { status: cause.status, headers: NO_STORE });
		throw error(503, 'Station settings are unavailable right now.');
	}
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
	try {
		const body = await request.json();
		return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}
