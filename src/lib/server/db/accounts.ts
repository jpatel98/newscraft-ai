import { createHash, randomBytes } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { hashPassword, verifyHash } from '$lib/server/auth/password';
import { newId } from '$lib/utils/id';
import { db, ensureDefaultOrganizationForAccount } from './index';
import { accounts, conversations, agentChannelConfigs, agentChannelPosts, missionReports, missions } from './schema';

const SETUP_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7;
let cachedAccountCount: number | null = null;

export type AccountRole = 'admin' | 'member';

export interface AccountRow {
	id: string;
	email: string;
	name: string;
	role: AccountRole;
	passwordHash: string | null;
	setupTokenHash: string | null;
	setupTokenExpiresAt: number | null;
	createdAt: number;
	updatedAt: number;
	lastLoginAt: number | null;
}

export interface AccountSummary {
	id: string;
	email: string;
	name: string;
	role: AccountRole;
	createdAt: number;
	updatedAt: number;
	lastLoginAt: number | null;
	status: 'active' | 'pending';
}

export async function accountCount(): Promise<number> {
	if (cachedAccountCount !== null) return cachedAccountCount;
	const [row] = await db.select({ value: count() }).from(accounts).limit(1);
	cachedAccountCount = Number(row?.value ?? 0);
	return cachedAccountCount;
}

export async function listAccounts(): Promise<AccountSummary[]> {
	return (await db
		.select()
		.from(accounts)
		.orderBy(desc(accounts.createdAt)))
		.map((row: AccountRow) => toSummary(row));
}

export async function getAccount(id: string): Promise<AccountRow | undefined> {
	const [row] = (await db.select().from(accounts).where(eq(accounts.id, id)).limit(1)) as AccountRow[];
	return row;
}

/** Only called with a user verified by Supabase Auth. No email-based linking,
 * first-user promotion, password hashes, or user-editable authorization claims. */
