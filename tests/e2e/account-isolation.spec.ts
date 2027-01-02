/**
 * Two real accounts over real HTTP: everything one account owns must be
 * unreachable, unchangeable and unmentioned for the other. Every API route
 * with a parameter in its path has to be listed here, so a new route cannot
 * skip the check.
 */
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';
import postgres from 'postgres';

const ORIGIN = 'http://127.0.0.1:4174';
const PASSWORD = 'correct horse battery staple';
const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
/** Appears in every row the owner has. The intruder must never receive it. */
const CANARY = `canary${run.replace(/\W/g, '')}`;
const id = (name: string) => `iso-${name}-${run}`;
const HASH = 'a'.repeat(64);

const sql = postgres(process.env.E2E_DATABASE_URL ?? '', { max: 2, onnotice: () => {} });

const ids = {
	conversation: id('conversation'), user: id('user-message'), answer: id('answer'), partial: id('partial'),
	project: id('project'), projectDocument: id('project-document'), finding: id('finding'), analysis: id('analysis'),
	transcript: id('transcript'), document: id('document'), claim: id('claim'), run: id('run'),
	artifact: id('artifact'), revision: id('revision'), asset: id('asset'), job: id('job'), report: id('report'), invite: id('invite')
};

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Probe = { route: string; method: Method; url: string; data?: unknown; expected?: number[] };

const c = `/api/conversations/${ids.conversation}`;
const p = `/api/projects/${ids.project}`;
const t = `/api/transcriptions/${ids.transcript}`;
const C = 'conversations/[id]';
const P = 'projects/[id]';
const T = 'transcriptions/[id]';
const inConversation = { conversation_id: ids.conversation };

