/**
 * Stations: several people sharing one workspace.
 *
 * A station is a row in `organizations`. Every account owns a personal
 * organization (`org_<account id>`), which is its station until it joins
 * someone else's with an invite link. An account is in at most one shared
 * station at a time, so "my station" never needs a switcher.
 *
 * What a station shares: its name, its member list and its newsroom profile.
 * Chats, ledgers, transcripts and folders stay owned by one account and are
 * read by account id everywhere, so joining a station never exposes them.
 */
import { createHash, randomBytes } from 'node:crypto';
import { newId } from '$lib/utils/id';
import { sql, ensureDefaultOrganizationForAccount } from './index';

export type StationRole = 'owner' | 'admin' | 'member';

export interface Station {
	id: string;
	name: string;
	role: StationRole;
	/** True while the account is in its own organization. */
	isPersonal: boolean;
	memberCount: number;
}

export interface StationMember {
	accountId: string;
	name: string;
	email: string;
	role: StationRole;
	joinedAt: number;
}

export interface StationInvite {
	id: string;
	role: 'admin' | 'member';
	label: string;
	createdAt: number;
	expiresAt: number;
	createdByName: string;
}

export interface InvitePreview {
	stationName: string;
	invitedBy: string;
	role: 'admin' | 'member';
	status: 'valid' | 'expired' | 'used' | 'revoked';
}

export class StationError extends Error {
	constructor(public status: number, message: string, public code = 'station_error') {
		super(message);
		this.name = 'StationError';
	}
}

export const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const MAX_PENDING_INVITES = 50;
const MAX_STATION_NAME = 80;
const MAX_INVITE_LABEL = 80;

export function personalOrgId(accountId: string): string {
	return `org_${accountId}`;
}

export function hashInviteToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

function canManage(role: StationRole): boolean {
	return role === 'owner' || role === 'admin';
}

type Queryable = typeof sql;

async function currentStation(accountId: string, q: Queryable = sql): Promise<Station | null> {
	const personal = personalOrgId(accountId);
	const rows = await q<Array<{ id: string; name: string; role: StationRole; member_count: number }>>`
		SELECT m.org_id AS id, o.name, m.role,
			(SELECT count(*)::int FROM organization_members x WHERE x.org_id = m.org_id) AS member_count
		FROM organization_members m
		JOIN organizations o ON o.id = m.org_id
		WHERE m.account_id = ${accountId}
			AND (m.org_id = ${personal} OR m.org_id <> 'org_default')
		ORDER BY (m.org_id = ${personal}) ASC, m.created_at DESC
		LIMIT 1
	`;
	const row = rows[0];
	if (!row) return null;
	const isPersonal = row.id === personal;
	return {
		id: row.id,
		name: row.name,
		// Everyone owns their personal organization, whatever an old row says.
		role: isPersonal ? 'owner' : row.role,
		isPersonal,
		memberCount: Number(row.member_count)
	};
}

/** The station this account works in now. Creates the personal one if missing. */
export async function getStation(accountId: string): Promise<Station> {
	const found = await currentStation(accountId);
	if (found) return found;
	await ensureDefaultOrganizationForAccount(accountId, 'owner');
	const created = await currentStation(accountId);
	if (!created) throw new Error('Station could not be loaded');
	return created;
}

export async function stationIdForAccount(accountId: string): Promise<string> {
	return (await getStation(accountId)).id;
}

async function requireManager(accountId: string): Promise<Station> {
	const station = await getStation(accountId);
	if (!canManage(station.role)) throw new StationError(403, 'Only the station owner or an admin can do that.', 'forbidden');
	return station;
}

export async function listStationMembers(orgId: string): Promise<StationMember[]> {
	const rows = await sql<Array<{ account_id: string; name: string; email: string; role: StationRole; created_at: string | number }>>`
		SELECT m.account_id, a.name, a.email, m.role, m.created_at
		FROM organization_members m
		JOIN accounts a ON a.id = m.account_id
		WHERE m.org_id = ${orgId}
		ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.created_at ASC
	`;
	return rows.map((row) => ({
		accountId: row.account_id,
		name: row.name,
		email: row.email,
		role: row.account_id && orgId === personalOrgId(row.account_id) ? 'owner' : row.role,
		joinedAt: Number(row.created_at)
	}));
}

export async function listPendingInvites(orgId: string, now = Date.now()): Promise<StationInvite[]> {
	const rows = await sql<Array<{ id: string; role: 'admin' | 'member'; label: string; created_at: string | number; expires_at: string | number; created_by_name: string | null }>>`
		SELECT i.id, i.role, i.label, i.created_at, i.expires_at, a.name AS created_by_name
		FROM organization_invites i
		LEFT JOIN accounts a ON a.id = i.created_by
		WHERE i.org_id = ${orgId} AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ${now}
		ORDER BY i.created_at DESC
	`;
	return rows.map((row) => ({
		id: row.id,
		role: row.role,
		label: row.label,
		createdAt: Number(row.created_at),
		expiresAt: Number(row.expires_at),
		createdByName: row.created_by_name ?? ''
	}));
}

