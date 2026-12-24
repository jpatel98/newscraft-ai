import { readSSE } from '$lib/utils/sse-client';
import {
	StreamEventState,
	type PersistedSource,
	type StreamPlanUpdate,
	type StreamDecisionUpdate,
	type StreamToolUpdate
} from '$lib/utils/stream-events';
import type { ChatCommand, MessageContent } from '$lib/types';
import type { CitationRecord } from '@newscraft/shared';
import type { ArtifactSummary } from '$lib/types/artifacts';

export const CHAT_STREAM_FAILURE_MESSAGE =
	"I couldn't start that reply. Your message is still here. Try again.";

export class ChatStreamError extends Error {
	public readonly publicMessage: string;
	public readonly diagnosticMessage: string;
	public readonly retryable = true;
	/** The app refused on purpose (a usage limit): show why instead of reconnecting. */
	public readonly refused: boolean;

	constructor(diagnosticMessage: string, options?: { cause?: unknown; publicMessage?: string; refused?: boolean }) {
		super(options?.publicMessage ?? CHAT_STREAM_FAILURE_MESSAGE, { cause: options?.cause });
		this.name = 'ChatStreamError';
		this.publicMessage = options?.publicMessage ?? CHAT_STREAM_FAILURE_MESSAGE;
		this.diagnosticMessage = diagnosticMessage;
		this.refused = options?.refused ?? false;
	}
}

export function streamFailureMessage(error: unknown): string {
	return error instanceof ChatStreamError ? error.publicMessage : CHAT_STREAM_FAILURE_MESSAGE;
}

export function streamFailureDiagnostic(error: unknown): string {
	if (error instanceof ChatStreamError) return error.diagnosticMessage;
	if (error instanceof Error) return `${error.name}: ${error.message}`;
	return String(error);
}

export function shouldReconnectDurableRun(error: unknown): boolean {
	if (error instanceof ChatStreamError && error.refused) return false;
	const diagnostic = streamFailureDiagnostic(error);
	if (/durable run failed|stream event failed/i.test(diagnostic)) return false;
	if (/stream 4\d\d\b/i.test(diagnostic) && !/stream 408\b|stream 429\b/i.test(diagnostic)) {
		return false;
	}
	return /ended before|subscription read failed|stream read failed|stream fetch failed|failed to fetch|networkerror|stream 5\d\d\b|stream 408\b|stream 429\b/i.test(
		diagnostic
	);
}

function isAbortError(error: unknown): boolean {
	return (error as { name?: string } | null)?.name === 'AbortError';
}

/** The app's own limit message. A 429 from anything in between has no such body. */
function limitMessage(status: number, body: string): string | null {
	if (status !== 429) return null;
	try {
		const message = (JSON.parse(body) as { message?: unknown }).message;
		return typeof message === 'string' && message.trim() ? message.trim() : null;
	} catch {
		return null;
	}
}

function toDiagnostic(error: unknown): string {
	if (error instanceof Error) return `${error.name}: ${error.message}`;
	return String(error);
}

export interface StreamArgs {
	conversation_id?: string;
	content?: MessageContent;
	retry?: boolean;
	regenerate?: boolean;
	resume?: boolean;
	message_id?: string;
	command?: ChatCommand;
	document_ids?: string[];
	output_action?:
		| 'producer_brief'
		| 'thirty_second_script'
		| 'interview_questions'
		| 'copy_with_citations'
		| 'rundown_line'
		| 'tease';
	source_message_id?: string;
	idempotency_key?: string;
}

export interface DurableRunSnapshot {
	run_id: string;
	conversation_id: string;
	assistant_message_id: string;
	cursor: number;
	status: string;
	state: string;
	answerText: string;
	sources: PersistedSource[];
	citations: CitationRecord[];
	tools: StreamToolUpdate[];
	plan?: StreamPlanUpdate | null;
	decisions?: StreamDecisionUpdate[];
	errorMessage: string | null;
}

