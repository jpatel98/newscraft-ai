import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureMigrated, ensureDefaultOrganizationForAccount, sql } from './index';
import { createLocalAccount } from './accounts';
import { createConversation, listConversations } from './conversations';
import {
	acceptInvite,
	createInvite,
	getStation,
	INVITE_TTL_MS,
	leaveStation,
	listPendingInvites,
	listStationMembers,
	previewInvite,
	removeMember,
	renameStation,
	requireProfileEditor,
	revokeInvite,
	setMemberRole,
	StationError
} from './stations';

async function refusal(work: Promise<unknown>): Promise<{ status: number; code: string }> {
	try {
		await work;
	} catch (cause) {
		if (cause instanceof StationError) return { status: cause.status, code: cause.code };
		throw cause;
	}
	throw new Error('expected a refusal');
}

describe.skipIf(!process.env.NEWSCRAFT_TEST_DATABASE_URL)('stations against isolated Postgres', () => {
	const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	const ids: string[] = [];
	let owner: string;
	let teammate: string;
	let second: string;
	let outsider: string;

	async function account(name: string): Promise<string> {
		const row = await createLocalAccount({ email: `${name}-${suffix}@example.test`, name, password: 'synthetic-password-123' });
		ids.push(row.id);
		return row.id;
	}

	beforeAll(async () => {
		await ensureMigrated();
		owner = await account('Owner');
		teammate = await account('Teammate');
		second = await account('Second');
		outsider = await account('Outsider');
	});

	afterAll(async () => {
		if (ids.length) {
			await sql`DELETE FROM organizations WHERE id IN ${sql(ids.map((id) => `org_${id}`))}`;
			await sql`DELETE FROM accounts WHERE id IN ${sql(ids)}`;
		}
		await sql.end({ timeout: 1 });
	});

	it('starts every account as the owner of its own station', async () => {
		const station = await getStation(teammate);
		expect(station).toMatchObject({ id: `org_${teammate}`, role: 'owner', isPersonal: true, memberCount: 1 });
		expect(await ensureDefaultOrganizationForAccount(teammate)).toBe(`org_${teammate}`);
	});

	it('joins the station behind a single-use link and tags new chats with it', async () => {
		await renameStation(owner, '  CityNews   Toronto ');
		const { token, invite } = await createInvite(owner, { label: 'Night desk' });
		expect(await previewInvite(token)).toMatchObject({ stationName: 'CityNews Toronto', invitedBy: 'Owner', status: 'valid', role: 'member' });
		expect((await listPendingInvites(`org_${owner}`)).map((i) => i.id)).toContain(invite.id);

		const joined = await acceptInvite(teammate, token);
		expect(joined).toMatchObject({ id: `org_${owner}`, name: 'CityNews Toronto', role: 'member', isPersonal: false, memberCount: 2 });
		expect(await ensureDefaultOrganizationForAccount(teammate)).toBe(`org_${owner}`);
		expect((await createConversation(teammate)).orgId).toBe(`org_${owner}`);

		expect(await previewInvite(token)).toMatchObject({ status: 'used' });
		expect(await refusal(acceptInvite(second, token))).toEqual({ status: 410, code: 'used' });
		expect(await listPendingInvites(`org_${owner}`)).toHaveLength(0);
		const members = await listStationMembers(`org_${owner}`);
		expect(members.map((m) => [m.accountId, m.role])).toEqual([[owner, 'owner'], [teammate, 'member']]);
	});

	it('keeps chats private between people in the same station', async () => {
		const mine = await createConversation(owner);
		expect((await listConversations(teammate)).map((c: { id: string }) => c.id)).not.toContain(mine.id);
		expect((await listConversations(outsider)).map((c: { id: string }) => c.id)).not.toContain(mine.id);
	});

	it('lets only the owner and admins manage the station', async () => {
		expect(await refusal(createInvite(teammate, {}))).toMatchObject({ status: 403 });
		expect(await refusal(renameStation(teammate, 'Taken'))).toMatchObject({ status: 403 });
		expect(await refusal(requireProfileEditor(teammate))).toMatchObject({ status: 403 });
		expect(await refusal(removeMember(teammate, owner))).toMatchObject({ status: 403 });
		expect(await refusal(setMemberRole(teammate, teammate, 'admin'))).toMatchObject({ status: 403 });

		await setMemberRole(owner, teammate, 'admin');
		expect((await getStation(teammate)).role).toBe('admin');
		// Admins invite members but not admins.
		expect(await refusal(createInvite(teammate, { role: 'admin' }))).toMatchObject({ status: 403 });
		const { invite } = await createInvite(teammate, {});
		await revokeInvite(teammate, invite.id);
		expect(await refusal(removeMember(teammate, owner))).toMatchObject({ status: 403 });
		await setMemberRole(owner, teammate, 'member');
	});

	it('treats another station\'s invites and people as not found', async () => {
		const { invite } = await createInvite(owner, {});
		expect(await refusal(revokeInvite(outsider, invite.id))).toEqual({ status: 404, code: 'not_found' });
		expect(await refusal(removeMember(outsider, teammate))).toEqual({ status: 404, code: 'not_found' });
		expect(await refusal(setMemberRole(outsider, teammate, 'admin'))).toEqual({ status: 404, code: 'not_found' });
		expect(await listStationMembers(`org_${outsider}`)).toHaveLength(1);
		await revokeInvite(owner, invite.id);
	});

	it('refuses cancelled, expired and conflicting joins', async () => {
		const cancelled = await createInvite(owner, {});
		await revokeInvite(owner, cancelled.invite.id);
		expect(await refusal(acceptInvite(second, cancelled.token))).toEqual({ status: 410, code: 'revoked' });

		const expired = await createInvite(owner, {});
		await sql`UPDATE organization_invites SET expires_at = ${Date.now() - 1} WHERE id = ${expired.invite.id}`;
		expect(await refusal(acceptInvite(second, expired.token))).toEqual({ status: 410, code: 'expired' });
		expect(expired.invite.expiresAt - expired.invite.createdAt).toBe(INVITE_TTL_MS);

		expect(await refusal(acceptInvite(second, 'not-a-real-token'))).toEqual({ status: 404, code: 'not_found' });

		const own = await createInvite(owner, {});
		expect(await refusal(acceptInvite(owner, own.token))).toEqual({ status: 409, code: 'own_station' });
		expect(await refusal(acceptInvite(teammate, own.token))).toEqual({ status: 409, code: 'already_member' });

		// Teammate is in the owner's station, so cannot join outsider's.
		const other = await createInvite(outsider, {});
		expect(await refusal(acceptInvite(teammate, other.token))).toEqual({ status: 409, code: 'in_other_station' });
		// Owner has people in their station, so cannot leave it for another.
		expect(await refusal(acceptInvite(owner, other.token))).toEqual({ status: 409, code: 'has_members' });
		await revokeInvite(owner, own.invite.id);
		await revokeInvite(outsider, other.invite.id);
	});

	it('sends removed and departing people back to their own station', async () => {
		const { token } = await createInvite(owner, {});
		await acceptInvite(second, token);
		await removeMember(owner, second);
		expect(await getStation(second)).toMatchObject({ id: `org_${second}`, isPersonal: true });

		expect(await refusal(leaveStation(owner))).toMatchObject({ status: 409, code: 'own_station' });
		expect(await leaveStation(teammate)).toMatchObject({ id: `org_${teammate}`, isPersonal: true, role: 'owner' });
		expect(await getStation(owner)).toMatchObject({ memberCount: 1 });
	});
});