export async function renameStation(accountId: string, rawName: unknown): Promise<Station> {
	const name = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ') : '';
	if (name.length < 1 || name.length > MAX_STATION_NAME) {
		throw new StationError(400, `Enter a station name between 1 and ${MAX_STATION_NAME} characters.`, 'invalid_name');
	}
	const station = await requireManager(accountId);
	await sql`UPDATE organizations SET name = ${name}, updated_at = ${Date.now()} WHERE id = ${station.id}`;
	return { ...station, name };
}

export async function createInvite(
	accountId: string,
	input: { role?: unknown; label?: unknown }
): Promise<{ invite: StationInvite; token: string }> {
	const station = await requireManager(accountId);
	const role = input.role === 'admin' ? 'admin' : 'member';
	if (role === 'admin' && station.role !== 'owner') {
		throw new StationError(403, 'Only the station owner can invite admins.', 'forbidden');
	}
	const label = typeof input.label === 'string' ? input.label.trim().replace(/\s+/g, ' ') : '';
	if (label.length > MAX_INVITE_LABEL) throw new StationError(400, `Keep the note under ${MAX_INVITE_LABEL} characters.`, 'invalid_label');
	const now = Date.now();
	const [{ pending }] = await sql<Array<{ pending: number }>>`
		SELECT count(*)::int AS pending FROM organization_invites
		WHERE org_id = ${station.id} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
	`;
	if (Number(pending) >= MAX_PENDING_INVITES) {
		throw new StationError(429, 'This station has too many open invite links. Cancel some first.', 'too_many_invites');
	}
	const token = randomBytes(32).toString('base64url');
	const id = newId();
	const expiresAt = now + INVITE_TTL_MS;
	await sql`
		INSERT INTO organization_invites (id, org_id, token_hash, role, label, created_by, created_at, expires_at)
		VALUES (${id}, ${station.id}, ${hashInviteToken(token)}, ${role}, ${label}, ${accountId}, ${now}, ${expiresAt})
	`;
	const [creator] = await sql<Array<{ name: string }>>`SELECT name FROM accounts WHERE id = ${accountId}`;
	return {
		token,
		invite: { id, role, label, createdAt: now, expiresAt, createdByName: creator?.name ?? '' }
	};
}

/** Cancels an open invite of the caller's station. Another station's id is a 404. */
export async function revokeInvite(accountId: string, inviteId: string): Promise<void> {
	const station = await getStation(accountId);
	const found = await sql`
		SELECT id FROM organization_invites
		WHERE id = ${inviteId} AND org_id = ${station.id} AND accepted_at IS NULL AND revoked_at IS NULL
	`;
	if (!found.length) throw new StationError(404, 'Invite not found.', 'not_found');
	if (!canManage(station.role)) throw new StationError(403, 'Only the station owner or an admin can do that.', 'forbidden');
	await sql`UPDATE organization_invites SET revoked_at = ${Date.now()} WHERE id = ${inviteId} AND org_id = ${station.id}`;
}

export async function previewInvite(token: string, now = Date.now()): Promise<InvitePreview | null> {
	if (!token || token.length > 200) return null;
	const rows = await sql<Array<{ name: string; role: 'admin' | 'member'; expires_at: string | number; accepted_at: unknown; revoked_at: unknown; invited_by: string | null }>>`
		SELECT o.name, i.role, i.expires_at, i.accepted_at, i.revoked_at, a.name AS invited_by
		FROM organization_invites i
		JOIN organizations o ON o.id = i.org_id
		LEFT JOIN accounts a ON a.id = i.created_by
		WHERE i.token_hash = ${hashInviteToken(token)}
	`;
	const row = rows[0];
	if (!row) return null;
	const status: InvitePreview['status'] = row.revoked_at != null
		? 'revoked'
		: row.accepted_at != null
			? 'used'
			: Number(row.expires_at) <= now
				? 'expired'
				: 'valid';
	return { stationName: row.name, invitedBy: row.invited_by ?? '', role: row.role, status };
}

/**
 * Joins the station behind a single-use invite link. Refuses while the account
 * is in another shared station, or while other people are in its own station,
 * so nobody is left in a station without its owner by accident.
 */