const PROBES: Probe[] = [
	{ route: C, method: 'PATCH', url: c, data: { title: 'taken' } },
	{ route: C, method: 'DELETE', url: c },
	{ route: `${C}/artifacts`, method: 'GET', url: `${c}/artifacts?message_ids=${ids.answer}` },
	{ route: `${C}/artifacts`, method: 'POST', url: `${c}/artifacts`, data: { source_message_id: ids.answer, kind: 'markdown', title: 'taken', markdown: 'taken' } },
	{ route: `${C}/artifacts/[artifactId]`, method: 'GET', url: `${c}/artifacts/${ids.artifact}` },
	{ route: `${C}/artifacts/[artifactId]/revisions/[revisionId]/assets/[assetId]`, method: 'GET', url: `${c}/artifacts/${ids.artifact}/revisions/${ids.revision}/assets/${ids.asset}` },
	{ route: `${C}/artifacts/library`, method: 'GET', url: `${c}/artifacts/library` },
	{ route: `${C}/assistant-note`, method: 'POST', url: `${c}/assistant-note`, data: { content: 'taken' } },
	{ route: `${C}/documents`, method: 'GET', url: `${c}/documents` },
	{ route: `${C}/documents/[documentId]`, method: 'DELETE', url: `${c}/documents/${ids.document}` },
	{ route: `${C}/documents/[documentId]/download`, method: 'GET', url: `${c}/documents/${ids.document}/download` },
	{ route: `${C}/documents/[documentId]/process`, method: 'POST', url: `${c}/documents/${ids.document}/process`, data: {} },
	{ route: `${C}/documents/upload-token`, method: 'POST', url: `${c}/documents/upload-token`, data: { documents: [{ filename: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 100, checksumSha256: HASH }] } },
	{ route: `${C}/export`, method: 'GET', url: `${c}/export` },
	{ route: `${C}/feedback`, method: 'POST', url: `${c}/feedback`, data: { comment: 'taken' } },
	{ route: `${C}/ledger`, method: 'GET', url: `${c}/ledger` },
	{ route: `${C}/ledger/[claimId]`, method: 'PATCH', url: `${c}/ledger/${ids.claim}`, data: { status: 'retracted' } },
	{ route: `${C}/ledger/copy`, method: 'POST', url: `${c}/ledger/copy`, data: { format: 'vo', claim_ids: [ids.claim] } },
	{ route: `${C}/messages`, method: 'GET', url: `${c}/messages` },
	{ route: `${C}/messages/[messageId]/export`, method: 'GET', url: `${c}/messages/${ids.answer}/export` },
	{ route: `${C}/project`, method: 'PATCH', url: `${c}/project`, data: { projectId: null } },
	{ route: `${C}/title`, method: 'POST', url: `${c}/title`, data: { title: 'taken' } },
	{ route: `${C}/transcripts`, method: 'GET', url: `${c}/transcripts` },
	{ route: `${C}/transcripts`, method: 'POST', url: `${c}/transcripts`, data: { transcript_id: ids.transcript, transcriptId: ids.transcript } },
	{ route: `${C}/transcripts/[transcriptId]`, method: 'DELETE', url: `${c}/transcripts/${ids.transcript}` },
	{ route: 'messages/[id]/claim-partial', method: 'POST', url: `/api/messages/${ids.partial}/claim-partial`, data: inConversation },
	{ route: 'messages/[id]/clear-partial', method: 'POST', url: `/api/messages/${ids.partial}/clear-partial`, data: { ...inConversation, claim_token: 1 } },
	{ route: 'messages/[id]/onwards', method: 'DELETE', url: `/api/messages/${ids.user}/onwards`, data: inConversation },
	{ route: P, method: 'PATCH', url: p, data: { name: 'taken' } },
	{ route: P, method: 'DELETE', url: p },
	{ route: `${P}/analysis`, method: 'GET', url: `${p}/analysis` },
	{ route: `${P}/analysis`, method: 'POST', url: `${p}/analysis`, data: {} },
	{ route: `${P}/evidence`, method: 'GET', url: `${p}/evidence` },
	{ route: `${P}/evidence`, method: 'POST', url: `${p}/evidence`, data: { documents: [{ filename: 'a.csv', mimeType: 'text/csv', sizeBytes: 100, checksumSha256: HASH }] } },
	{ route: `${P}/evidence/[documentId]`, method: 'GET', url: `${p}/evidence/${ids.projectDocument}` },
	{ route: `${P}/evidence/[documentId]`, method: 'DELETE', url: `${p}/evidence/${ids.projectDocument}` },
	{ route: `${P}/evidence/[documentId]/download`, method: 'GET', url: `${p}/evidence/${ids.projectDocument}/download` },
	{ route: `${P}/evidence/[documentId]/finalize`, method: 'POST', url: `${p}/evidence/${ids.projectDocument}/finalize`, data: {} },
	{ route: `${P}/findings`, method: 'GET', url: `${p}/findings` },
	{ route: `${P}/findings/[findingId]`, method: 'PATCH', url: `${p}/findings/${ids.finding}`, data: { status: 'dismissed', reason: 'taken' } },
	{ route: T, method: 'GET', url: t },
	{ route: T, method: 'PATCH', url: t, data: { title: 'taken' } },
	{ route: T, method: 'DELETE', url: t },
	{ route: `${T}/audio`, method: 'GET', url: `${t}/audio` },
	{ route: `${T}/process`, method: 'POST', url: `${t}/process`, data: {} },
	{ route: 'chat/runs/[id]', method: 'GET', url: `/api/chat/runs/${ids.run}` },
	{ route: 'chat/runs/[id]/cancel', method: 'POST', url: `/api/chat/runs/${ids.run}/cancel`, data: {} },
	// The missions feature is frozen; its board reports every refusal as 502.
	{ route: 'agent/jobs/[id]', method: 'PATCH', url: `/api/agent/jobs/${ids.job}`, data: { name: 'taken' }, expected: [404, 502] },
	{ route: 'agent/jobs/[id]', method: 'DELETE', url: `/api/agent/jobs/${ids.job}`, expected: [404, 502] },
	{ route: 'agent/jobs/[id]/pause', method: 'POST', url: `/api/agent/jobs/${ids.job}/pause`, data: {}, expected: [404, 502] },
	{ route: 'agent/jobs/[id]/resume', method: 'POST', url: `/api/agent/jobs/${ids.job}/resume`, data: {}, expected: [404, 502] },
	{ route: 'agent/jobs/[id]/run', method: 'POST', url: `/api/agent/jobs/${ids.job}/run`, data: {}, expected: [404, 502] },
	{ route: 'agent/reports/[id]', method: 'GET', url: `/api/agent/reports/${ids.report}` },
	{ route: 'agent/skills/[slug]', method: 'GET', url: '/api/agent/skills/anything' },
	{ route: 'settings/accounts/[id]', method: 'DELETE', url: '/api/settings/accounts/OWNER', expected: [403] },
	{ route: 'settings/accounts/[id]/setup-link', method: 'POST', url: '/api/settings/accounts/OWNER/setup-link', data: {}, expected: [403] },
	// Each account owns its own station, so the owner's invite and the owner
	// as a member are simply not there for the intruder.
	{ route: 'settings/station/invites/[id]', method: 'DELETE', url: '/api/settings/station/invites/INVITE' },
	{ route: 'settings/station/members/[accountId]', method: 'PATCH', url: '/api/settings/station/members/OWNER', data: { role: 'admin' } },
	{ route: 'settings/station/members/[accountId]', method: 'DELETE', url: '/api/settings/station/members/OWNER' }
];

