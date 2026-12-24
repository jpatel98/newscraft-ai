import { describe, expect, it } from 'vitest';
import { normalizeDatabaseUrl, resolveDatabaseUrl, resolveMigrationDatabaseUrl } from './database-url';

const POOLED = 'postgresql://u:p%40ss@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
const DIRECT = 'postgresql://u:p%40ss@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

describe('database URL', () => {
	it('drops channel_binding and verifies the certificate for Neon', () => {
		expect(normalizeDatabaseUrl(POOLED)).toBe(
			'postgresql://u:p%40ss@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=verify-full'
		);
	});

	it('leaves other connection strings unchanged', () => {
		for (const url of ['postgres://a:b@127.0.0.1:55432/x', 'postgres://a:b@db.test/x?sslmode=verify-full&sslnegotiation=direct', 'not a url']) {
			expect(normalizeDatabaseUrl(url)).toBe(url);
		}
	});

	it('does not treat a lookalike host as Neon', () => {
		const url = 'postgres://a:b@evilneon.tech/x?sslmode=require';
		expect(normalizeDatabaseUrl(url)).toBe(url);
	});

	it('uses the Neon integration only when DATABASE_URL is absent', () => {
		expect(resolveDatabaseUrl({ DATABASE_URL: 'postgres://local/x', NEON_DATABASE_URL: POOLED })).toBe('postgres://local/x');
		expect(resolveDatabaseUrl({ NEON_DATABASE_URL: POOLED })).toContain('-pooler.');
		expect(resolveDatabaseUrl({})).toBeUndefined();
	});

	it('migrates over the direct Neon endpoint', () => {
		const env = { NEON_DATABASE_URL: POOLED, NEON_DATABASE_URL_UNPOOLED: DIRECT };
		expect(resolveMigrationDatabaseUrl(env)).not.toContain('-pooler.');
		expect(resolveMigrationDatabaseUrl({ ...env, NEWSCRAFT_TEST_DATABASE_URL: 'postgres://test/x' })).toBe('postgres://test/x');
	});
});
