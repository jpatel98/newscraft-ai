import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/agent-durable', () => ({ verifyAgentRunCallback: () => true }));
vi.mock('$lib/server/conversation-title', () => ({ generateConversationTitle: vi.fn(async () => null) }));
vi.mock('$lib/server/chat-diagnostics', () => ({ recordChatDiagnostic: vi.fn() }));

/**
 * Counts the bytes Postgres sends to the app for one synthetic research answer,
 * driven through the real internal routes. Hosted databases bill these bytes, so
 * the budgets below fail when a hot path starts reading whole rows again.
 */
const KB = 1024;
const target = process.env.NEWSCRAFT_TEST_DATABASE_URL;
const CHAT_INPUT_BYTES = 100 * KB;
const FINAL_CHECKPOINT_BYTES = 250 * KB;
const CHECKPOINTS = 25;
const SOURCES = 12;
const TEXT_BATCHES = 120;
const LEASE_RENEWALS = 3;
const POLLS = 240;

describe.skipIf(!target)('database egress for one research answer', () => {
	let sent = 0;
	let proxy: net.Server;
	let sql: typeof import('./index').sql;
	let runs: typeof import('./agent-runs');
	let routes: Record<'callback' | 'renew' | 'checkpoint', (event: any) => any>;
	let accountId = '';

	beforeAll(async () => {
		const url = new URL(target!);
		const upstreamAddress = { host: url.hostname, port: Number(url.port || 5432) };
		proxy = net.createServer((client) => {
			const upstream = net.connect(upstreamAddress);
			upstream.on('data', (chunk) => { sent += chunk.length; });
			client.pipe(upstream).pipe(client);
			client.on('error', () => upstream.destroy());
			upstream.on('error', () => client.destroy());
		});
		await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
		url.hostname = '127.0.0.1';
		url.port = String((proxy.address() as net.AddressInfo).port);
		vi.stubEnv('NEWSCRAFT_TEST_DATABASE_URL', url.toString());

		const database = await import('./index');
		sql = database.sql;
		runs = await import('./agent-runs');
		routes = {
			callback: (await import('../../../routes/api/internal/agent/runs/callback/+server')).POST,
			renew: (await import('../../../routes/api/internal/agent/runs/renew/+server')).POST,
			checkpoint: (await import('../../../routes/api/internal/agent/runs/[runId]/runtime-state/+server')).POST
		};
		await database.ensureMigrated();
		const { createLocalAccount } = await import('./accounts');
		accountId = (await createLocalAccount({ email: `egress-${Date.now()}@example.test`, name: 'Egress',
			password: 'public-synthetic-fixture-password' })).id;
	}, 60_000);

	afterAll(async () => {
		if (accountId) await sql`DELETE FROM accounts WHERE id = ${accountId}`;
		await sql?.end({ timeout: 1 });
		proxy?.close();
		vi.unstubAllEnvs();
	});

	it('stays inside the per-answer byte budgets', async () => {
		const { createConversation, addMessage } = await import('./conversations');
		const conversation = await createConversation(accountId);
		const user = await addMessage({ conversationId: conversation.id, role: 'user', content: 'Synthetic research.' });
		const assistant = await addMessage({ conversationId: conversation.id, role: 'assistant', content: '', partial: true });
		const trace_id = 'trace_12345678';
		const { run } = await runs.createOrGetAgentRun({
			accountId, orgId: conversation.orgId, conversationId: conversation.id, userMessageId: user.id,
			assistantMessageId: assistant.id, idempotencyKey: conversation.id, tenantKey: 'tenant', sessionId: 'session',
			inputJson: JSON.stringify({ trace_id, messages: [{ role: 'user', content: 'x'.repeat(CHAT_INPUT_BYTES) }] })
		});
		const lease = (await runs.claimAgentRunLease(accountId, run.id, 'worker'))!;
		const binding = { run_id: run.id, account_id: accountId, tenant_key: 'tenant', lease_owner: 'worker',
			lease_token: lease.leaseToken, trace_id };
		const post = async (route: keyof typeof routes, body: object) => {
			const response: Response = await routes[route]({ params: { runId: run.id },
				request: new Request('http://127.0.0.1', { method: 'POST', body: JSON.stringify({ ...binding, ...body }) }) });
			const text = await response.text();
			if (route === 'checkpoint') checkpointResponseBytes += text.length;
			expect(response.status, text).toBe(200);
			return JSON.parse(text);
		};
		let checkpointResponseBytes = 0;
		const usage: Record<string, number> = {};
		const measure = async (label: string, work: () => Promise<unknown>) => {
			const before = sent;
			await work();
			usage[label] = (usage[label] ?? 0) + sent - before;
		};
		let workerCursor = 0;
		const event = (event_type: string, data: object) => ({ event_type, data, worker_cursor: ++workerCursor });

		let version = 0;
		for (let index = 1; index <= CHECKPOINTS; index += 1) {
			const state = { evidence: 'e'.repeat(Math.round((FINAL_CHECKPOINT_BYTES * index) / CHECKPOINTS)) };
			await measure('checkpoints', async () => {
				version = (await post('checkpoint', { version, state })).version;
			});
		}
		for (let index = 1; index <= SOURCES; index += 1) {
			const source = { id: `source-${index}`, url: `https://example.test/${index}`, title: `Source ${index}`,
				snippet: 's'.repeat(1500) };
			await measure('activity', () => post('callback', { events: [
				event('agent.tool.progress', { id: `tool-${index}`, name: 'web_extract', status: 'completed' }),
				event('agent.source.read', { source })
			] }));
		}
		const words = 'Officials confirmed the figure on Tuesday morning. ';
		for (let index = 0; index < TEXT_BATCHES; index += 1) {
			await measure('text', () => post('callback', { events: [event('response.output_text.delta', { delta: words })] }));
		}
		for (let index = 0; index < LEASE_RENEWALS; index += 1) await measure('renewals', () => post('renew', {}));

		const { agentSubscriptionResponse } = await import('../agent-subscription');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const reader = (await agentSubscriptionResponse({ request: new Request('http://127.0.0.1'), accountId,
				runId: run.id, afterCursor: workerCursor })).body!.getReader();
			await reader.read();
			await measure('idle polls', async () => {
				for (let index = 0; index < POLLS; index += 1) {
					await vi.advanceTimersByTimeAsync(500);
					await new Promise((resolve) => setImmediate(resolve));
					while (vi.getTimerCount() === 0) await new Promise((resolve) => setImmediate(resolve));
				}
			});
			await reader.cancel();
		} finally {
			vi.useRealTimers();
		}

		const answer = words.repeat(TEXT_BATCHES).trim();
		const streamed = (await runs.getAgentRun(accountId, run.id))!;
		expect(streamed.answerText.trim() === answer).toBe(true);
		expect(JSON.parse(streamed.sourcesJson)).toHaveLength(SOURCES);
		await measure('completion', () => post('callback', { events: [
			event('agent.answer.replace', { content: answer }), event('response.completed', {})
		] }));
		const saved = (await runs.getAgentRun(accountId, run.id))!;
		expect(saved.state).toBe('complete');
		expect(saved.answerText === answer).toBe(true);
		expect(JSON.parse(saved.sourcesJson)).toHaveLength(SOURCES);

		const total = Object.values(usage).reduce((sum, bytes) => sum + bytes, 0);
		console.info('database egress (KB)', Object.fromEntries(
			Object.entries({ ...usage, total, 'checkpoint replies to the worker': checkpointResponseBytes }).map(([label, bytes]) => [label, Math.round(bytes / KB)])
		));
		// Roughly three times the measured use. Reading the run input or the saved
		// checkpoint on every callback again would exceed these many times over.
		expect(usage.checkpoints).toBeLessThan(75 * KB);
		expect(usage.text).toBeLessThan(1500 * KB);
		expect(usage['idle polls']).toBeLessThan(150 * KB);
		expect(total).toBeLessThan(3 * KB * KB);
		expect(checkpointResponseBytes).toBeLessThan(5 * KB);
	}, 60_000);

	it('keeps trace validation identical when Postgres trims the run input', async () => {
		const { createConversation, addMessage } = await import('./conversations');
		const { validateDurableTraceBinding } = await import('../durable-run-telemetry');
		const conversation = await createConversation(accountId);
		const inputs = [
			{ trace_id: 'trace_12345678', messages: ['"trace_id":"trace_99999999"'] },
			{ trace_id: 'trace_12345678', messages: ['nul \u0000 and lone surrogate \ud800'] },
			{ messages: [{ trace_id: 'trace_12345678' }] },
			{ trace_id: null }, { trace_id: 7 }, { trace_id: '' }, {}
		].map((value) => JSON.stringify(value)).concat('[]', 'null', 'not json');
		const assistant = await addMessage({ conversationId: conversation.id, role: 'assistant', content: '', partial: true });
		const { run } = await runs.createOrGetAgentRun({
			accountId, orgId: conversation.orgId, conversationId: conversation.id, userMessageId: null,
			assistantMessageId: assistant.id, idempotencyKey: conversation.id, tenantKey: 'tenant',
			sessionId: 'session', inputJson: '{}'
		});
		// Hold a lease so recovery tests sharing this database cannot claim the run.
		await runs.claimAgentRunLease(accountId, run.id, 'worker');
		for (const inputJson of inputs) {
			await sql`UPDATE agent_runs SET input_json = ${inputJson} WHERE id = ${run.id}`;
			const binding = (await runs.getAgentRunBinding(accountId, run.id))!;
			expect(binding.tenantKey).toBe('tenant');
			for (const supplied of [undefined, 'trace_12345678', 'trace_87654321']) {
				expect(validateDurableTraceBinding(binding.traceInputJson, supplied), inputJson)
					.toEqual(validateDurableTraceBinding(inputJson, supplied));
			}
			expect(await runs.getAgentRunBinding('another-account', run.id)).toBeNull();
		}
	}, 60_000);
});