export interface StreamCallbacks {
	onDelta: (piece: string) => void;
	onReplace?: (content: string) => void;
	onMeta?: (meta: { conversation_id: string; run_id?: string; trace_id?: string }) => void;
	onRunSnapshot?: (snapshot: DurableRunSnapshot) => void;
	onRunState?: (state: string, errorMessage?: string | null) => void;
	onRunCursor?: (cursor: number) => void;
	onToolProgress?: (t: {
		id: string;
		name: string;
		emoji?: string;
		status?: string;
		detail?: string;
		url?: string;
		title?: string;
		arguments?: unknown;
		result?: unknown;
		transcript?: string;
	}) => void;
	onToolDone?: (id: string, tool?: StreamToolUpdate) => void;
	onSource?: (source: PersistedSource) => void;
	onCitations?: (citations: CitationRecord[]) => void;
	onArtifactReady?: (artifact: ArtifactSummary) => void;
	onPlan?: (plan: StreamPlanUpdate) => void;
	onDecision?: (decision: StreamDecisionUpdate) => void;
	onTitle?: (title: string) => void;
	onPartial?: () => void;
	signal?: AbortSignal;
}

async function consumeDurableResponse(response: Response, cb: StreamCallbacks): Promise<void> {
	if (!response.ok) {
		const body = await response.text().catch(() => '');
		const refusal = limitMessage(response.status, body);
		throw new ChatStreamError(
			`stream ${response.status}: ${body || response.statusText}`,
			refusal ? { publicMessage: refusal, refused: true } : undefined
		);
	}
	if (!response.body) throw new ChatStreamError('stream response body missing');

	const streamState = new StreamEventState();
	let completed = false;
	let failureMessage: string | null = null;
	let snapshotCursor = -1;
	for await (const ev of readSSE(response.body)) {
		if (ev.event === 'agent.meta') {
			try {
				cb.onMeta?.(JSON.parse(ev.data) as { conversation_id: string; run_id?: string });
			} catch {
				/* ignore malformed metadata */
			}
			continue;
		}
		if (ev.event === 'run.snapshot') {
			try {
				const snapshot = JSON.parse(ev.data) as DurableRunSnapshot;
				if (Number.isSafeInteger(snapshot.cursor) && snapshot.cursor < snapshotCursor) continue;
				if (Number.isSafeInteger(snapshot.cursor)) snapshotCursor = Math.max(snapshotCursor, snapshot.cursor);
				const terminalState = snapshot.status || snapshot.state;
				if (['cancelled', 'failed', 'complete'].includes(terminalState)) completed = true;
				if (terminalState === 'failed') {
					failureMessage = snapshot.errorMessage || 'durable agent run failed';
				}
				cb.onRunSnapshot?.(snapshot);
				if (snapshot.answerText) streamState.apply('agent.answer.replace', JSON.stringify({ content: snapshot.answerText }));
				streamState.apply('agent.citations', JSON.stringify({ citations: snapshot.citations }));
				// Activity is also included in snapshots so a nonzero-cursor reconnect
				// restores the plan and brief explanations emitted before disconnect.
				if (snapshot.plan) {
					for (const update of streamState.apply('agent.plan', JSON.stringify(snapshot.plan)))
						if (update.plan) cb.onPlan?.(update.plan);
				}
				for (const decision of snapshot.decisions ?? []) {
					for (const update of streamState.apply('agent.decision', JSON.stringify(decision)))
						if (update.decision) cb.onDecision?.(update.decision);
				}
				cb.onRunState?.(terminalState, snapshot.errorMessage);
			} catch {
				/* ignore malformed snapshots */
			}
			continue;
		}
		const eventCursor = ev.id === undefined ? undefined : Number(ev.id);
		// Run snapshots carry the answer/tool/source projection, but artifacts are
		// deliberately kept as event-backed records so the live card can be
		// hydrated without making the snapshot unbounded.  Replays therefore must
		// still deliver artifact.ready even when its persisted cursor is covered by
		// the snapshot.  The page dedupes cards by family id, so this is safe on a
		// reconnect and prevents a ready artifact from disappearing after the
		// initial snapshot has advanced past its event.
		if (
			typeof eventCursor === 'number' &&
			Number.isSafeInteger(eventCursor) &&
			eventCursor <= snapshotCursor &&
			ev.event !== 'artifact.ready'
		) continue;
		// A replayed artifact event may be older than the snapshot cursor. Deliver
		// its card, but never move the resume cursor backwards.
		if (typeof eventCursor === 'number' && Number.isSafeInteger(eventCursor) && eventCursor > snapshotCursor) {
			snapshotCursor = eventCursor;
			cb.onRunCursor?.(eventCursor);
		}
		if (ev.event === 'run.cancel_requested') cb.onRunState?.('cancel_requested');
		if (ev.event === 'run.cancelled' || ev.event === 'cancelled') {
			completed = true;
			cb.onRunState?.('cancelled');
		}
		if (ev.event === 'run.failed') {
			completed = true;
			failureMessage = 'durable agent run failed';
			try {
				const payload = JSON.parse(ev.data) as { message?: unknown; error?: { message?: unknown } };
				const message = payload.message ?? payload.error?.message;
				if (typeof message === 'string' && message.trim()) failureMessage = message;
			} catch {}
		}
		if (ev.event === 'run.failed' || ev.event === 'response.failed') cb.onRunState?.('failed');
		if (ev.event === 'response.completed' || ev.event === 'run.complete' || ev.event === 'run.finished') {
			completed = true;
			cb.onRunState?.('complete');
		}
		for (const update of streamState.apply(ev.event, ev.data)) {
			if (update.done || update.partial) completed = true;
			if (update.partial) cb.onPartial?.();
			if (update.title) cb.onTitle?.(update.title);
			if (update.replace !== undefined) cb.onReplace?.(update.replace);
			if (update.delta) cb.onDelta(update.delta);
			if (update.source) cb.onSource?.(update.source);
			if (update.citations) cb.onCitations?.(update.citations);
			if (update.artifact) cb.onArtifactReady?.(update.artifact);
			if (update.plan) cb.onPlan?.(update.plan);
			if (update.decision) cb.onDecision?.(update.decision);
			if (update.tool) {
				if (update.tool.done) cb.onToolDone?.(update.tool.id, update.tool);
				else cb.onToolProgress?.(update.tool);
			}
			if (update.failed) throw new ChatStreamError(`stream event failed: ${update.failed}`);
		}
	}
	if (failureMessage && !cb.signal?.aborted) {
		throw new ChatStreamError(`durable run failed: ${failureMessage}`);
	}
	if (!completed && !cb.signal?.aborted) {
		throw new ChatStreamError('stream ended before a completed response was received');
	}
}

