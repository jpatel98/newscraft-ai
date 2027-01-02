import { eq } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import { settings } from './schema';
import { runMigrations, type MigrationClient } from './migration-runner';
import { resolveDatabaseUrl } from './database-url';
import { createDatabaseSocketFactory, parseDatabaseUrl } from './socket';

const testDatabaseUrl = process.env.NEWSCRAFT_TEST_DATABASE_URL || '';
// The explicitly scoped integration-test database wins when supplied, even
// if a developer shell also has a production DATABASE_URL configured.
const configuredDatabaseUrl = testDatabaseUrl || resolveDatabaseUrl(env);
const databaseUrl = configuredDatabaseUrl || 'postgres://invalid:invalid@127.0.0.1:1/invalid';
const poolMax = Number.parseInt(env.DATABASE_POOL_MAX || '', 10);
const databaseEndpoint = parseDatabaseUrl(configuredDatabaseUrl);

export function configuredDatabaseHostname(): string | null {
	if (!configuredDatabaseUrl) return null;
	try {
		return new URL(configuredDatabaseUrl).hostname || null;
	} catch {
		return null;
	}
}

export const DEFAULT_ORGANIZATION_ID = 'org_default';
const DEFAULT_ORGANIZATION_NAME = 'Newsroom';

const postgresOptions = {
	max: Number.isFinite(poolMax) && poolMax > 0 ? poolMax : 5,
	// Allow nearby navigations to reuse the pool, but retain bounded idle cleanup.
	// TCP keepalive detects dead peers; selected idempotent reads can retry once.
	idle_timeout: 15,
	keep_alive: 5,
	prepare: false,
	onnotice: () => {},
	...(databaseEndpoint
		? {
			// postgres.js accepts an async socket hook but does not expose it in
			// its public TypeScript options. Keep the hook server-only and retain
			// the URL hostname on the socket for certificate SNI.
			...(databaseEndpoint.strictTls && databaseEndpoint.directTls
				? {
					// The hook completes the verified direct-TLS handshake itself so a
					// dropped handshake fails over to another address. postgres.js must
					// not wrap the secured socket again; an explicit option overrides
					// the URL's sslmode.
					socket: createDatabaseSocketFactory(databaseEndpoint, { directTls: true }),
					ssl: false
				}
				: {
					socket: createDatabaseSocketFactory(databaseEndpoint),
					...(databaseEndpoint.strictTls
						? { ssl: { rejectUnauthorized: true, servername: databaseEndpoint.hostname } }
						: {}),
					...(databaseEndpoint.directTls ? { sslnegotiation: 'direct' as const } : {})
				})
		}
		: {})
};

export const sql = postgres(databaseUrl, postgresOptions as Parameters<typeof postgres>[1]);
export const db = drizzle(sql, { schema }) as any;

export async function getSetting(key: string): Promise<string | undefined> {
	const [row] = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
	return row?.value;
}

export async function setSetting(key: string, value: string): Promise<void> {
	await db.insert(settings)
		.values({ key, value })
		.onConflictDoUpdate({ target: settings.key, set: { value } });
}

export async function ensureDefaultOrganization(): Promise<string> {
	const now = Date.now();
	await sql`
		INSERT INTO organizations (id, name, created_at, updated_at)
		VALUES (${DEFAULT_ORGANIZATION_ID}, ${DEFAULT_ORGANIZATION_NAME}, ${now}, ${now})
		ON CONFLICT (id) DO NOTHING
	`;
	return DEFAULT_ORGANIZATION_ID;
}

/**
 * Returns the organization (station) this account works in now, and makes sure
 * its personal organization exists first.
 *
 * Every account owns `org_<account id>`. That is its station until it joins
 * someone else's with an invite link (see stations.ts); then the shared one is
 * returned. New rows are tagged with this id; reads stay scoped by account.
 * Account creation is an ordinary user mutation. It ensures only the new
 * account's membership; organization-wide data repair belongs to 0014 and is
 * never repeated on a normal request. The role argument is kept for older
 * callers: an account always owns its personal organization.
 */
export async function ensureDefaultOrganizationForAccount(
	accountId: string,
	_role: 'owner' | 'admin' | 'member' = 'owner'
): Promise<string> {
	if (!accountId) return ensureDefaultOrganization();
	const orgId = `org_${accountId}`;
	const now = Date.now();
	await sql`
		INSERT INTO organizations (id, name, created_at, updated_at)
		VALUES (${orgId}, ${'My newsroom'}, ${now}, ${now})
		ON CONFLICT (id) DO NOTHING
	`;
	await sql`
		INSERT INTO organization_members (id, org_id, account_id, role, created_at, updated_at)
		VALUES (${`${orgId}:${accountId}`}, ${orgId}, ${accountId}, 'owner', ${now}, ${now})
		ON CONFLICT (account_id, org_id) DO NOTHING
	`;
	const [shared] = await sql<Array<{ org_id: string }>>`
		SELECT org_id FROM organization_members
		WHERE account_id = ${accountId} AND org_id <> ${orgId} AND org_id <> ${DEFAULT_ORGANIZATION_ID}
		ORDER BY created_at DESC
		LIMIT 1
	`;
	return shared?.org_id ?? orgId;
}

let migrated: Promise<void> | null = null;

/**
 * Compatibility entry point for explicit test/dev/bootstrap commands only.
 * It is intentionally not called from hooks.server.ts or any request handler.
 */
export async function ensureMigrated(): Promise<void> {
	if (!configuredDatabaseUrl) {
		throw new Error('DATABASE_URL is required. Configure a hosted Postgres database before running migrations.');
	}
	if (migrated) return migrated;
	migrated = runMigrations(sql as unknown as MigrationClient, {
		appPasswordHash: env.APP_PASSWORD_HASH || undefined
	}).then(() => undefined);
	try {
		await migrated;
	} catch (error) {
		migrated = null;
		throw error;
	}
}