async function signUp(name: string): Promise<{ api: APIRequestContext; accountId: string }> {
	const api = await playwrightRequest.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { origin: ORIGIN } });
	const email = `${name}-${run}@example.test`;
	const response = await api.post('/signup', { form: { name: `${name} person`, email, password: PASSWORD, confirm: PASSWORD } });
	expect(response.ok()).toBe(true);
	const [account] = await sql`SELECT id FROM accounts WHERE email = ${email}`;
	expect(account, `${name} account was not created`).toBeTruthy();
	return { api, accountId: account.id };
}

async function seedOwner(owner: string) {
	const org = `org_${owner}`;
	const text = `${CANARY} private`;
	await sql`INSERT INTO conversations (id, account_id, org_id, title, created_at, updated_at) VALUES (${ids.conversation}, ${owner}, ${org}, ${text}, 1, 1)`;
	await sql`INSERT INTO messages (id, conversation_id, role, content, partial, created_at) VALUES
		(${ids.user}, ${ids.conversation}, 'user', ${text}, 0, 1),
		(${ids.answer}, ${ids.conversation}, 'assistant', ${text}, 0, 2),
		(${ids.partial}, ${ids.conversation}, 'assistant', ${text}, 1, 3)`;
	await sql`INSERT INTO agent_runs (id, account_id, org_id, conversation_id, user_message_id, assistant_message_id, idempotency_key, tenant_key, session_id, input_json, state, answer_text, created_at, updated_at)
		VALUES (${ids.run}, ${owner}, ${org}, ${ids.conversation}, ${ids.user}, ${ids.answer}, ${ids.run}, 'tenant', 'session', '{}', 'running', ${text}, 1, 1)`;
	await sql`INSERT INTO story_claims (id, conversation_id, claim, status, created_at, updated_at) VALUES (${ids.claim}, ${ids.conversation}, ${text}, 'reported', 1, 1)`;
	await sql`INSERT INTO projects (id, account_id, name, created_at, updated_at) VALUES (${ids.project}, ${owner}, ${text}, 1, 1)`;
	await sql`INSERT INTO project_conversations (conversation_id, account_id, project_id) VALUES (${ids.conversation}, ${owner}, ${ids.project})`;
	await sql`INSERT INTO project_documents (id, account_id, project_id, org_id, kind, display_name, mime_type, declared_size_bytes, declared_sha256, storage_bucket, storage_path, state, created_at, updated_at)
		VALUES (${ids.projectDocument}, ${owner}, ${ids.project}, ${org}, 'csv', ${text}, 'text/csv', 10, ${HASH}, 'bucket', ${ids.projectDocument}, 'ready', 1, 1)`;
	await sql`INSERT INTO project_analysis_runs (id, account_id, project_id, status, trigger, analyzer_version, input_documents, started_at) VALUES (${ids.analysis}, ${owner}, ${ids.project}, 'succeeded', 'manual', '1', '[]', 1)`;
	await sql`INSERT INTO project_findings (id, account_id, project_id, run_id, kind, title, claim, evidence, calculation, fingerprint, created_at, updated_at)
		VALUES (${ids.finding}, ${owner}, ${ids.project}, ${ids.analysis}, 'outlier', ${text}, ${text}, '[]', '{}', ${ids.finding}, 1, 1)`;
	await sql`INSERT INTO transcripts (id, account_id, org_id, title, status, source_kind, engine, model, text, created_at, updated_at) VALUES (${ids.transcript}, ${owner}, ${org}, ${text}, 'complete', 'upload', 'e', 'm', ${text}, 1, 1)`;
	await sql`INSERT INTO conversation_transcripts (conversation_id, transcript_id, account_id, attached_at) VALUES (${ids.conversation}, ${ids.transcript}, ${owner}, 1)`;
	await sql`INSERT INTO conversation_documents (id, org_id, account_id, conversation_id, original_filename, storage_path, mime_type, size_bytes, checksum_sha256, processing_state, created_at, updated_at)
		VALUES (${ids.document}, ${org}, ${owner}, ${ids.conversation}, ${text}, ${ids.document}, 'application/pdf', 10, ${HASH}, 'ready', 1, 1)`;
	await sql`INSERT INTO artifact_families (id, account_id, org_id, conversation_id, source_message_id, kind, title, latest_revision_id, created_at, updated_at) VALUES (${ids.artifact}, ${owner}, ${org}, ${ids.conversation}, ${ids.answer}, 'markdown', ${text}, NULL, 1, 1)`;
	await sql`INSERT INTO artifact_revisions (id, family_id, revision, status, spec_json, spec_sha256, created_at, updated_at, ready_at) VALUES (${ids.revision}, ${ids.artifact}, 1, 'ready', ${JSON.stringify({ text })}, ${HASH}, 1, 1, 1)`;
	await sql`UPDATE artifact_families SET latest_revision_id = ${ids.revision} WHERE id = ${ids.artifact}`;
	await sql`INSERT INTO artifact_assets (id, revision_id, role, object_key, object_version, mime_type, size_bytes, checksum_sha256, created_at, verified_at) VALUES (${ids.asset}, ${ids.revision}, 'source', ${ids.asset}, '1', 'text/markdown', 10, ${HASH}, 1, 1)`;
	await sql`INSERT INTO missions (id, account_id, org_id, name, prompt, schedule, backend_job_id, created_at, updated_at) VALUES (${ids.job}, ${owner}, ${org}, ${text}, ${text}, 'daily', ${ids.job}, 1, 1)`;
	await sql`INSERT INTO agent_jobs (id, account_id, org_id, state, created_at, updated_at) VALUES (${ids.job}, ${owner}, ${org}, 'queued', 1, 1)`;
	await sql`INSERT INTO organization_invites (id, org_id, token_hash, role, label, created_by, created_at, expires_at) VALUES (${ids.invite}, ${org}, ${HASH}, 'member', ${text}, ${owner}, 1, ${Date.now() + 3_600_000})`;
	await sql`INSERT INTO mission_reports (id, mission_id, mission_name, account_id, org_id, filename, file_path_display, response_markdown, preview, created_at, updated_at) VALUES (${ids.report}, ${ids.job}, ${text}, ${owner}, ${org}, 'f', 'f', ${text}, ${text}, 1, 1)`;
}