export async function streamChat(args: StreamArgs, cb: StreamCallbacks): Promise<void> {
	let response: Response;
	try {
		try {
			response = await fetch('/api/chat/runs', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(args),
				signal: cb.signal
			});
		} catch (error) {
			if (isAbortError(error)) throw error;
			throw new ChatStreamError(`stream fetch failed: ${toDiagnostic(error)}`, { cause: error });
		}
		await consumeDurableResponse(response, cb);
	} catch (error) {
		if (isAbortError(error) || error instanceof ChatStreamError) throw error;
		throw new ChatStreamError(`stream read failed: ${toDiagnostic(error)}`, { cause: error });
	}
}

export async function subscribeDurableRun(
	runId: string,
	cursor: number,
	cb: StreamCallbacks
): Promise<void> {
	let response: Response;
	try {
		response = await fetch(`/api/chat/runs/${encodeURIComponent(runId)}?cursor=${cursor}`, {
			headers: {
				accept: 'text/event-stream',
				'last-event-id': String(cursor)
			},
			signal: cb.signal
		});
		await consumeDurableResponse(response, cb);
	} catch (error) {
		if (isAbortError(error) || error instanceof ChatStreamError) throw error;
		throw new ChatStreamError(`subscription read failed: ${toDiagnostic(error)}`, { cause: error });
	}
}