export async function ensureSupabaseAccount(user: { issuer: string; id: string; email: string; name: string }): Promise<AccountRow> {
	const now = Date.now();
	const accountId = await db.transaction(async (tx: any) => {
		await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(['supabase', user.issuer, user.id])}))`);
		const [identity] = await tx.execute(sql`SELECT account_id FROM auth_identities WHERE provider = 'supabase' AND issuer = ${user.issuer} AND subject = ${user.id}`);
		if (identity) return identity.account_id as string;
		const id = newId();
		// An existing email is a conflict, never authority to link identities.
		await tx.insert(accounts).values({ id, email: user.email, name: user.name, role: 'member', createdAt: now, updatedAt: now });
		await tx.execute(sql`INSERT INTO auth_identities (provider, issuer, subject, account_id) VALUES ('supabase', ${user.issuer}, ${user.id}, ${id})`);
		return id;
	});
	await ensureDefaultOrganizationForAccount(accountId);
	const account = await getAccount(accountId);
	if (!account) throw new Error('Verified account could not be loaded');
	return account;
}

export async function getAccountByEmail(email: string): Promise<AccountRow | undefined> {
	const [row] = (await db.select().from(accounts).where(eq(accounts.email, email)).limit(1)) as AccountRow[];
	return row;
}

export async function createAccount(input: {
	email: string;
	name: string;
	password: string;
}): Promise<AccountRow> {
	return insertAccount(input);
}

/** Local signup never promotes the first user or claims legacy orphan data. */
export async function createLocalAccount(input: { email: string; name: string; password: string }): Promise<AccountRow> {
	const now = Date.now();
	const row: AccountRow = { id: newId(), email: input.email, name: input.name, role: 'member',
		passwordHash: await hashPassword(input.password), setupTokenHash: null, setupTokenExpiresAt: null,
		createdAt: now, updatedAt: now, lastLoginAt: now };
	await db.insert(accounts).values(row);
	cachedAccountCount = null;
	await ensureDefaultOrganizationForAccount(row.id);
	return row;
}

async function insertAccount(
	input: { email: string; name: string; password: string },
	id = newId()
): Promise<AccountRow> {
	const firstAccount = (await accountCount()) === 0;
	const now = Date.now();
	const row: AccountRow = {
		id,
		email: input.email,
		name: input.name,
		role: firstAccount ? 'admin' : 'member',
		passwordHash: await hashPassword(input.password),
		setupTokenHash: null,
		setupTokenExpiresAt: null,
		createdAt: now,
		updatedAt: now,
		lastLoginAt: null
	};
	await db.insert(accounts).values(row);
	cachedAccountCount = cachedAccountCount === null ? null : cachedAccountCount + 1;
	await ensureDefaultOrganizationForAccount(row.id, firstAccount ? 'owner' : 'member');
	if (firstAccount) await claimOrphanAccountData(row.id);
	return row;
}

export async function createPasswordOnlyAccount(password: string): Promise<AccountRow> {
	const id = newId();
	const email = generatedAccountEmail(id);
	return insertAccount({ email, name: generatedAccountLabel(email), password }, id);
}

export async function createPasswordOnlyInvite(): Promise<{
	account: AccountRow;
	token: string;
	expiresAt: number;
}> {
	const firstAccount = (await accountCount()) === 0;
	const id = newId();
	const email = generatedAccountEmail(id);
	const now = Date.now();
	const token = randomToken();
	const expiresAt = now + SETUP_TOKEN_TTL_MS;
	const row: AccountRow = {
		id,
		email,
		name: generatedAccountLabel(email),
		role: firstAccount ? 'admin' : 'member',
		passwordHash: null,
		setupTokenHash: tokenHash(token),
		setupTokenExpiresAt: expiresAt,
		createdAt: now,
		updatedAt: now,
		lastLoginAt: null
	};
	await db.insert(accounts).values(row);
	cachedAccountCount = cachedAccountCount === null ? null : cachedAccountCount + 1;
	await ensureDefaultOrganizationForAccount(row.id, firstAccount ? 'owner' : 'member');
	if (firstAccount) await claimOrphanAccountData(row.id);
	return { account: row, token, expiresAt };
}

export async function createPasswordSetupToken(accountId: string, ttlMs = SETUP_TOKEN_TTL_MS): Promise<{ token: string; expiresAt: number } | null> {
	const account = await getAccount(accountId);
	if (!account) return null;
	const token = randomToken();
	const expiresAt = Date.now() + ttlMs;
	await db.update(accounts)
		.set({
			setupTokenHash: tokenHash(token),
			setupTokenExpiresAt: expiresAt,
			updatedAt: Date.now()
		})
		.where(eq(accounts.id, accountId));
	return { token, expiresAt };
}

export async function getAccountBySetupToken(token: string): Promise<AccountRow | undefined> {
	if (!token) return undefined;
	const [row] = (await db
		.select()
		.from(accounts)
		.where(eq(accounts.setupTokenHash, tokenHash(token)))
		.limit(1)) as AccountRow[];
	if (!row?.setupTokenExpiresAt || row.setupTokenExpiresAt <= Date.now()) return undefined;
	return row;
}

export async function claimSetupToken(token: string, password: string): Promise<AccountRow | undefined> {
	if (!(await getAccountBySetupToken(token))) return undefined;
	const passwordHash = await hashPassword(password);
	const now = Date.now();
	// The token is matched again in the write, so two submissions cannot both use it.
	const [row] = (await db.update(accounts)
		.set({ passwordHash, setupTokenHash: null, setupTokenExpiresAt: null, updatedAt: now })
		.where(and(eq(accounts.setupTokenHash, tokenHash(token)), gt(accounts.setupTokenExpiresAt, now)))
		.returning()) as AccountRow[];
	return row;
}

export async function findAccountByPassword(password: string): Promise<AccountRow | undefined> {
	if (!password) return undefined;
	const rows = (await db.select().from(accounts)) as AccountRow[];
	for (const account of rows) {
		if (!account.passwordHash) continue;
		if (await verifyHash(account.passwordHash, password)) return account;
	}
	return undefined;
}

export async function findAccountByEmailAndPassword(
	email: string,
	password: string
): Promise<AccountRow | undefined> {
	if (!email || !password) return undefined;
	const account = await getAccountByEmail(email);
	if (!account?.passwordHash || !(await verifyHash(account.passwordHash, password))) return undefined;
	return account;
}

export async function updateAccountPassword(accountId: string, password: string): Promise<void> {
	await db.update(accounts)
		.set({
			passwordHash: await hashPassword(password),
			setupTokenHash: null,
			setupTokenExpiresAt: null,
			updatedAt: Date.now()
		})
		.where(eq(accounts.id, accountId));
}

export async function touchAccountLogin(accountId: string): Promise<void> {
	await db.update(accounts).set({ lastLoginAt: Date.now() }).where(eq(accounts.id, accountId));
}

export async function deleteAccount(accountId: string): Promise<number> {
	await db.delete(accounts).where(eq(accounts.id, accountId));
	cachedAccountCount = null;
	return 1;
}

function toSummary(row: AccountRow): AccountSummary {
	return {
		id: row.id,
		email: row.email,
		name: row.name,
		role: row.role,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		lastLoginAt: row.lastLoginAt,
		status: row.passwordHash ? 'active' : 'pending'
	};
}

function randomToken(): string {
	return randomBytes(32).toString('base64url');
}

async function claimOrphanAccountData(accountId: string): Promise<void> {
	const orgId = await ensureDefaultOrganizationForAccount(accountId, 'owner');
	await db.transaction(async (tx: any) => {
		await tx.update(conversations).set({ accountId, orgId }).where(isNull(conversations.accountId));
		await tx.update(missions).set({ accountId, orgId }).where(isNull(missions.accountId));
		await tx.update(missionReports).set({ accountId, orgId }).where(isNull(missionReports.accountId));
		await tx.update(agentChannelConfigs)
			.set({ accountId })
			.where(isNull(agentChannelConfigs.accountId));
		await tx.update(agentChannelPosts)
			.set({ accountId })
			.where(isNull(agentChannelPosts.accountId));
	});
}

function tokenHash(token: string): string {
	return createHash('sha256').update(token).digest('base64url');
}

function generatedAccountEmail(id: string): string {
	return `${id}@accounts.local`;
}

function generatedAccountLabel(email: string): string {
	const stem = email.split('@')[0] || 'account';
	return `Account ${stem.slice(-6).toUpperCase()}`;
}
