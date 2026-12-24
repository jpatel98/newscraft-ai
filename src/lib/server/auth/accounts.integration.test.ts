import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('$env/dynamic/private', () => ({ env: { APP_SESSION_SECRET: Buffer.alloc(32, 'fixture').toString('base64') } }));
import { ensureMigrated, sql } from '$lib/server/db';
import { upsertAgentJobState } from '$lib/server/db/agent-jobs';
import { getMissionConfig, saveMissionConfig } from '$lib/server/db/missions';
import { checkRateLimit, resetRateLimitsForTests } from '$lib/server/rate-limit';
import { postgresAuth } from './postgres';

const url = process.env.NEWSCRAFT_TEST_DATABASE_URL || '';
const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = (name: string) => `${name}-${run}@example.test`;

function jar() {
	const values = new Map<string, string>();
	return { get: (k: string) => values.get(k), set: (k: string, v: string) => { values.set(k, v); }, delete: (k: string) => { values.delete(k); } } as any;
}
async function signUp(name: string) {
	const cookies = jar();
	await postgresAuth.signUp({ email: email(name), name, password: 'first-password' }, cookies, '');
	return { cookies, user: (await postgresAuth.authenticate(cookies))! };
}

describe.skipIf(!url)('accounts against Postgres', () => {
	beforeAll(async () => { await ensureMigrated(); });
	afterAll(async () => {
		await sql`DELETE FROM accounts WHERE email LIKE ${`%-${run}@example.test`}`;
		await sql.end({ timeout: 1 });
	});

	it('says when an email already has an account', async () => {
		await signUp('twice');
		await expect(signUp('twice')).rejects.toMatchObject({ status: 409 });
	});

	it('resets a password once, signing out every other device', async () => {
		const { cookies: oldDevice, user } = await signUp('reset');
		const token = (await postgresAuth.startPasswordReset(email('reset')))!;
		expect(token).toBeTruthy();
		// Asking for a link changes nothing until it is used.
		expect(await postgresAuth.authenticate(oldDevice)).toEqual(user);

		const attempts = await Promise.all(['second-password', 'third-password'].map(async (password) => {
			const cookies = jar();
			return { password, cookies, ok: await postgresAuth.finishPasswordReset(token, password, cookies) };
		}));
		const won = attempts.filter((attempt) => attempt.ok);
		expect(won).toHaveLength(1);
		expect(await postgresAuth.authenticate(won[0].cookies)).toEqual(user);
		expect(await postgresAuth.authenticate(oldDevice)).toBeNull();
		await expect(postgresAuth.signIn(email('reset'), 'first-password', jar())).rejects.toMatchObject({ status: 401 });
		await postgresAuth.signIn(email('reset'), won[0].password, jar());
		expect(await postgresAuth.finishPasswordReset(token, 'fourth-password', jar())).toBe(false);
	});

	it('refuses expired links and unknown emails', async () => {
		await signUp('expired');
		const token = (await postgresAuth.startPasswordReset(email('expired')))!;
		await sql`UPDATE accounts SET setup_token_expires_at = 1 WHERE email = ${email('expired')}`;
		expect(await postgresAuth.finishPasswordReset(token, 'second-password', jar())).toBe(false);
		expect(await postgresAuth.startPasswordReset(email('nobody'))).toBeNull();
	});

	it('signs out other devices when the password changes', async () => {
		const { cookies: first, user } = await signUp('change');
		const second = jar();
		await postgresAuth.signIn(email('change'), 'first-password', second);
		await postgresAuth.changePassword(user, 'first-password', 'second-password', first);
		expect(await postgresAuth.authenticate(first)).toEqual(user);
		expect(await postgresAuth.authenticate(second)).toBeNull();
	});

	it('keeps one account from taking over another account\'s mission', async () => {
		const { user: owner } = await signUp('owner');
		const { user: other } = await signUp('other');
		const job = `job-${run}`;
		await saveMissionConfig(owner.id, job, 'owner prompt', []);
		await upsertAgentJobState(owner.id, job, { state: 'queued' });
		await upsertAgentJobState(other.id, job, { state: 'failed', lastError: 'taken' });
		await expect(saveMissionConfig(other.id, job, 'taken', [])).rejects.toThrow('Mission not found');
		expect(await sql`SELECT account_id, state, last_error FROM agent_jobs WHERE id = ${job}`).toEqual([{ account_id: owner.id, state: 'queued', last_error: null }]);
		expect((await getMissionConfig(owner.id, job))?.basePrompt).toBe('owner prompt');
	});

	it('counts a limit across app instances and starts over after the window', async () => {
		const key = `test:${run}`, now = Date.now();
		const allowed: boolean[] = [];
		for (let instance = 0; instance < 3; instance += 1) {
			resetRateLimitsForTests(); // a fresh instance has no memory of the others
			allowed.push((await checkRateLimit(key, { limit: 2, windowMs: 60_000, now })).allowed);
		}
		expect(allowed).toEqual([true, true, false]);
		resetRateLimitsForTests();
		expect((await checkRateLimit(key, { limit: 2, windowMs: 60_000, now: now + 60_001 })).allowed).toBe(true);
	});
});
