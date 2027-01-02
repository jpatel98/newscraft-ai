import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { listAccounts } from '$lib/server/db/accounts';
import { ensureDefaultOrganizationForAccount } from '$lib/server/db';
import { getNewsroomProfile } from '$lib/server/documents/profiles';
import { loadStationView } from '$lib/server/station-view';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) throw error(401, 'unauthorized');
	const canManageAccounts = locals.user.role === 'admin';
	const [accounts, newsroomProfile, station] = await Promise.all([
		canManageAccounts ? listAccounts() : Promise.resolve([]),
		// Returns the account's current station, whose profile everyone in it shares.
		ensureDefaultOrganizationForAccount(locals.user.id)
			.then((orgId) => getNewsroomProfile(orgId))
			.catch(() => undefined),
		loadStationView(locals.user.id).catch(() => null)
	]);
	return {
		canManageAccounts,
		station,
		accounts: accounts.map((account) => ({
			...account,
			isCurrent: account.id === locals.user?.id
		})),
		newsroomProfile: newsroomProfile ?? {
			timezone: 'America/Toronto',
			homeMarket: '',
			preferredDomains: [],
			showName: '',
			airTimeLocal: '',
			audience: '',
			beats: [] as string[],
			styleNotes: '',
			recentlyCovered: [] as Array<{ subject: string; coveredAt: number }>
		}
	};
};
