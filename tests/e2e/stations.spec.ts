/**
 * Stations over real HTTP: an owner invites a teammate with a link, the
 * teammate joins, and the two share the station's name, people and newsroom
 * profile but never each other's chats. A third account sees none of it.
 */
import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';
import postgres from 'postgres';

const ORIGIN = 'http://127.0.0.1:4174';
const PASSWORD = 'correct horse battery staple';
const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const CANARY = `stationcanary${run.replace(/\W/g, '')}`;
const STATION = `Station ${run}`;

const sql = postgres(process.env.E2E_DATABASE_URL ?? '', { max: 2, onnotice: () => {} });

type Person = { api: APIRequestContext; accountId: string; email: string };
const people: Person[] = [];

async function signUp(name: string): Promise<Person> {
	const api = await playwrightRequest.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { origin: ORIGIN } });
	const email = `${name}-${run}@example.test`;
	const response = await api.post('/signup', { form: { name: `${name} person`, email, password: PASSWORD, confirm: PASSWORD } });
	expect(response.ok()).toBe(true);
	const [account] = await sql`SELECT id FROM accounts WHERE email = ${email}`;
	const person = { api, accountId: account.id as string, email };
	people.push(person);
	return person;
}

let owner: Person;
let teammate: Person;
let outsider: Person;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

test.beforeAll(async () => {
	owner = await signUp('station-owner');
	teammate = await signUp('station-teammate');
	outsider = await signUp('station-outsider');
	await sql`INSERT INTO conversations (id, account_id, org_id, title, created_at, updated_at)
		VALUES (${`st-${run}`}, ${owner.accountId}, ${`org_${owner.accountId}`}, ${`${CANARY} owner chat`}, 1, 1)`;
});

test.afterAll(async () => {
	const ids = people.map((p) => p.accountId);
	if (ids.length) {
		await sql`DELETE FROM organizations WHERE id IN ${sql(ids.map((id) => `org_${id}`))}`;
		await sql`DELETE FROM accounts WHERE id IN ${sql(ids)}`;
	}
	for (const person of people) await person.api.dispose();
	await sql.end({ timeout: 1 });
});

test('the owner names the station, sets its profile and makes an invite link', async () => {
	expect((await owner.api.patch('/api/settings/station', { data: { name: STATION } })).status()).toBe(200);
	const profile = await owner.api.patch('/api/settings/newsroom-profile', { data: { timezone: 'America/Toronto', homeMarket: `Market ${run}` } });
	expect(profile.status()).toBe(200);
	const invite = await owner.api.post('/api/settings/station/invites', { data: { label: 'Night desk' } });
	expect(invite.status()).toBe(201);
	const { url } = await invite.json();
	expect(url).toMatch(/\/join\/[\w-]{40,}$/);
	test.info().annotations.push({ type: 'invite', description: url });
	process.env.STATION_INVITE_PATH = new URL(url).pathname;
});

test('a signed-out teammate is sent to sign in and comes back to the invite', async ({ page }) => {
	const path = process.env.STATION_INVITE_PATH!;
	await page.goto(path);
	await expect(page).toHaveURL(/\/login\?next=%2Fjoin%2F/);
	await page.getByRole('link', { name: /Create an account/ }).click();
	await expect(page).toHaveURL(/\/signup\?next=%2Fjoin%2F/);
	await expect(page.getByText('join the station that invited you')).toBeVisible();
	// The teammate already has an account, so sign in instead.
	await page.getByRole('link', { name: /Sign in/ }).click();
	await page.getByLabel('Email').fill(teammate.email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await expect(page.getByRole('heading', { name: `Join ${STATION}?` })).toBeVisible();
	await page.getByRole('button', { name: `Join ${STATION}` }).click();
	await expect(page).toHaveURL(/\/settings\?joined=1/);
	await expect(page.getByText(`You joined ${STATION}.`)).toBeVisible();
	await expect(page.getByRole('list', { name: 'People in this station' })).toContainText('station-owner person');
	await expect(page.getByText('Only the station owner or an admin can change these.')).toBeVisible();
	await expect(page.getByLabel('Home market')).toHaveValue(`Market ${run}`);
	await expect(page.getByLabel('Home market')).toBeDisabled();
});

test('the link works once', async () => {
	const path = process.env.STATION_INVITE_PATH!;
	const page = await outsider.api.get(path);
	expect(await page.text()).toContain('already been used');
});

test('teammates share the station but not chats', async () => {
	const view = await (await teammate.api.get('/api/settings/station')).json();
	expect(view.station).toMatchObject({ name: STATION, role: 'member', isPersonal: false });
	expect(view.members.map((m: { accountId: string }) => m.accountId).sort()).toEqual([owner.accountId, teammate.accountId].sort());
	expect(view.invites).toEqual([]);

	const profile = await (await teammate.api.get('/api/settings/newsroom-profile')).json();
	expect(profile.profile.homeMarket).toBe(`Market ${run}`);

	for (const url of ['/', '/api/settings/export', `/c/st-${run}`]) {
		expect.soft(await (await teammate.api.get(url)).text(), url).not.toContain(CANARY);
	}
	expect(await (await teammate.api.post('/api/search', { data: { q: CANARY } })).json()).toEqual({ results: [] });
	expect((await teammate.api.patch(`/api/conversations/st-${run}`, { data: { title: 'taken' } })).status()).toBe(404);
});

test('members cannot manage the station', async () => {
	expect((await teammate.api.patch('/api/settings/newsroom-profile', { data: { homeMarket: 'taken' } })).status()).toBe(403);
	expect((await teammate.api.patch('/api/settings/station', { data: { name: 'taken' } })).status()).toBe(403);
	expect((await teammate.api.post('/api/settings/station/invites', { data: {} })).status()).toBe(403);
	expect((await teammate.api.delete(`/api/settings/station/members/${owner.accountId}`)).status()).toBe(403);
	const [station] = await sql`SELECT name FROM organizations WHERE id = ${`org_${owner.accountId}`}`;
	expect(station.name).toBe(STATION);
});

test('another station sees none of it', async () => {
	const body = await (await outsider.api.get('/api/settings/station')).text();
	expect(body).not.toContain(STATION);
	expect(body).not.toContain(teammate.email);
	const settings = await (await outsider.api.get('/settings')).text();
	expect(settings).not.toContain(STATION);
	expect(settings).not.toContain(`Market ${run}`);
	expect((await outsider.api.delete(`/api/settings/station/members/${teammate.accountId}`)).status()).toBe(404);
});

test('removing a teammate sends them back to their own station', async () => {
	expect((await owner.api.delete(`/api/settings/station/members/${teammate.accountId}`)).status()).toBe(200);
	const view = await (await teammate.api.get('/api/settings/station')).json();
	expect(view.station).toMatchObject({ id: `org_${teammate.accountId}`, isPersonal: true, role: 'owner' });
	const profile = await (await teammate.api.get('/api/settings/newsroom-profile')).json();
	expect(profile.profile.homeMarket).not.toBe(`Market ${run}`);
});