/** Every row the owner has, in any table with an account or conversation column. */
async function ownerSnapshot(owner: string): Promise<Record<string, unknown[]>> {
	const columns = await sql`
		SELECT table_name, bool_or(column_name = 'account_id') AS by_account
		FROM information_schema.columns
		WHERE table_schema = 'public' AND column_name IN ('account_id', 'conversation_id')
			AND table_name NOT IN ('sessions', 'chat_diagnostics')
		GROUP BY table_name ORDER BY table_name`;
	const snapshot: Record<string, unknown[]> = {};
	for (const { table_name: table, by_account: byAccount } of columns) {
		const rows = byAccount
			? await sql`SELECT to_jsonb(x) AS row FROM ${sql(table)} x WHERE account_id = ${owner} ORDER BY to_jsonb(x)::text`
			: await sql`SELECT to_jsonb(x) AS row FROM ${sql(table)} x WHERE conversation_id = ${ids.conversation} ORDER BY to_jsonb(x)::text`;
		snapshot[table] = rows.map((row) => row.row);
	}
	return snapshot;
}

function parameterRoutes(): string[] {
	const root = join(process.cwd(), 'src/routes/api');
	return readdirSync(root, { recursive: true, encoding: 'utf8' })
		.filter((file) => file.endsWith('+server.ts') && file.includes('['))
		.map((file) => relative(root, join(root, file)).split(sep).slice(0, -1).join('/'))
		.filter((route) => !route.startsWith('internal/')) // worker-only, token checked
		.sort();
}

let owner: Awaited<ReturnType<typeof signUp>>;
let intruder: Awaited<ReturnType<typeof signUp>>;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

test.beforeAll(async () => {
	owner = await signUp('owner');
	intruder = await signUp('intruder');
	await seedOwner(owner.accountId);
});