export async function acceptInvite(accountId: string, token: string): Promise<Station> {
	if (!token || token.length > 200) throw new StationError(404, 'This invite link is not valid.', 'not_found');
	await ensureDefaultOrganizationForAccount(accountId, 'owner');
	const personal = personalOrgId(accountId);
	await sql.begin(async (tx) => {
		const q = tx as unknown as Queryable;
		const [invite] = await q<Array<{ id: string; org_id: string; role: 'admin' | 'member'; expires_at: string | number; accepted_at: unknown; revoked_at: unknown }>>`
			SELECT id, org_id, role, expires_at, accepted_at, revoked_at FROM organization_invites
			WHERE token_hash = ${hashInviteToken(token)}
			FOR UPDATE
		`;
		if (!invite) throw new StationError(404, 'This invite link is not valid.', 'not_found');
		if (invite.revoked_at != null) throw new StationError(410, 'This invite link was cancelled. Ask for a new one.', 'revoked');
		if (invite.accepted_at != null) throw new StationError(410, 'This invite link has already been used. Ask for a new one.', 'used');
		if (Number(invite.expires_at) <= Date.now()) throw new StationError(410, 'This invite link has expired. Ask for a new one.', 'expired');
		if (invite.org_id === personal) throw new StationError(409, 'This is your own station.', 'own_station');

		// Serialize joins and leaves for this account.
		await q`SELECT pg_advisory_xact_lock(hashtext(${`station-membership:${accountId}`}))`;
		const memberships = await q<Array<{ org_id: string }>>`
			SELECT org_id FROM organization_members WHERE account_id = ${accountId}
		`;
		if (memberships.some((m) => m.org_id === invite.org_id)) {
			throw new StationError(409, 'You are already in this station.', 'already_member');
		}
		if (memberships.some((m) => m.org_id !== personal && m.org_id !== 'org_default')) {
			throw new StationError(409, 'You are already in another station. Leave it in Settings first.', 'in_other_station');
		}
		const [{ others }] = await q<Array<{ others: number }>>`
			SELECT count(*)::int AS others FROM organization_members
			WHERE org_id = ${personal} AND account_id <> ${accountId}
		`;
		if (Number(others) > 0) {
			throw new StationError(409, 'Other people are in your station. Remove them before joining another one.', 'has_members');
		}
		const now = Date.now();
		await q`
			INSERT INTO organization_members (id, org_id, account_id, role, created_at, updated_at)
			VALUES (${`${invite.org_id}:${accountId}`}, ${invite.org_id}, ${accountId}, ${invite.role}, ${now}, ${now})
		`;
		await q`UPDATE organization_invites SET accepted_at = ${now}, accepted_by = ${accountId} WHERE id = ${invite.id}`;
		// Nobody can be invited into an account's personal station while it is
		// away, so its open links stop working.
		await q`UPDATE organization_invites SET revoked_at = ${now} WHERE org_id = ${personal} AND accepted_at IS NULL AND revoked_at IS NULL`;
	});
	return getStation(accountId);
}

/** Leaves the shared station and goes back to the account's own one. */
export async function leaveStation(accountId: string): Promise<Station> {
	const station = await getStation(accountId);
	if (station.isPersonal) throw new StationError(409, 'This is your own station, so there is nothing to leave.', 'own_station');
	await sql`DELETE FROM organization_members WHERE org_id = ${station.id} AND account_id = ${accountId}`;
	return getStation(accountId);
}

async function requireMemberOf(station: Station, memberAccountId: string): Promise<StationMember> {
	const member = (await listStationMembers(station.id)).find((m) => m.accountId === memberAccountId);
	if (!member) throw new StationError(404, 'Member not found.', 'not_found');
	return member;
}

export async function removeMember(accountId: string, memberAccountId: string): Promise<void> {
	const station = await getStation(accountId);
	const member = await requireMemberOf(station, memberAccountId);
	if (!canManage(station.role)) throw new StationError(403, 'Only the station owner or an admin can remove people.', 'forbidden');
	if (member.accountId === accountId) throw new StationError(409, 'Use Leave station to leave.', 'self');
	if (member.role === 'owner') throw new StationError(403, 'The station owner cannot be removed.', 'forbidden');
	if (member.role === 'admin' && station.role !== 'owner') throw new StationError(403, 'Only the station owner can remove an admin.', 'forbidden');
	await sql`DELETE FROM organization_members WHERE org_id = ${station.id} AND account_id = ${memberAccountId}`;
}

export async function setMemberRole(accountId: string, memberAccountId: string, rawRole: unknown): Promise<StationMember> {
	const station = await getStation(accountId);
	const member = await requireMemberOf(station, memberAccountId);
	if (station.role !== 'owner') throw new StationError(403, 'Only the station owner can change roles.', 'forbidden');
	if (rawRole !== 'admin' && rawRole !== 'member') throw new StationError(400, 'Role must be admin or member.', 'invalid_role');
	if (member.role === 'owner') throw new StationError(409, 'The owner stays the owner.', 'forbidden');
	await sql`
		UPDATE organization_members SET role = ${rawRole}, updated_at = ${Date.now()}
		WHERE org_id = ${station.id} AND account_id = ${memberAccountId}
	`;
	return { ...member, role: rawRole };
}

/** Editing the shared newsroom profile is for the owner and admins. */
export async function requireProfileEditor(accountId: string): Promise<Station> {
	const station = await getStation(accountId);
	if (!canManage(station.role)) {
		throw new StationError(403, 'Only the station owner or an admin can change the newsroom profile.', 'forbidden');
	}
	return station;
}
