import {
	getStation,
	listPendingInvites,
	listStationMembers,
	type Station,
	type StationInvite,
	type StationMember
} from '$lib/server/db/stations';

export interface StationView {
	station: Station;
	canManage: boolean;
	members: StationMember[];
	invites: StationInvite[];
}

/** What Settings shows about the caller's station. Invites only for managers. */
export async function loadStationView(accountId: string): Promise<StationView> {
	const station = await getStation(accountId);
	const canManage = station.role === 'owner' || station.role === 'admin';
	const [members, invites] = await Promise.all([
		listStationMembers(station.id),
		canManage ? listPendingInvites(station.id) : Promise.resolve([])
	]);
	return { station, canManage, members, invites };
}