test.afterAll(async () => {
	if (owner) await sql`DELETE FROM accounts WHERE id IN (${owner.accountId}, ${intruder.accountId})`;
	await owner?.api.dispose();
	await intruder?.api.dispose();
	await sql.end({ timeout: 1 });
});

test('every API route that takes an id is covered', () => {
	expect([...new Set(PROBES.map((probe) => probe.route))].sort()).toEqual(parameterRoutes());
});

test('the owner can read their own work, so a refusal below means something', async () => {
	for (const url of [`${c}/messages`, `${c}/ledger`, t, `${p}/evidence`, `${p}/findings`, `${c}/export`, `/c/${ids.conversation}`]) {
		const response = await owner.api.get(url);
		expect(response.status(), url).toBe(200);
		expect(await response.text(), url).toContain(CANARY);
	}
});

test('another account cannot read or change any of it by id', async () => {
	const before = await ownerSnapshot(owner.accountId);
	for (const probe of PROBES) {
		const url = probe.url.replace('OWNER', owner.accountId).replace('INVITE', ids.invite);
		const response = await intruder.api.fetch(url, { method: probe.method, data: probe.data });
		const label = `${probe.method} ${probe.route}`;
		expect.soft(probe.expected ?? [404], label).toContain(response.status());
		expect.soft(await response.text(), label).not.toContain(CANARY);
	}
	expect(await ownerSnapshot(owner.accountId)).toEqual(before);
	const [invite] = await sql`SELECT revoked_at FROM organization_invites WHERE id = ${ids.invite}`;
	expect(invite.revoked_at).toBeNull();
	const members = await sql`SELECT account_id, role FROM organization_members WHERE org_id = ${`org_${owner.accountId}`}`;
	expect(members.map((m) => [m.account_id, m.role])).toEqual([[owner.accountId, 'owner']]);
});

test('lists, search, export and pages never mention another account', async () => {
	for (const url of ['/', '/projects', '/transcriptions', '/settings', '/api/projects', '/api/transcriptions', '/api/agent/board', '/api/settings/export', '/api/settings/station', `/c/${ids.conversation}`, `/c/${ids.conversation}/project`, `/projects/${ids.project}`, `/transcriptions/${ids.transcript}`]) {
		const body = await (await intruder.api.get(url)).text();
		expect.soft(body, url).not.toContain(CANARY);
		expect.soft(body, url).not.toContain(`owner-${run}@example.test`);
	}
	const search = await intruder.api.post('/api/search', { data: { q: CANARY } });
	expect(await search.json()).toEqual({ results: [] });
});

test('a chat cannot borrow another account\'s chat, folder, transcript or PDF', async () => {
	const own = await intruder.api.post('/api/conversations', { data: {} });
	const { id: ownId } = await own.json();
	expect((await intruder.api.patch(`/api/conversations/${ownId}/project`, { data: { projectId: ids.project } })).status()).toBe(404);
	expect((await intruder.api.post('/api/conversations', { data: { projectId: ids.project } })).status()).toBe(404);
	for (const [body, label] of [
		[{ transcript_id: ids.transcript }, 'transcript'],
		[{ transcriptId: ids.transcript }, 'transcript (camel case)']
	] as const) {
		const response = await intruder.api.post(`/api/conversations/${ownId}/transcripts`, { data: body });
		expect(response.status(), label).toBeGreaterThanOrEqual(400);
	}
	const chat = await intruder.api.post('/api/chat/runs', { data: { conversation_id: ownId, message: 'hello', content: 'hello', document_ids: [ids.document], idempotency_key: id('borrow') } });
	expect(chat.status()).toBeGreaterThanOrEqual(400);
	expect(chat.status()).toBeLessThan(500);
	const rows = await sql`SELECT transcript_id FROM conversation_transcripts WHERE conversation_id = ${ownId}`;
	expect(rows).toHaveLength(0);
});

test('signed-out visitors get the sign-in page, not data', async () => {
	const anonymous = await playwrightRequest.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { origin: ORIGIN } });
	for (const probe of PROBES) {
		const response = await anonymous.fetch(probe.url.replace('INVITE', ids.invite), { method: probe.method, data: probe.data, maxRedirects: 0 });
		expect.soft(response.status(), `${probe.method} ${probe.route}`).toBe(303);
		expect.soft(response.headers().location, probe.route).toContain('/login');
	}
	await anonymous.dispose();
});
