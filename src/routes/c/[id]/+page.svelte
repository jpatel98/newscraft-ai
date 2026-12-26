<script lang="ts">
	import Composer from '$lib/components/Composer.svelte';
	import type { ArtifactDraft } from '$lib/components/artifact-draft';
	import ArtifactCanvasLoader from '$lib/components/ArtifactCanvasLoader.svelte';
	import NewsroomArtifactPaneLoader from '$lib/components/NewsroomArtifactPaneLoader.svelte';
	import StoryLedgerPane from '$lib/components/StoryLedgerPane.svelte';
	import type { CopyFormat } from '$lib/utils/ledger-copy';
	import ChevronUp from 'lucide-svelte/icons/chevron-up';
	import Thread from '$lib/components/Thread.svelte';
	import { artifactPaneMode } from '$lib/components/artifact-layout';
	import { stripLedgerForDisplay } from '$lib/utils/story-ledger';
	import { ledgerMeter, type StoryClaimReviewInput, type StoryLedgerChangeView, type StoryLedgerClaimView } from '$lib/utils/story-ledger-view';
	import { mergeToolMetadata, parseToolMetadata } from '$lib/utils/tool-metadata';
	import { isSmallTalk, type CitationRecord } from '@newscraft/shared';
	import type {
		PersistedSource,
		StreamPlanUpdate,
		StreamDecisionUpdate,
		StreamToolCall,
		StreamToolUpdate
	} from '$lib/utils/stream-events';
	import type { ChatCommand, ChatMessage, MessageContent } from '$lib/types';
	import { contentText } from '$lib/types';
	import { invalidate, invalidateAll, replaceState } from '$app/navigation';
	import { chat } from '$lib/stores/chat.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { formatThreadUpdated } from '$lib/utils/time';
	import { persistedThreadMessages, type PersistedThreadMessage } from '$lib/utils/thread-messages';
	import { parseSlashCommand } from '$lib/utils/slash';
	import {
		shouldReconnectDurableRun,
		streamFailureMessage,
		type StreamArgs
	} from '$lib/client/stream';
	import { subscribeDurableRun, type DurableRunSnapshot } from '$lib/client/stream';
	import {
		ConversationDocumentError,
		deleteConversationDocument,
		documentsCapabilityEnabled,
		uploadConversationPdf
	} from '$lib/client/documents';
	import type {
		AnswerUseAction,
		ComposerDocumentAttachment,
		DocumentUploadControls
	} from '$lib/components/journalist-ui';
	import { activeHTMLElement, focusDialog, restoreFocus, trapTabKey } from '$lib/utils/focus';
	import { selectConversationDisplayTitle } from '$lib/utils/conversation-title-display';
	import { SerialTaskQueue } from '$lib/utils/serial-task-queue';
	import {
		ArtifactDetailCache,
		ArtifactRequestGate,
		type ArtifactDetailCacheKey
	} from '$lib/client/artifact-detail-cache';
	import {
		compareCursor,
		cursorOf as historyCursorOf,
		deriveHistoryGaps,
		MESSAGE_ID_BATCH_SIZE,
		initialTailSegment,
		mergeMessageRowsAtRevision,
		mergeTailRefresh,
		mergeSegments,
		reconcileMessageBatch,
		segmentsForExactMessages,
		segmentForMessages,
		type HistoryCursor,
		type HistoryGap,
		type HistoryPageMeta,
		type HistorySegment,
		type HistoryMessage
	} from '$lib/client/message-history';
	import {
		needsAutomaticConversationTitle,
		requestAutomaticConversationTitle
	} from '$lib/client/conversation-title';
import X from 'lucide-svelte/icons/x';
import Send from 'lucide-svelte/icons/send-horizontal';
import Folder from 'lucide-svelte/icons/folder';
import MoreHorizontal from 'lucide-svelte/icons/more-horizontal';
import ListChecks from 'lucide-svelte/icons/list-checks';
import type { ArtifactDetail, ArtifactSummary } from '$lib/types/artifacts';

	type ThreadMessage = PersistedThreadMessage & { createdAt: number };
	type RunStreamArgs = StreamArgs & { conversation_id: string };
	type FailedSend = { args: RunStreamArgs };
	type DurableRunData = {
		id: string;
		conversationId: string;
		assistantMessageId: string;
		cursor: number;
		status: string;
		answerText: string;
		sources: PersistedSource[];
		citations: CitationRecord[];
		tools: StreamToolCall[];
		errorMessage: string | null;
	};

	const ANSWER_ACTION_REQUESTS: Record<AnswerUseAction, string> = {
		producer_brief: 'Create a producer brief from this answer.',
		thirty_second_script: 'Write a 30-second OC/VO from this answer.',
		interview_questions: 'Draft interview questions from this answer.',
		copy_with_citations: 'Turn this answer into clean copy with citations.',
		rundown_line: 'Write a rundown line from this answer.',
		tease: 'Write a tease from this answer.'
	};

	let { data } = $props();

	// Per-stream overlay items keyed by their tmp ids. Each runStream pushes
	// its own user + assistant pair and removes them after invalidateAll picks
	// the persisted versions up. Using append-and-filter (not replace) so
	// concurrent or back-to-back runs don't trample each other.
	let overlay = $state<ThreadMessage[]>([]);
	let feedbackOpen = $state(false);
	let feedbackComment = $state('');
	let feedbackSaving = $state(false);
	let feedbackStatus = $state<string | null>(null);
	let feedbackError = $state<string | null>(null);
	let failedRetry = $state<FailedSend | null>(null);
	let failureHiddenIds = $state<Set<string>>(new Set());
	let feedbackDialog = $state<HTMLDivElement | null>(null);
	let feedbackTextarea = $state<HTMLTextAreaElement | null>(null);
	let feedbackOpener = $state<HTMLElement | null>(null);
	let documentsEnabled = $state(false);
	let documentAttachments = $state<ComposerDocumentAttachment[]>([]);
	let wasFeedbackOpen = false;
	// Persisted message ids that are currently being shadowed by an overlay
	// stream (resume). Hides the partial row while we re-stream into it; on
	// invalidateAll the partial flag flips and the row reappears finalized.
	let hiddenIds = $state<Set<string>>(new Set());
	let artifactOpen = $state(false);
	// The Story ledger pane shares the artifact pane's side/overlay slot; only one is open.
	let storyOpen = $state(false);
	let storyClaims = $state<StoryLedgerClaimView[]>([]);
	// Ledger events since this person last looked at this chat's ledger (kept per browser).
	let storyChanges = $state<StoryLedgerChangeView[]>([]);
	let storyLastSeq = 0;
	let storyLoading = $state(false);
	let storyError = $state<string | null>(null);
	let storyRequestSeq = 0;
	const storyOpenChecks = $derived(storyClaims.filter((claim) => claim.needs_check).length);
	const storyMeter = $derived(ledgerMeter(storyClaims));
	const storyButtonLabel = $derived(
		!storyClaims.length
			? 'Story, no facts yet'
			: storyOpenChecks > 0
				? `Story, ${storyOpenChecks} to check`
				: `Story, ${storyClaims.length} fact${storyClaims.length === 1 ? '' : 's'}, all checked`
	);
	// Header folder menu. A move saves in place, so the chat stays open; the
	// override shows the new folder until the next page load agrees.
	type HeaderFolder = { id: string; name: string };
	const folders = $derived((data.folders ?? []) as HeaderFolder[]);
	let folderMenuOpen = $state(false);
	let folderBusy = $state(false);
	let folderError = $state<string | null>(null);
	let creatingFolder = $state(false);
	let newFolderName = $state('');
	let folderOverride = $state<{ conversationId: string; folder: HeaderFolder | null } | null>(null);
	const currentFolder = $derived(
		folderOverride?.conversationId === data.conversation.id
			? folderOverride.folder
			: ((data.project ?? null) as HeaderFolder | null)
	);
	let viewportWidth = $state(0);
	const artifactMode = $derived(artifactPaneMode(viewportWidth));
	// Matches the 760px phone breakpoint in components.css.
	const isPhone = $derived(viewportWidth > 0 && viewportWidth <= 760);
	let activeArtifact = $state<ArtifactDraft | null>(null);
	let activeCanvasArtifact = $state<ArtifactDetail | null>(null);
	let activeArtifactSummary = $state<ArtifactSummary | null>(null);
	const artifactDetailCache = new ArtifactDetailCache();
	const artifactRequestGate = new ArtifactRequestGate();
	/** Tries, about 8 seconds in all, before a message that never started a run is given back. */
	const MAX_START_ATTEMPTS = 5;
	let activeRunId = $state<string | null>(null);
	let activeRunCursor = $state(0);
	let activeRunStatus = $state<string | null>(null);
	let activeConversationId = untrack(() => data.conversation.id);
	let automaticTitleRequestedFor: string | null = null;
	let automaticTitle = $state<string | null>(null);
	let conversationGeneration = 0;
	let historyMessages = $state<ThreadMessage[]>(
		untrack(() => [...(data.messages as ThreadMessage[])])
	);
	let historyMeta = $state<HistoryPageMeta>(
		untrack(() => ({
			pageSize: data.history.pageSize,
			totalCount: data.history.totalCount,
			hasOlder: data.history.hasOlder,
			hasNewer: data.history.hasNewer,
			olderCursor: data.history.olderCursor,
			newerCursor: data.history.newestCursor
		}))
	);
	let historySegments = $state<HistorySegment[]>([]);
	let historyLoading = $state(false);
	let historyError = $state<string | null>(null);
	let historyErrorGap = $state<HistoryGap | null>(null);
	let historyTargetStatus = $state<string | null>(null);
	let historyMutationVersion = $state(0);
	let historyMutationKind = $state<'prepend' | 'merge'>('merge');
	let historyTombstones = $state<Set<string>>(new Set());
	let historyAbortControllers = new Set<AbortController>();
	let historyRequestGeneration = 0;
	let historyMutationToken = 0;
	let historyRevisionSequence = 0;
	let historyRowRevisions = new Map<string, number>();
	let historyInitialized = false;
	let lastPageMessagesRef: unknown = null;
	let olderRequestActive = false;
	let gapRequests = $state<Set<string>>(new Set());
	let historyErrorTarget = $state<string | null>(null);

	const initialSegment = untrack(() => initialTailSegment(historyMessages, historyMeta.hasOlder));
	if (initialSegment) historySegments = [initialSegment];
	historyRowRevisions = new Map(untrack(() => historyMessages.map((message) => [message.id, 0])));

	const persisted = $derived(persistedThreadMessages(historyMessages, hiddenIds));
	const messages = $derived([...persisted, ...overlay]);
	const storyCitations = $derived.by(() => {
		const records: CitationRecord[] = [];
		for (const message of messages) {
			if (message.role !== 'assistant' || !message.toolCalls) continue;
			records.push(...parseToolMetadata(message.toolCalls).citations);
		}
		if (chat.activityConversationId === data.conversation.id) records.push(...chat.citations);
		return mergeToolMetadata(null, [], [], records).citations;
	});
	const historyGaps = $derived(deriveHistoryGaps(historySegments));
	const sidebarConversationTitle = $derived(
		data.conversations.find((conversation) => conversation.id === data.conversation.id)?.title
	);
	const conversationTitle = $derived(
		selectConversationDisplayTitle(data.conversation.title, sidebarConversationTitle, automaticTitle)
	);

	const topic = $derived.by(() => {
		const n = Math.max(messages.length, historyMeta.totalCount ?? 0);
		if (n === 0) return '0 messages';
		return `${n} message${n === 1 ? '' : 's'} · Updated ${formatThreadUpdated(
			data.conversation.updatedAt
		)}`;
	});

	$effect(() => {
		const reversed = [...persisted].reverse();
		const lastUser = data.actionSummary.latestUser ?? reversed.find((m) => m.role === 'user');
		chat.lastUserContent = lastUser ? contentText(lastUser.content) : null;
		return () => {
			chat.lastUserContent = null;
		};
	});

	const streamQueue = new SerialTaskQueue();

	function clearFailureOverlays() {
		overlay = overlay.filter((m) => !m.failure && m.durableState !== 'failed');
		if (failureHiddenIds.size) {
			const next = new Set(hiddenIds);
			for (const id of failureHiddenIds) next.delete(id);
			hiddenIds = next;
			failureHiddenIds = new Set();
		}
	}

	type HistoryResponse = {
		mode: 'latest' | 'older' | 'range' | 'around' | 'ids';
		messages: ThreadMessage[];
		pageSize: number;
		totalCount?: number;
		hasOlder: boolean;
		hasNewer: boolean;
		olderCursor?: HistoryCursor | null;
		newerCursor?: HistoryCursor | null;
		gapBefore?: boolean;
		gapAfter?: boolean;
		hasMore?: boolean;
		nextAfter?: HistoryCursor | null;
		targetId?: string;
	};
	type HistoryFetch = { result: HistoryResponse; revision: number };

	class HistoryRequestError extends Error {
		readonly status: number;
		constructor(status: number) {
			super(`history ${status}`);
			this.name = 'HistoryRequestError';
			this.status = status;
		}
	}

	function encodeHistoryCursor(cursor: HistoryCursor): string {
		return btoa(JSON.stringify(cursor)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	}

	function historyUrl(params: Record<string, string | number | undefined>): string {
		const search = new URLSearchParams();
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined) search.set(key, String(value));
		}
		const query = search.toString();
		return `/api/conversations/${encodeURIComponent(data.conversation.id)}/messages${query ? `?${query}` : ''}`;
	}

	function currentHashMessageId(): string | null {
		if (typeof location === 'undefined') return null;
		const match = location.hash.match(/^#m=(.+)$/);
		if (!match) return null;
		try {
			return decodeURIComponent(match[1]);
		} catch {
			return null;
		}
	}

	function clearTargetHash(targetId: string): void {
		if (typeof location === 'undefined' || currentHashMessageId() !== targetId) return;
		replaceState(location.pathname + location.search, {});
	}

	async function requestHistory(path: string): Promise<HistoryFetch> {
		const controller = new AbortController();
		const revision = ++historyRevisionSequence;
		historyAbortControllers.add(controller);
		try {
			const response = await fetch(path, { signal: controller.signal, headers: { accept: 'application/json' } });
			if (!response.ok) throw new HistoryRequestError(response.status);
			return { result: (await response.json()) as HistoryResponse, revision };
		} finally {
			historyAbortControllers.delete(controller);
		}
	}

	function historyRequestIsCurrent(generation: number, epoch: number, mutation: number): boolean {
		return (
			generation === conversationGeneration &&
			epoch === historyRequestGeneration &&
			mutation === historyMutationToken &&
			data.conversation.id === activeConversationId
		);
	}

	function rebaseHistorySegments(rows: ThreadMessage[]) {
		const rebased = historySegments
			.map((segment) => {
				const inSegment = rows.filter((message) => {
					const cursor = historyCursorOf(message);
					return compareCursor(cursor, segment.start) >= 0 && compareCursor(cursor, segment.end) <= 0;
				});
				return segmentForMessages(segment.id, inSegment, segment.hasBefore, segment.hasAfter);
			})
			.filter((segment): segment is HistorySegment => segment !== null);
		historySegments = mergeSegments(rebased);
	}

	function refreshTailSegment(pageMessages: ThreadMessage[], hasOlder: boolean) {
		historySegments = mergeTailRefresh(
			historySegments,
			pageMessages as HistoryMessage[],
			hasOlder
		);
	}

	function markHistoryMutation(ids: string[] = []) {
		historyMutationToken += 1;
		historyRequestGeneration += 1;
		if (ids.length) {
			const revision = ++historyRevisionSequence;
			const next = new Set(historyTombstones);
			const nextRevisions = new Map(historyRowRevisions);
			for (const id of ids) next.add(id);
			for (const id of ids) nextRevisions.set(id, revision);
			historyTombstones = next;
			historyRowRevisions = nextRevisions;
			historyMessages = historyMessages.filter((message) => !next.has(message.id));
			rebaseHistorySegments(historyMessages);
		}
	}

	async function loadMessageIds(ids: string[]): Promise<void> {
		const wanted = [...new Set(ids.filter(Boolean))];
		if (wanted.length === 0) return;
		const generation = conversationGeneration;
		const epoch = historyRequestGeneration;
		const mutation = historyMutationToken;
		try {
			for (let offset = 0; offset < wanted.length; offset += MESSAGE_ID_BATCH_SIZE) {
				const batch = wanted.slice(offset, offset + MESSAGE_ID_BATCH_SIZE);
				const { result, revision } = await requestHistory(historyUrl({ ids: batch.join(',') }));
				if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
				if (result.messages.length) {
					const merged = mergeMessageRowsAtRevision(
						historyMessages as HistoryMessage[],
						result.messages as HistoryMessage[],
						historyTombstones,
						historyRowRevisions,
						revision
					);
					historyMessages = merged.messages as ThreadMessage[];
					historyRowRevisions = merged.revisions;
					historyMutationKind = 'merge';
					historyMutationVersion += 1;
					rebaseHistorySegments(historyMessages);
					const segments = segmentsForExactMessages(merged.accepted);
					if (segments.length) historySegments = mergeSegments([...historySegments, ...segments]);
				}
			}
		} catch {
			/* Keep the loaded history intact when a reconciliation request fails. */
		}
	}

	async function reconcileLoadedIds(generation: number, epoch: number, mutation: number) {
		const wanted = [...new Set(historyMessages.map((message) => message.id))];
		const baselineRevisions = new Map(
			wanted.map((id) => [id, historyRowRevisions.get(id) ?? 0])
		);
		for (let offset = 0; offset < wanted.length; offset += MESSAGE_ID_BATCH_SIZE) {
			const batch = wanted.slice(offset, offset + MESSAGE_ID_BATCH_SIZE);
			try {
				const { result, revision } = await requestHistory(historyUrl({ ids: batch.join(',') }));
				if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
				const reconciled = reconcileMessageBatch(
					historyMessages as HistoryMessage[],
					result.messages as HistoryMessage[],
					batch,
					historyTombstones,
					historyRowRevisions,
					revision,
					baselineRevisions
				);
				historyMessages = reconciled.messages as ThreadMessage[];
				historyRowRevisions = reconciled.revisions;
				historyMutationKind = 'merge';
				historyMutationVersion += 1;
				rebaseHistorySegments(historyMessages);
			} catch {
				return;
			}
		}
		if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
	}

	async function loadOlder() {
		if (olderRequestActive || historyLoading) return;
		const firstSegment = historySegments[0] ?? initialTailSegment(historyMessages, historyMeta.hasOlder);
		if (!firstSegment?.hasBefore) return;
		olderRequestActive = true;
		historyLoading = true;
		historyError = null;
		historyErrorGap = null;
		const generation = conversationGeneration;
		const epoch = historyRequestGeneration;
		const mutation = historyMutationToken;
		try {
			const { result, revision } = await requestHistory(
				historyUrl({ before: encodeHistoryCursor(firstSegment.start), limit: historyMeta.pageSize })
			);
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			if (result.messages.length) {
				const merged = mergeMessageRowsAtRevision(
					historyMessages as HistoryMessage[],
					result.messages as HistoryMessage[],
					historyTombstones,
					historyRowRevisions,
					revision
				);
				historyMessages = merged.messages as ThreadMessage[];
				historyRowRevisions = merged.revisions;
				historyMutationKind = 'prepend';
				historyMutationVersion += 1;
				const segment = segmentForMessages(
					`older:${merged.accepted[0]?.id ?? result.messages[0].id}`,
					merged.accepted,
					result.gapBefore ?? result.hasOlder,
					result.gapAfter ?? false
				);
				if (segment) historySegments = mergeSegments([...historySegments, segment]);
				historyMeta = {
					...historyMeta,
					hasOlder: result.gapBefore ?? result.hasOlder,
					olderCursor: result.olderCursor ?? historyMeta.olderCursor
				};
			} else {
				historySegments = historySegments.map((segment, index) =>
					index === 0 ? { ...segment, hasBefore: false } : segment
				);
				historyMeta = { ...historyMeta, hasOlder: false };
			}
		} catch {
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			historyError = "Couldn't load older messages. Try again.";
			historyErrorGap = null;
		} finally {
			if (generation === conversationGeneration) {
				historyLoading = false;
				olderRequestActive = false;
			}
		}
	}

	function closeHistoryGap(gap: HistoryGap) {
		historySegments = historySegments.map((segment) => {
			if (compareCursor(segment.end, gap.after) === 0) return { ...segment, hasAfter: false };
			if (compareCursor(segment.start, gap.before) === 0) return { ...segment, hasBefore: false };
			return segment;
		});
	}

	async function loadGap(gap: HistoryGap) {
		if (gapRequests.has(gap.id)) return;
		gapRequests = new Set([...gapRequests, gap.id]);
		historyError = null;
		historyErrorGap = null;
		const generation = conversationGeneration;
		const epoch = historyRequestGeneration;
		const mutation = historyMutationToken;
		try {
			const { result, revision } = await requestHistory(
				historyUrl({
					after: encodeHistoryCursor(gap.after),
					before: encodeHistoryCursor(gap.before),
					limit: historyMeta.pageSize
				})
			);
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			if (result.messages.length) {
				const merged = mergeMessageRowsAtRevision(
					historyMessages as HistoryMessage[],
					result.messages as HistoryMessage[],
					historyTombstones,
					historyRowRevisions,
					revision
				);
				historyMessages = merged.messages as ThreadMessage[];
				historyRowRevisions = merged.revisions;
				historyMutationKind = 'merge';
				historyMutationVersion += 1;
				const segment = segmentForMessages(
					`gap:${gap.id}`,
					merged.accepted,
					false,
					result.hasMore === true
				);
				if (segment) historySegments = mergeSegments([...historySegments, segment]);
			} else if (!result.hasMore) {
				closeHistoryGap(gap);
			}
		} catch {
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			historyError = "Couldn't load the missing messages. Try again.";
			historyErrorGap = gap;
		} finally {
			gapRequests = new Set([...gapRequests].filter((id) => id !== gap.id));
		}
	}

	async function loadAroundTarget(targetId: string) {
		if (!targetId || historyMessages.some((message) => message.id === targetId)) {
			if (targetId) historyTargetStatus = null;
			return;
		}
		historyTargetStatus = null;
		historyError = null;
		historyErrorTarget = null;
		const generation = conversationGeneration;
		const epoch = historyRequestGeneration;
		const mutation = historyMutationToken;
		try {
			const { result, revision } = await requestHistory(historyUrl({ around: targetId, before_count: 25, after_count: 25 }));
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			if (!result.messages.some((message) => message.id === targetId)) {
				historyTargetStatus = 'That message is no longer available.';
				clearTargetHash(targetId);
				return;
			}
			const merged = mergeMessageRowsAtRevision(
				historyMessages as HistoryMessage[],
				result.messages as HistoryMessage[],
				historyTombstones,
				historyRowRevisions,
				revision
			);
			historyMessages = merged.messages as ThreadMessage[];
			historyRowRevisions = merged.revisions;
			historyMutationKind = 'merge';
			historyMutationVersion += 1;
			const segment = segmentForMessages(
				`target:${targetId}`,
				merged.accepted,
				result.gapBefore ?? result.hasOlder,
				result.gapAfter ?? result.hasNewer
			);
			if (segment) historySegments = mergeSegments([...historySegments, segment]);
			await tick();
			document.getElementById(`m-${targetId}`)?.scrollIntoView({ block: 'center' });
		} catch (cause) {
			if (!historyRequestIsCurrent(generation, epoch, mutation)) return;
			if (cause instanceof HistoryRequestError && cause.status === 404) {
				historyTargetStatus = 'That message is no longer available.';
				clearTargetHash(targetId);
				return;
			}
			historyError = "Couldn't load that message. Try again.";
			historyErrorTarget = targetId;
		}
	}

	function loadHashTarget(): void {
		const targetId = currentHashMessageId();
		if (targetId && !historyMessages.some((message) => message.id === targetId)) {
			void loadAroundTarget(targetId);
		}
	}

	function retryHistory(): Promise<void> {
		if (historyErrorTarget) {
			const targetId = historyErrorTarget;
			historyErrorTarget = null;
			return loadAroundTarget(targetId);
		}
		return historyErrorGap ? loadGap(historyErrorGap) : loadOlder();
	}

	function resetHistoryFromPageData() {
		historyMessages = [...(data.messages as ThreadMessage[])];
		historyMeta = {
			pageSize: data.history.pageSize,
			totalCount: data.history.totalCount,
			hasOlder: data.history.hasOlder,
			hasNewer: data.history.hasNewer,
			olderCursor: data.history.olderCursor,
			newerCursor: data.history.newestCursor
		};
		const tail = initialTailSegment(historyMessages, historyMeta.hasOlder, 'tail');
		historySegments = tail ? [tail] : [];
		historyTombstones = new Set();
		historyRowRevisions = new Map(historyMessages.map((message) => [message.id, 0]));
		historyError = null;
		historyErrorGap = null;
		historyTargetStatus = null;
		historyErrorTarget = null;
		gapRequests = new Set();
	}

	$effect(() => {
		const pageConversationId = data.conversation.id;
		const pageMessages = data.messages;
		if (pageConversationId !== activeConversationId) return;
		if (lastPageMessagesRef === null) {
			lastPageMessagesRef = pageMessages;
			historyInitialized = true;
			return;
		}
		if (pageMessages === lastPageMessagesRef) return;
		lastPageMessagesRef = pageMessages;
		historyRequestGeneration += 1;
		historyMeta = {
			...historyMeta,
			pageSize: data.history.pageSize,
			totalCount: data.history.totalCount,
			hasOlder: data.history.hasOlder,
			olderCursor: data.history.olderCursor,
			newerCursor: data.history.newestCursor
		};
		const pageRevision = ++historyRevisionSequence;
		const merged = mergeMessageRowsAtRevision(
			historyMessages as HistoryMessage[],
			pageMessages as HistoryMessage[],
			historyTombstones,
			historyRowRevisions,
			pageRevision
		);
		historyMessages = merged.messages as ThreadMessage[];
		historyRowRevisions = merged.revisions;
		historyMutationKind = 'merge';
		historyMutationVersion += 1;
		refreshTailSegment(pageMessages as ThreadMessage[], data.history.hasOlder);
		if (historyInitialized) {
			void reconcileLoadedIds(conversationGeneration, historyRequestGeneration, historyMutationToken);
		}
		historyInitialized = true;
	});

	async function requestFirstPromptTitle(conversationId: string) {
		if (
			automaticTitleRequestedFor === conversationId ||
			!needsAutomaticConversationTitle(data.conversation.title)
		) {
			return;
		}
		automaticTitleRequestedFor = conversationId;
		try {
			const title = await requestAutomaticConversationTitle(
				conversationId,
				data.conversation.title
			);
			if (!title || conversationId !== activeConversationId) return;
			// Keep the generated title local while this run is active. Reloading the
			// page here would merge the newly persisted turn with its optimistic
			// overlay and render both copies. The stream finalizer already reloads
			// the page after it removes the overlay.
			automaticTitle = title;
		} catch (err) {
			console.warn('NewsCraft automatic title request failed', err);
		}
	}

	async function executeStream(
		args: RunStreamArgs,
		artifact?: { action: AnswerUseAction; sourceMessageId: string },
		existingRun?: DurableRunData
	) {
		const conversationId = args.conversation_id;
		const controller = chat.startStream(args.conversation_id, {
			rewriting:
				Boolean(args.output_action) ||
				isSmallTalk((args.content ? contentText(args.content) : chat.lastUserContent) ?? '')
		});

		const requestArgs: RunStreamArgs = existingRun
			? args
			: {
					...args,
					idempotency_key:
						args.idempotency_key ||
						(typeof crypto !== 'undefined' && 'randomUUID' in crypto
							? crypto.randomUUID()
							: `browser-${Date.now()}-${Math.random().toString(36).slice(2)}`)
				};
		const isResume = requestArgs.resume === true && !!requestArgs.message_id;
		const isRetry = requestArgs.retry === true;
		const attachedRun = existingRun != null;
		const isRetryableSend = Boolean(
			(requestArgs.content || requestArgs.output_action) && !requestArgs.regenerate && !isResume
		);
		if (isRetryableSend) clearFailureOverlays();
		const resumingId = attachedRun
			? existingRun.assistantMessageId
			: isResume
				? (requestArgs.message_id as string)
				: null;

		const userMsg: ThreadMessage | null =
			attachedRun || requestArgs.regenerate || isRetry || isResume
				? null
				: {
						id: 'tmp-u-' + Math.random().toString(36).slice(2),
						role: 'user',
						content: requestArgs.content ?? '',
						partial: false,
						createdAt: Date.now()
					};

		// Resume: seed the overlay with the partial's existing content so
		// streaming visually continues from where it left off, and hide the
		// persisted row so we don't double-render it.
		const seedContent = attachedRun
			? existingRun.answerText
			: isResume
			? (() => {
					const src = historyMessages.find((m) => m.id === resumingId);
					if (!src) return '';
					return contentText(src.content);
				})()
			: '';
		let asstMsg: ThreadMessage = {
			id: 'tmp-a-' + Math.random().toString(36).slice(2),
			role: 'assistant',
			content: seedContent,
			partial: true,
			streaming: true,
			createdAt: Date.now()
		};
		let localRunId = existingRun?.id ?? null;
		let cancelRequested = false;
		let cancelAccepted = false;
		let cancelInFlight = false;
		let cancelRetryTimer: ReturnType<typeof setTimeout> | null = null;
		const updateAssistantOverlay = (patch: Partial<ThreadMessage>) => {
			asstMsg = { ...asstMsg, ...patch,
				...(typeof patch.content === 'string' ? { content: stripLedgerForDisplay(patch.content) } : {}) };
			overlay = overlay.map((message) => (message.id === asstMsg.id ? asstMsg : message));
		};
		const clearCancelRetry = () => {
			if (cancelRetryTimer) clearTimeout(cancelRetryTimer);
			cancelRetryTimer = null;
		};
		const submitDurableCancel = async () => {
			if (!cancelRequested || cancelAccepted || cancelInFlight || !localRunId) return;
			const runId = localRunId;
			cancelInFlight = true;
			try {
				const response = await fetch(`/api/chat/runs/${encodeURIComponent(runId)}/cancel`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' }
				});
				if (!response.ok) throw new Error(`cancel ${response.status}`);
				cancelAccepted = true;
			} catch {
				if (cancelRequested && localRunId === runId) {
					clearCancelRetry();
					cancelRetryTimer = setTimeout(() => void submitDurableCancel(), 1_000);
				}
			} finally {
				cancelInFlight = false;
			}
		};
		const durableCancelHandler = () => {
			cancelRequested = true;
			activeRunStatus = 'cancel_requested';
			updateAssistantOverlay({ durableState: 'cancel_requested' });
			void submitDurableCancel();
			return false;
		};
		chat.setCancelHandler(durableCancelHandler);
		let asstText = seedContent;
		let streamEstablished = false;
		let partialAnswer = false;
		let runCompleted = false;
		let reconnectAttempts = 0;
		activeRunId = existingRun?.id ?? null;
		activeRunCursor = existingRun?.cursor ?? 0;
		activeRunStatus = existingRun?.status ?? null;
		let keepFailureAssistant = false;
		let failureToRethrow: unknown = null;
		let durableFailureSeen = existingRun?.status === 'failed';
		let artifactCitations: CitationRecord[] = [];
		if (artifact) {
			activeArtifact = {
				...artifact,
				content: '',
				citations: [],
				status: 'generating'
			};
			artifactOpen = true;
			storyOpen = false;
		}
		const updateArtifact = (patch: Partial<ArtifactDraft>) => {
			if (
				!artifact ||
				activeArtifact?.action !== artifact.action ||
				activeArtifact.sourceMessageId !== artifact.sourceMessageId
			)
				return;
			activeArtifact = { ...activeArtifact, ...patch,
				...(typeof patch.content === 'string' ? { content: stripLedgerForDisplay(patch.content) } : {}) };
		};
		const noteStreamEstablished = () => {
			streamEstablished = true;
		};

		overlay = [...overlay, ...(userMsg ? [userMsg] : []), asstMsg];
		if (resumingId) {
			hiddenIds = new Set([...hiddenIds, resumingId]);
		}

		const run = (async () => {
			try {
				const { streamChat } = await import('$lib/client/stream');
				const callbacks = {
					signal: controller.signal,
					onMeta: (meta: { conversation_id: string; run_id?: string }) => {
						noteStreamEstablished();
						void requestFirstPromptTitle(meta.conversation_id);
						if (meta.run_id) {
							localRunId = meta.run_id;
							activeRunId = localRunId;
							if (cancelRequested) void submitDurableCancel();
						}
					},
					onRunCursor: (cursor: number) => {
						activeRunCursor = Math.max(activeRunCursor, cursor);
					},
					onRunSnapshot: (snapshot: DurableRunSnapshot) => {
						noteStreamEstablished();
						localRunId = snapshot.run_id;
						activeRunId = localRunId;
						activeRunCursor = snapshot.cursor;
						activeRunStatus = snapshot.status || snapshot.state;
						if (activeRunStatus === 'failed') durableFailureSeen = true;
						if (cancelRequested) void submitDurableCancel();
						updateAssistantOverlay({
							durableState: activeRunStatus,
							...(activeRunStatus === 'failed' ? { durableError: snapshot.errorMessage ?? null } : {})
						});
						if (snapshot.answerText !== asstText) {
							asstText = snapshot.answerText;
							updateAssistantOverlay({ content: stripLedgerForDisplay(asstText) });
						}
						if (snapshot.citations.length) {
							chat.setCitations(snapshot.citations);
							artifactCitations = snapshot.citations;
						}
						for (const source of snapshot.sources) {
							chat.pushSource({
								...source,
								domain: source.domain || source.url,
								updatedAt: Date.now()
							});
						}
						for (const tool of snapshot.tools) {
							if (tool.done || (tool.status && tool.status !== 'running')) chat.clearTool(tool.id, tool);
							else chat.pushTool(tool);
						}
					},
					onRunState: (state: string, errorMessage?: string | null) => {
						noteStreamEstablished();
						activeRunStatus = state;
						if (state === 'failed') durableFailureSeen = true;
						const terminal = state === 'complete' || state === 'cancelled' || state === 'failed';
						if (state === 'cancel_requested') cancelAccepted = true;
						if (terminal) {
							cancelRequested = false;
							clearCancelRetry();
						}
						updateAssistantOverlay({
							durableState: state,
							...(state === 'failed' && errorMessage !== undefined ? { durableError: errorMessage } : {}),
							...(terminal
								? { partial: state !== 'complete', streaming: false }
								: {})
						});
					},
					onDelta: (s: string) => {
						noteStreamEstablished();
						chat.noteAssistantOutput(s);
						asstText += s;
						updateAssistantOverlay({ content: stripLedgerForDisplay(asstText) });
						updateArtifact({ content: stripLedgerForDisplay(asstText) });
					},
				onReplace: (content: string) => {
						noteStreamEstablished();
						chat.noteAssistantOutput(content);
						asstText = content;
						updateAssistantOverlay({ content: stripLedgerForDisplay(asstText) });
						updateArtifact({ content: stripLedgerForDisplay(asstText) });
					},
				onToolProgress: (t: StreamToolUpdate) => {
						noteStreamEstablished();
						chat.pushTool(t);
					},
				onToolDone: (id: string, tool?: StreamToolUpdate) => {
						noteStreamEstablished();
						chat.clearTool(id, tool);
					},
				onSource: (source: PersistedSource) => {
						noteStreamEstablished();
						chat.pushSource({
							...source,
							domain: source.domain || source.url,
							updatedAt: Date.now()
						});
					},
				onCitations: (citations: CitationRecord[]) => {
						noteStreamEstablished();
						chat.setCitations(citations);
						artifactCitations = citations;
						updateArtifact({ citations });
					},
					onArtifactReady: (ready: ArtifactSummary) => {
						noteStreamEstablished();
						const existing = asstMsg.artifacts ?? [];
						updateAssistantOverlay({
							artifacts: [...existing.filter((item) => item.id !== ready.id), ready]
						});
					},
					onPlan: (plan: StreamPlanUpdate) => {
						noteStreamEstablished();
						chat.setPlan(plan);
					},
				onDecision: (decision: StreamDecisionUpdate) => {
					noteStreamEstablished();
					chat.pushDecision(decision);
				},
				onPartial: () => {
					noteStreamEstablished();
					partialAnswer = true;
				}
				};
				const connect = async () => {
					if (!attachedRun && !activeRunId) {
						await streamChat(requestArgs, callbacks);
					} else {
						await subscribeDurableRun(activeRunId as string, activeRunCursor, callbacks);
					}
					runCompleted = true;
				};
				while (!runCompleted) {
					try {
						await connect();
					} catch (cause) {
						if (controller.signal.aborted) throw cause;
						if (!shouldReconnectDurableRun(cause)) throw cause;
						reconnectAttempts += 1;
						// Nothing to reconnect to: the message never started a run, so
						// stop and hand the draft back instead of waiting forever.
						if (!activeRunId && reconnectAttempts >= MAX_START_ATTEMPTS) throw cause;
						activeRunStatus = 'reconnecting';
						updateAssistantOverlay({ durableState: 'reconnecting' });
						const reconnectDelay = Math.min(500 * 2 ** Math.min(reconnectAttempts - 1, 4), 5_000);
						await new Promise<void>((resolve) => setTimeout(resolve, reconnectDelay));
					}
				}
				if (isRetryableSend) failedRetry = null;
				updateAssistantOverlay({ partial: partialAnswer, streaming: false });
				updateArtifact({ content: asstText, citations: artifactCitations, status: 'ready' });
			} catch (e) {
				const aborted = (e as { name?: string })?.name === 'AbortError' || controller.signal.aborted;
				const wantsPartialAnswer = aborted && chat.abortIntent === 'partial';
				const durableFailure = durableFailureSeen || activeRunStatus === 'failed';
				updateAssistantOverlay({ partial: durableFailure, streaming: false });
				if (wantsPartialAnswer && asstText.trim() === seedContent.trim()) {
					const note =
						'I stopped the source run before the agent produced a usable answer. No partial answer was available yet.';
					asstText = seedContent ? `${seedContent}\n\n${note}` : note;
					updateAssistantOverlay({ content: asstText });
					try {
						await fetch(`/api/conversations/${conversationId}/assistant-note`, {
							method: 'POST',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({ content: note })
						});
					} catch {
						/* the local overlay still tells the user what happened */
					}
				} else if (!aborted) {
					if (!durableFailure) {
						const message = streamFailureMessage(e);
						asstText = asstText.trim() ? `${asstText}\n\n${message}` : message;
						updateAssistantOverlay({ content: asstText });
					}
					if (isRetryableSend) {
						updateAssistantOverlay({ failure: { retryable: true } });
						failedRetry = {
							args: {
								...requestArgs,
								document_ids: args.document_ids ? [...args.document_ids] : undefined
							}
						};
					}
					// A terminal failed snapshot is already the authoritative persisted
					// state. Keep its overlay through invalidateAll so a reconnect cannot
					// briefly render a successful-looking partial before the retry affordance.
					keepFailureAssistant = true;
					if (isRetryableSend && !streamEstablished) failureToRethrow = e;
				}
				if (artifact) updateArtifact({ content: asstText, citations: artifactCitations, status: 'error' });
			} finally {
					clearCancelRetry();
					chat.clearCancelHandler(durableCancelHandler);
					// Release the composer before any best-effort reload. A failed or
					// stalled invalidation must never strand the browser in active mode.
					if (chat.abort === controller) chat.endStream();
					try {
						await invalidateAll();
				} catch {
					/* ignore */
				}
				// New claims land when the run completes; keep the Story count and pane current.
				if (conversationId === activeConversationId) void refreshStoryLedger();
				// Drop only this run's items from the overlay (other runs may have
				// added their own).
				const ids = new Set([...(userMsg ? [userMsg.id] : [])]);
				if (!keepFailureAssistant) ids.add(asstMsg.id);
				overlay = overlay.filter((m) => !ids.has(m.id));
				if (resumingId) {
					const next = new Set(hiddenIds);
					if (durableFailureSeen && keepFailureAssistant) {
						const retained = new Set(failureHiddenIds);
						retained.add(resumingId);
						failureHiddenIds = retained;
					} else {
						next.delete(resumingId);
					}
					hiddenIds = next;
				}
				if (failureToRethrow) throw failureToRethrow;
			}
		})();
		return run;
	}

	async function runStream(
		args: RunStreamArgs,
		artifact?: { action: AnswerUseAction; sourceMessageId: string },
		existingRun?: DurableRunData
	) {
		const generation = conversationGeneration;
		await streamQueue.enqueue(async () => {
			if (generation !== conversationGeneration || args.conversation_id !== activeConversationId) return;
			await executeStream(args, artifact, existingRun);
		});
	}

	async function handleSend(
		content: MessageContent,
		command?: ChatCommand,
		documentIds: string[] = []
	) {
		const parsedCommand = typeof content === 'string' ? parseSlashCommand(content) : null;
		if (command?.slash === '/feedback' || parsedCommand?.slash === '/feedback') {
			feedbackComment = (command?.raw ?? parsedCommand?.raw ?? '').replace(/^\/feedback\b/i, '').trim();
			feedbackStatus = null;
			feedbackError = null;
			feedbackOpen = true;
			return;
		}
		if (chat.streaming) chat.cancel();
		await runStream({
			conversation_id: data.conversation.id,
			content,
			command,
			...(documentIds.length ? { document_ids: documentIds } : {})
		});
	}

	const ledgerSeenKey = (conversationId: string) => `newscraft:ledger-seen:${conversationId}`;

	function readLedgerSeen(conversationId: string): number | null {
		try {
			const value = Number(localStorage.getItem(ledgerSeenKey(conversationId)));
			return Number.isSafeInteger(value) && value > 0 ? value : null;
		} catch {
			return null;
		}
	}

	async function writeStoryCopy(format: CopyFormat) {
		const response = await fetch(`/api/conversations/${encodeURIComponent(activeConversationId)}/ledger/copy`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ format })
		});
		const body = (await response.json().catch(() => null)) as
			| { text?: string; repaired?: number; withheld?: number; message?: string }
			| null;
		if (!response.ok || typeof body?.text !== 'string') throw new Error(body?.message || "Couldn't write copy. Try again.");
		return { text: body.text, repaired: body.repaired ?? 0, withheld: body.withheld ?? 0 };
	}

	function markStoryLedgerSeen() {
		const conversationId = activeConversationId;
		storyChanges = [];
		if (!storyLastSeq) return;
		try {
			localStorage.setItem(ledgerSeenKey(conversationId), String(storyLastSeq));
		} catch {
			// Private windows can refuse storage; the changes list just shows again next time.
		}
	}

	async function refreshStoryLedger() {
		const conversationId = activeConversationId;
		const sequence = ++storyRequestSeq;
		storyLoading = true;
		try {
			const seen = readLedgerSeen(conversationId);
			const query = seen ? `?since=${seen}` : '';
			const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/ledger${query}`, {
				headers: { accept: 'application/json' }
			});
			if (!response.ok) throw new Error(`ledger ${response.status}`);
			const payload = (await response.json()) as {
				claims?: StoryLedgerClaimView[];
				last_seq?: number;
				changes?: StoryLedgerChangeView[];
			};
			if (sequence !== storyRequestSeq || conversationId !== activeConversationId) return;
			storyClaims = Array.isArray(payload.claims) ? payload.claims : [];
			storyLastSeq = Number(payload.last_seq) || 0;
			storyChanges = Array.isArray(payload.changes) ? payload.changes : [];
			// The first look at a chat's ledger is the baseline for "changed since you last looked".
			if (!seen && storyLastSeq) markStoryLedgerSeen();
			storyError = null;
		} catch {
			if (sequence !== storyRequestSeq || conversationId !== activeConversationId) return;
			storyError = 'The story ledger could not be loaded. Try refreshing.';
		} finally {
			if (sequence === storyRequestSeq) storyLoading = false;
		}
	}

	async function reviewStoryClaim(
		claimId: string,
		review: StoryClaimReviewInput
	): Promise<void> {
		const conversationId = activeConversationId;
		const response = await fetch(
			`/api/conversations/${encodeURIComponent(conversationId)}/ledger/${encodeURIComponent(claimId)}`,
			{
				method: 'PATCH',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(review)
			}
		);
		if (!response.ok) throw new Error(`ledger review ${response.status}`);
		const payload = (await response.json()) as { claim?: StoryLedgerClaimView };
		if (conversationId !== activeConversationId || !payload.claim) return;
		const updated = payload.claim;
		storyClaims = storyClaims.map((claim) => (claim.id === updated.id ? updated : claim));
	}

	function closeFolderMenu() {
		folderMenuOpen = false;
		creatingFolder = false;
		newFolderName = '';
		folderError = null;
	}

	function toggleFolderMenu() {
		if (folderMenuOpen) closeFolderMenu();
		else folderMenuOpen = true;
	}

	async function moveToFolder(folder: HeaderFolder | null) {
		const conversationId = data.conversation.id;
		folderBusy = true;
		folderError = null;
		try {
			const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/project`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ projectId: folder?.id ?? null })
			});
			if (!response.ok) throw new Error(`move ${response.status}`);
			if (conversationId !== data.conversation.id) return;
			folderOverride = { conversationId, folder };
			closeFolderMenu();
			// Refresh the sidebar's folder tree without reloading this thread.
			void invalidate('app:projects');
		} catch {
			if (conversationId === data.conversation.id) folderError = 'Could not move the chat. Try again.';
		} finally {
			folderBusy = false;
		}
	}

	async function createFolderAndMove(event: SubmitEvent) {
		event.preventDefault();
		const name = newFolderName.trim();
		if (!name || folderBusy) return;
		folderBusy = true;
		folderError = null;
		let created: HeaderFolder;
		try {
			const response = await fetch('/api/projects', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name })
			});
			if (!response.ok) throw new Error(`create ${response.status}`);
			created = (await response.json()) as HeaderFolder;
		} catch {
			folderError = 'Could not create the folder. Try again.';
			folderBusy = false;
			return;
		}
		folderBusy = false;
		await moveToFolder(created);
	}

	function onWindowClick(event: MouseEvent) {
		if (!folderMenuOpen) return;
		const inside = event
			.composedPath()
			.some((el) => el instanceof HTMLElement && el.hasAttribute('data-thread-menu'));
		if (!inside) closeFolderMenu();
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && folderMenuOpen) closeFolderMenu();
	}

	function toggleStory() {
		storyOpen = !storyOpen;
		if (storyOpen) {
			artifactOpen = false;
			void refreshStoryLedger();
		}
	}

	async function handleUseAnswer(action: AnswerUseAction, messageId: string) {
		await runStream(
			{
				conversation_id: data.conversation.id,
				content: ANSWER_ACTION_REQUESTS[action],
				output_action: action,
				source_message_id: messageId
			},
			{ action, sourceMessageId: messageId }
		);
	}

	function artifactLoadingPlaceholder(summary: ArtifactSummary): ArtifactDetail {
		return {
			...summary,
			status: 'publishing',
			spec: { kind: 'markdown', title: summary.title, markdown: '' },
			assets: []
		};
	}

	function artifactUnavailablePlaceholder(summary: ArtifactSummary): ArtifactDetail {
		return {
			...summary,
			status: 'missing',
			error: { code: 'detail_unavailable', message: 'This artifact preview is temporarily unavailable. Try again.' },
			spec: { kind: 'markdown', title: summary.title, markdown: '' },
			assets: []
		};
	}

	function artifactCacheKey(summary: ArtifactSummary, conversationId: string): ArtifactDetailCacheKey {
		const accountId = data.user?.id;
		if (!accountId) throw new Error('authenticated account context missing');
		return {
			accountId,
			conversationId,
			artifactId: summary.id,
			revisionId: summary.revisionId
		};
	}

	async function fetchArtifactDetail(key: ArtifactDetailCacheKey): Promise<ArtifactDetail | null> {
		const response = await fetch(
			`/api/conversations/${encodeURIComponent(key.conversationId)}/artifacts/${encodeURIComponent(key.artifactId)}?revision_id=${encodeURIComponent(key.revisionId)}`,
			{ headers: { accept: 'application/json' } }
		);
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`artifact ${response.status}`);
		const payload = (await response.json()) as { artifact?: ArtifactDetail };
		return payload.artifact ?? null;
	}

	async function openArtifact(summary: ArtifactSummary) {
		const conversationId = data.conversation.id;
		const token = artifactRequestGate.begin();
		const key = artifactCacheKey(summary, conversationId);
		activeArtifactSummary = summary;
		// Mount the canvas before awaiting network work so the user gets immediate
		// feedback and a slow request cannot look like a dead click.
		activeCanvasArtifact = artifactLoadingPlaceholder(summary);
		try {
			const detail = await artifactDetailCache.getOrFetch(key, () => fetchArtifactDetail(key));
			if (!artifactRequestGate.isCurrent(token) || data.conversation.id !== conversationId) return;
			if (activeArtifactSummary?.id !== summary.id || activeArtifactSummary.revisionId !== summary.revisionId) return;
			activeCanvasArtifact = detail;
		} catch {
			if (!artifactRequestGate.isCurrent(token) || data.conversation.id !== conversationId) return;
			if (activeArtifactSummary?.id !== summary.id || activeArtifactSummary.revisionId !== summary.revisionId) return;
			activeCanvasArtifact = artifactUnavailablePlaceholder(summary);
		}
	}

	function retryArtifact(): void {
		const summary = activeArtifactSummary;
		if (summary) void openArtifact(summary);
	}

	function closeArtifactCanvas(): void {
		artifactRequestGate.invalidate();
		activeArtifactSummary = null;
		activeCanvasArtifact = null;
	}

	async function handleDocumentUpload(file: File, controls: DocumentUploadControls) {
		try {
			const document = await uploadConversationPdf(data.conversation.id, file, {
				onCreated: (created) =>
					controls.update({ documentId: created.id, state: 'uploading' }),
				onProcessing: (processing) =>
					controls.update({ documentId: processing.id, state: 'processing' })
			});
			return {
				documentId: document.id,
				state: 'ready' as const,
				pageCount: document.pageCount ?? undefined,
				error: undefined
			};
		} catch (cause) {
			return {
				state: 'failed' as const,
				error:
					cause instanceof ConversationDocumentError
						? cause.message
						: "Couldn't process that PDF. Try again."
			};
		}
	}

	async function handleDocumentRemove(document: ComposerDocumentAttachment) {
		if (!document.documentId) return;
		await deleteConversationDocument(data.conversation.id, document.documentId);
	}

	async function submitFeedback() {
		const comment = feedbackComment.trim();
		if (!comment) {
			feedbackError = 'Add a comment before saving feedback.';
			return;
		}
		feedbackSaving = true;
		feedbackError = null;
		feedbackStatus = null;
		try {
			const response = await fetch(`/api/conversations/${data.conversation.id}/feedback`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ comment })
			});
			if (!response.ok) throw new Error(`feedback ${response.status}`);
			const result = (await response.json()) as { messageCount: number };
			feedbackStatus = `Captured ${result.messageCount} message${result.messageCount === 1 ? '' : 's'}.`;
			setTimeout(() => {
				if (feedbackStatus) feedbackOpen = false;
			}, 900);
		} catch {
			feedbackError = "Couldn't save feedback. Try again.";
		} finally {
			feedbackSaving = false;
		}
	}

	function closeFeedback() {
		if (feedbackSaving) return;
		feedbackOpen = false;
		feedbackStatus = null;
		feedbackError = null;
	}

	function onFeedbackKeydown(e: KeyboardEvent) {
		if (trapTabKey(e, feedbackDialog)) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			closeFeedback();
		}
	}

	async function handleRegenerate() {
		if (data.actionSummary.latestAssistantId) {
			markHistoryMutation([data.actionSummary.latestAssistantId]);
		}
		await runStream({ conversation_id: data.conversation.id, regenerate: true });
	}

	async function handleResume(messageId: string) {
		await runStream({
			conversation_id: data.conversation.id,
			resume: true,
			message_id: messageId
		});
	}

	async function handleRetryFailure() {
		const retry = failedRetry;
		if (!retry) return;
		clearFailureOverlays();
		failedRetry = null;
		try {
			const wanted = retry.args.content
				? contentText(retry.args.content)
				: retry.args.output_action
					? ANSWER_ACTION_REQUESTS[retry.args.output_action]
					: '';
			const summaryUser = data.actionSummary.latestUser;
			const summaryPartial = data.actionSummary.latestUnfinishedAssistantId;
			if (
				(summaryUser && !historyMessages.some((message) => message.id === summaryUser.id)) ||
				(summaryPartial && !historyMessages.some((message) => message.id === summaryPartial))
			) {
				await loadMessageIds(
					[
						summaryUser?.id,
						summaryPartial
					].filter((id): id is string => Boolean(id))
				);
			}
			const lastUserIndex = historyMessages.findLastIndex((message) => message.role === 'user');
			const lastUser = lastUserIndex >= 0 ? historyMessages[lastUserIndex] : summaryUser;
			const resumable =
				lastUser && wanted && contentText(lastUser.content) === wanted
					? historyMessages
							.slice(lastUserIndex + 1)
							.findLast((message) => message.role === 'assistant' && message.partial)
					: null;

			if (resumable) {
				await runStream({
					...retry.args,
					resume: true,
					message_id: resumable.id
				});
			} else if (lastUser && wanted && contentText(lastUser.content) === wanted) {
				await runStream({
					...retry.args,
					retry: true
				});
			} else {
				await runStream(retry.args);
			}
		} catch {
			/* runStream already leaves the safe retry state visible */
		}
	}

	async function handleRetryPersisted() {
		clearFailureOverlays();
		if (data.actionSummary.latestAssistantId) {
			markHistoryMutation([data.actionSummary.latestAssistantId]);
		}
		await runStream({
			conversation_id: data.conversation.id,
			retry: true
		});
	}

	async function handleDiscard(messageId: string) {
		const previousTombstones = historyTombstones;
		markHistoryMutation([messageId]);
		try {
			const claimResponse = await fetch(`/api/messages/${messageId}/claim-partial`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ conversation_id: data.conversation.id })
			});
			if (!claimResponse.ok) throw new Error('partial claim unavailable');
			const { claim_token: claimToken } = (await claimResponse.json()) as { claim_token?: number };
			if (!Number.isSafeInteger(claimToken)) throw new Error('partial claim token missing');
			const discardResponse = await fetch(`/api/messages/${messageId}/clear-partial`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ conversation_id: data.conversation.id, claim_token: claimToken })
			});
			if (!discardResponse.ok) throw new Error('partial discard failed');
		} catch {
			/* Restore the row when the compare-and-set discard did not commit. */
			historyMutationToken += 1;
			historyRequestGeneration += 1;
			historyTombstones = previousTombstones;
			await loadMessageIds([messageId]);
		}
		try {
			await invalidateAll();
		} catch {
			/* ignore */
		}
	}

	onMount(() => {
		const onHashChange = () => loadHashTarget();
		window.addEventListener('hashchange', onHashChange);
		void refreshStoryLedger();
		void documentsCapabilityEnabled(fetch, data.user?.id ?? 'anonymous').then((enabled) => {
			documentsEnabled = enabled;
		});
		if (data.durableRun) {
			void runStream(
				{ conversation_id: data.conversation.id },
				undefined,
				data.durableRun as DurableRunData
			);
		}
		if (typeof location !== 'undefined') {
			const m = location.hash.match(/^#p=(.*)$/);
			if (m) {
				const stashKey = 'agent:pending:' + data.conversation.id;
				let stashed: MessageContent | null = null;
				try {
					const raw = sessionStorage.getItem(stashKey);
					if (raw) {
						sessionStorage.removeItem(stashKey);
						stashed = JSON.parse(raw) as MessageContent;
					}
				} catch {
					stashed = null;
				}
				let pending = '';
				try {
					pending = decodeURIComponent(m[1]);
				} catch {
					pending = '';
				}
				replaceState(location.pathname + location.search, {});
				if (stashed) void handleSend(stashed);
				else if (pending) void handleSend(pending);
			}
			loadHashTarget();
		}
		return () => {
			window.removeEventListener('hashchange', onHashChange);
			artifactRequestGate.invalidate();
			activeArtifactSummary = null;
			activeCanvasArtifact = null;
			for (const controller of historyAbortControllers) controller.abort();
			historyAbortControllers.clear();
			chat.setCancelHandler(null);
			// Navigation or component destruction closes only this browser
			// subscription. It never calls the durable cancel route.
			if (chat.abort && !chat.abort.signal.aborted) chat.abort.abort();
		};
	});

	$effect(() => {
		const nextConversationId = data.conversation.id;
		if (nextConversationId === activeConversationId) return;
		activeConversationId = nextConversationId;
		automaticTitleRequestedFor = null;
		automaticTitle = null;
		conversationGeneration += 1;
		chat.setCancelHandler(null);
		if (chat.abort && !chat.abort.signal.aborted) chat.abort.abort();
		chat.endStream();
		overlay = [];
		hiddenIds = new Set();
		failureHiddenIds = new Set();
		failedRetry = null;
		documentAttachments = [];
		feedbackOpen = false;
		activeRunId = null;
		activeRunCursor = 0;
		activeRunStatus = null;
		activeArtifact = null;
		artifactRequestGate.invalidate();
		activeArtifactSummary = null;
		activeCanvasArtifact = null;
		artifactOpen = false;
		storyOpen = false;
		storyClaims = [];
		storyChanges = [];
		storyLastSeq = 0;
		storyError = null;
		storyRequestSeq += 1;
		storyLoading = false;
		closeFolderMenu();
		untrack(() => void refreshStoryLedger());
		for (const controller of historyAbortControllers) controller.abort();
		historyAbortControllers.clear();
		historyRequestGeneration += 1;
		lastPageMessagesRef = null;
		historyInitialized = false;
		resetHistoryFromPageData();
		const durableRun = data.durableRun as DurableRunData | null;
		if (durableRun) {
			void runStream({ conversation_id: nextConversationId }, undefined, durableRun);
		}
		loadHashTarget();
	});

	$effect(() => {
		if (feedbackOpen && !wasFeedbackOpen) {
			feedbackOpener = activeHTMLElement();
			void tick().then(() => {
				if (feedbackOpen) focusDialog(feedbackDialog, feedbackTextarea);
			});
		} else if (!feedbackOpen && wasFeedbackOpen) {
			const restoreTarget = feedbackOpener;
			feedbackOpener = null;
			void tick().then(() => restoreFocus(restoreTarget));
		}
		wasFeedbackOpen = feedbackOpen;
	});
	// Feed avatar: up to two initials from the signed-in name; empty falls back to a glyph.
	const threadUserInitials = $derived(
		(data.user?.name ?? '')
			.trim()
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((part) => part[0]?.toUpperCase() ?? '')
			.join('')
	);
</script>

<svelte:head>
	<title>{conversationTitle || 'Untitled thread'} · NewsCraft</title>
</svelte:head>

<header class="pane__header thread-header">
	<div class="thread-header__text">
		<div class="pane__header__title">
			{conversationTitle || 'Untitled thread'}
		</div>
		<div class="pane__header__topic">{topic}</div>
	</div>
	<div class="thread-header__actions">
		{#if currentFolder}
			<a class="thread-header__folder" href={`/projects/${currentFolder.id}`} title={`Open folder ${currentFolder.name}`}>
				<Folder size="13" strokeWidth={1.8} aria-hidden="true" />
				<span>{currentFolder.name}</span>
			</a>
		{/if}
		<button
			type="button"
			class="thread-header__btn conversation-story-button"
			data-testid="story-ledger-button"
			aria-pressed={storyOpen}
			aria-label={storyButtonLabel}
			title={storyButtonLabel}
			onclick={toggleStory}
		>
			<ListChecks size="15" strokeWidth={1.8} aria-hidden="true" />
			<span>Story</span>
			{#if storyMeter.length}
				<span class="story-meter" aria-hidden="true">
					{#each storyMeter as bucket, i (i)}<i class="story-meter__block story-meter__block--{bucket}"></i>{/each}
				</span>
			{/if}
			{#if !storyClaims.length}
				<span class="story-btn__note">no facts yet</span>
			{:else if storyOpenChecks > 0}
				<span class="story-btn__note story-btn__note--check">{storyOpenChecks}<span class="story-btn__note-label">{' to check'}</span></span>
			{:else}
				<span class="story-btn__note story-btn__note--done">all checked</span>
			{/if}
		</button>
		<div class="thread-header__menu-wrap" data-thread-menu>
			<button
				type="button"
				class="thread-header__icon-btn"
				aria-label="Move to folder"
				title="Move to folder"
				aria-haspopup="menu"
				aria-expanded={folderMenuOpen}
				onclick={toggleFolderMenu}
			>
				<MoreHorizontal size="16" strokeWidth={1.8} />
			</button>
			{#if folderMenuOpen}
				<div class="sidebar__menu thread-header__menu" role="menu" aria-label="Move to folder">
					<div class="thread-header__menu-label">Move to folder</div>
					{#each folders as f (f.id)}
						<button
							type="button"
							role="menuitem"
							disabled={folderBusy || currentFolder?.id === f.id}
							onclick={() => moveToFolder(f)}
						>
							{f.name}{currentFolder?.id === f.id ? ' ✓' : ''}
						</button>
					{/each}
					{#if creatingFolder}
						<form class="thread-header__new-folder" onsubmit={createFolderAndMove}>
							<!-- svelte-ignore a11y_autofocus -->
							<input
								aria-label="New folder name"
								placeholder="Folder name"
								maxlength="100"
								autofocus
								bind:value={newFolderName}
								disabled={folderBusy}
							/>
							<button type="submit" disabled={folderBusy || !newFolderName.trim()}>Add</button>
						</form>
					{:else}
						<button type="button" role="menuitem" disabled={folderBusy} onclick={() => (creatingFolder = true)}>
							New folder…
						</button>
					{/if}
					{#if currentFolder}
						<button type="button" role="menuitem" disabled={folderBusy} onclick={() => moveToFolder(null)}>
							Remove from folder
						</button>
					{/if}
					{#if folderError}<div class="thread-header__menu-error" role="alert">{folderError}</div>{/if}
				</div>
			{/if}
		</div>
	</div>
</header>

<svelte:window bind:innerWidth={viewportWidth} onclick={onWindowClick} onkeydown={onWindowKeydown} />

<div class="conversation-workspace">
	<div class="conversation-main">
	{#key data.conversation.id}
		<Thread
			{messages}
			conversationId={data.conversation.id}
			userName={data.user?.name?.trim() || 'You'}
			userInitials={threadUserInitials}
			history={{
				hasOlder: historySegments[0]?.hasBefore ?? historyMeta.hasOlder,
				loading: historyLoading,
				error: historyError,
				status: historyTargetStatus,
				gaps: historyGaps,
				loadingGapIds: [...gapRequests]
			}}
			historyMutation={{ kind: historyMutationKind, version: historyMutationVersion }}
			latestAssistantId={data.actionSummary.latestAssistantId}
			latestReadyAssistantId={data.actionSummary.latestReadyAssistantId}
			onLoadOlder={loadOlder}
			onLoadGap={loadGap}
			onRetryHistory={retryHistory}
			onRegenerate={handleRegenerate}
			onResume={handleResume}
			onDiscard={handleDiscard}
			onRetryFailure={handleRetryFailure}
			onRetryPersisted={handleRetryPersisted}
			onUseAnswer={handleUseAnswer}
			onOpenArtifact={openArtifact}
		/>
	{/key}
	<div class="composer-zone">
		<div class="composer-zone__inner">
			{#if isPhone && !storyOpen && storyClaims.length > 0}
				<button
					type="button"
					class="story-peek"
					data-testid="story-peek"
					onclick={toggleStory}
				>
					<span class="story-peek__label">Story ledger</span>
					<span class="story-peek__count" class:story-peek__count--open={storyOpenChecks > 0}>
						{storyOpenChecks > 0
							? `${storyOpenChecks} to check`
							: `${storyClaims.length} fact${storyClaims.length === 1 ? '' : 's'}, all checked`}
					</span>
					<ChevronUp size="16" strokeWidth={1.8} aria-hidden="true" />
				</button>
			{/if}
			<Composer
				onSend={handleSend}
				draftKey={data.conversation.id}
				{documentsEnabled}
				bind:documentAttachments
				onDocumentUpload={handleDocumentUpload}
				onDocumentRemove={handleDocumentRemove}
			/>
		</div>
	</div>
	</div>
	{#if activeCanvasArtifact}
		<ArtifactCanvasLoader
			artifact={activeCanvasArtifact}
			conversationId={data.conversation.id}
			onClose={closeArtifactCanvas}
			onRetry={retryArtifact}
		/>
	{/if}
	{#if storyOpen && isPhone}
		<!-- Phone: a bottom sheet with no scrim, so the answer stays readable and
		     scrollable above it while the producer works the claims. -->
		<StoryLedgerPane
			sheet
			claims={storyClaims}
			title={conversationTitle}
			citations={storyCitations}
			changes={storyChanges}
			loading={storyLoading}
			error={storyError}
			onRefresh={() => void refreshStoryLedger()}
			onReview={reviewStoryClaim}
			onMarkSeen={markStoryLedgerSeen}
			onWriteCopy={writeStoryCopy}
			onClose={() => {
				markStoryLedgerSeen();
				storyOpen = false;
			}}
		/>
	{:else if storyOpen}
		{#if artifactMode === 'overlay'}
			<button
				type="button"
				class="artifact-scrim"
				data-testid="story-scrim"
				aria-label="Close story pane"
				tabindex="-1"
				onclick={() => (storyOpen = false)}
			></button>
		{/if}
		<div class="artifact-slot artifact-slot--{artifactMode}" data-artifact-mode={artifactMode}>
			<StoryLedgerPane
				claims={storyClaims}
				title={conversationTitle}
				citations={storyCitations}
				changes={storyChanges}
				loading={storyLoading}
				error={storyError}
				onRefresh={() => void refreshStoryLedger()}
				onReview={reviewStoryClaim}
				onMarkSeen={markStoryLedgerSeen}
				onWriteCopy={writeStoryCopy}
				onClose={() => {
					markStoryLedgerSeen();
					storyOpen = false;
				}}
			/>
		</div>
	{:else if artifactOpen && activeArtifact}
		{#if artifactMode === 'overlay'}
			<button
				type="button"
				class="artifact-scrim"
				data-testid="artifact-scrim"
				aria-label="Close artifact pane"
				tabindex="-1"
				onclick={() => (artifactOpen = false)}
			></button>
		{/if}
		<div class="artifact-slot artifact-slot--{artifactMode}" data-artifact-mode={artifactMode}>
			<NewsroomArtifactPaneLoader
				draft={activeArtifact}
				disabled={chat.streaming}
				onSelect={handleUseAnswer}
				onClose={() => (artifactOpen = false)}
			/>
		</div>
	{/if}
</div>

{#if feedbackOpen}
	<div class="feedback-backdrop">
		<button
			type="button"
			class="feedback-backdrop__dismiss"
			aria-label="Dismiss feedback"
			aria-hidden="true"
			tabindex="-1"
			onclick={closeFeedback}
			disabled={feedbackSaving}
		></button>
		<div
			bind:this={feedbackDialog}
			class="feedback-dialog"
			role="dialog"
			aria-modal="true"
			aria-labelledby="feedback-title"
			aria-describedby="feedback-desc"
			tabindex="-1"
			onkeydown={onFeedbackKeydown}
		>
		<form
			onsubmit={(event) => {
				event.preventDefault();
				void submitFeedback();
			}}
		>
			<div class="feedback-dialog__head">
				<div>
					<div id="feedback-title" class="feedback-dialog__title">Capture feedback</div>
					<div id="feedback-desc" class="feedback-dialog__meta">
						{historyMeta.totalCount ?? messages.length} message{(historyMeta.totalCount ?? messages.length) === 1 ? '' : 's'} in this thread
					</div>
				</div>
				<button
					type="button"
					class="feedback-dialog__icon"
					aria-label="Close feedback"
					onclick={closeFeedback}
					disabled={feedbackSaving}
				>
					<X size="16" strokeWidth={1.8} />
				</button>
			</div>
			<textarea
				bind:this={feedbackTextarea}
				class="feedback-dialog__textarea"
				bind:value={feedbackComment}
				rows="5"
				maxlength="4000"
				placeholder="What should we know about this chat?"
				aria-label="Feedback comment"
				disabled={feedbackSaving}
			></textarea>
			{#if feedbackError}
				<div class="feedback-dialog__error" role="alert">{feedbackError}</div>
			{:else if feedbackStatus}
				<div class="feedback-dialog__status" role="status">{feedbackStatus}</div>
			{/if}
			<div class="feedback-dialog__actions">
				<button
					type="button"
					class="feedback-dialog__btn"
					onclick={closeFeedback}
					disabled={feedbackSaving}
				>
					Cancel
				</button>
				<button
					type="submit"
					class="feedback-dialog__btn feedback-dialog__btn--primary"
					disabled={feedbackSaving || !feedbackComment.trim()}
				>
					<Send size="14" strokeWidth={2} />
					<span>{feedbackSaving ? 'Saving' : 'Save feedback'}</span>
				</button>
			</div>
		</form>
		</div>
	</div>
{/if}

<style>
	/* One row on every width: title and topic truncate, actions stay right. */
	.thread-header {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 12px;
	}
	/* Workspace header: a 56px bar, semibold title over a quiet meta line. */
	@media (min-width: 761px) {
		.thread-header {
			min-height: 56px;
			padding-top: 8px;
			padding-bottom: 8px;
			background: var(--bg-surface);
			border-bottom: 1px solid var(--border-soft);
		}
	}
	.thread-header__text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.thread-header .pane__header__title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-body);
		font-size: 17px;
		font-weight: 650;
		line-height: 1.25;
		letter-spacing: -0.011em;
		color: var(--fg-1);
	}
	.thread-header .pane__header__topic {
		font-family: var(--font-body);
		font-size: 12.5px;
		font-weight: 400;
		line-height: 1.35;
		color: var(--fg-3);
		text-transform: none;
		letter-spacing: 0;
	}
	.thread-header__actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}
	.thread-header__folder {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 200px;
		height: 32px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-sm, 6px);
		color: var(--fg-2);
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 500;
		text-decoration: none;
		transition:
			color var(--dur-fast) var(--ease-std),
			background var(--dur-fast) var(--ease-std);
	}
	.thread-header__folder span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.thread-header__btn,
	.thread-header__icon-btn {
		display: inline-flex;
		align-items: center;
		border: 1px solid transparent;
		border-radius: var(--radius-sm, 6px);
		background: transparent;
		color: var(--fg-2);
		font-family: var(--font-body);
		font-size: 13px;
		cursor: pointer;
		white-space: nowrap;
		-webkit-tap-highlight-color: transparent;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-base) var(--ease-std),
			transform var(--dur-instant) var(--ease-std);
	}
	.thread-header__btn { padding: 5px 10px; }
	.thread-header__icon-btn { justify-content: center; width: 32px; height: 32px; padding: 0; color: var(--fg-3); }
	@media (hover: hover) {
		.thread-header__btn:hover,
		.thread-header__icon-btn:hover,
		.thread-header__folder:hover { background: var(--bg-raised); color: var(--fg-1); }
		.conversation-story-button:hover {
			border-color: var(--border-strong);
			background: var(--bg-raised);
			box-shadow: var(--shadow-1);
		}
		.conversation-story-button[aria-pressed='true']:hover {
			background: var(--cobalt-100);
			border-color: var(--cobalt-300);
			box-shadow: none;
		}
	}
	.thread-header__icon-btn[aria-expanded='true'] { background: var(--bg-raised); color: var(--fg-1); }
	.thread-header__btn:active,
	.thread-header__icon-btn:active,
	.thread-header__folder:active { transform: scale(0.97); background: var(--bg-raised); }
	.thread-header__btn:focus-visible,
	.thread-header__icon-btn:focus-visible,
	.thread-header__folder:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	/* Story: a secondary rounded button carrying its meter; pressed, it tints cobalt. */
	.conversation-story-button {
		gap: 8px;
		height: 34px;
		padding: 0 12px 0 10px;
		border: 1px solid var(--border-default);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-weight: 600;
		font-size: 13.5px;
		letter-spacing: -0.003em;
		box-shadow: none;
	}
	.conversation-story-button:active {
		background: var(--bg-raised);
	}
	.conversation-story-button[aria-pressed='true'] {
		border-color: var(--cobalt-200);
		background: var(--cobalt-50);
		color: var(--cobalt-700);
		box-shadow: none;
	}
	.conversation-story-button > :global(svg) {
		color: var(--fg-3);
		transition: transform var(--dur-base) var(--ease-out), color var(--dur-fast) var(--ease-std);
	}
	.conversation-story-button[aria-pressed='true'] > :global(svg) { color: var(--cobalt-600); }
	@media (prefers-reduced-motion: reduce) {
		.thread-header__btn:active,
		.thread-header__icon-btn:active,
		.thread-header__folder:active { transform: none; }
	}
	.story-meter { display: inline-flex; gap: 2px; }
	.story-meter__block {
		display: block;
		width: 5px;
		height: 12px;
		border-radius: 2px;
		transform-origin: bottom center;
		transition: background-color var(--dur-slow) var(--ease-std);
		animation: story-meter-grow var(--dur-base) var(--ease-out) both;
	}
	@keyframes story-meter-grow {
		from { transform: scaleY(0.3); opacity: 0; }
		to { transform: none; opacity: 1; }
	}
	.story-btn__note { animation: nc-fade-in var(--dur-base) var(--ease-out); }
	.story-meter__block--safe { background: var(--signal-500); }
	.story-meter__block--careful { background: var(--cobalt-500); }
	.story-meter__block--hold { background: var(--flag-500); }
	.story-meter__block--check { background: var(--caution-500); }
	.story-btn__note {
		color: var(--fg-3);
		font-family: var(--font-body);
		font-size: 12.5px;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		white-space: pre;
	}
	.story-btn__note--check {
		padding: 1px 7px;
		border-radius: var(--radius-pill, 999px);
		background: var(--caution-50);
		color: var(--caution-700);
		font-weight: 600;
	}
	.story-btn__note--done { color: var(--signal-700); }
	.thread-header__menu-wrap { position: relative; }
	.thread-header__menu {
		right: 0;
		min-width: 220px;
		max-width: min(280px, calc(100vw - 32px));
		transform-origin: top right;
		animation: nc-pop var(--dur-fast) var(--ease-out);
	}
	.thread-header__menu-label {
		padding: 6px 10px 4px;
		color: var(--fg-3);
		font-family: var(--font-body);
		font-size: 12px;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
	}
	.thread-header__new-folder { display: flex; gap: 6px; padding: 4px; }
	.thread-header__new-folder input {
		flex: 1;
		min-width: 0;
		height: 32px;
		padding: 0 9px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-sm, 6px);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 13px;
		transition: border-color var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std);
	}
	.thread-header__new-folder input:focus {
		outline: none;
		border-color: var(--accent);
		box-shadow: var(--shadow-focus);
	}
	.thread-header__new-folder button { width: auto !important; flex-shrink: 0; }
	.thread-header__menu-error { padding: 6px 10px; color: var(--flag-700); font-size: 12px; }
	@media (max-width: 760px) {
		.thread-header { gap: 4px; }
		/* Next to the command bar there's room for two short lines, not one long one. */
		.thread-header .pane__header__title {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			white-space: normal;
			font-size: 15.5px;
			font-weight: 600;
			line-height: 1.2;
			letter-spacing: -0.01em;
		}
		.conversation-story-button {
			padding: 0 10px;
			font-size: 13px;
		}
		.thread-header__folder,
		.story-btn__note-label,
		.conversation-story-button .story-meter,
		.conversation-story-button > :global(svg),
		.conversation-story-button > .story-btn__note:not(.story-btn__note--check) { display: none; }
		.conversation-story-button { height: 44px; min-width: 44px; justify-content: center; border-radius: 10px; }
		.thread-header__btn,
		.thread-header__icon-btn { min-height: 44px; border-radius: 10px; }
		.thread-header__icon-btn { min-width: 44px; }
		.thread-header__new-folder input { height: 44px; font-size: 16px; }
	}
	/* Phone: the ledger peeks above the composer as a soft rounded card. */
	.story-peek {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 48px;
		margin-bottom: 8px;
		padding: 0 12px 0 14px;
		border: 1px solid var(--border-soft);
		border-radius: 12px;
		background: var(--bg-surface);
		box-shadow: var(--shadow-1);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 13.5px;
		font-weight: 500;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		animation: nc-rise var(--dur-base) var(--ease-out);
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-std);
	}
	.story-peek > :global(svg) { color: var(--fg-3); transition: transform var(--dur-base) var(--ease-out); }
	.story-peek:active { transform: scale(0.985); background: var(--bg-raised); box-shadow: none; }
	.story-peek:active > :global(svg) { transform: translateY(-2px); }
	@media (hover: hover) {
		.story-peek:hover { background: var(--bg-raised); }
	}
	.story-peek__label {
		color: var(--fg-1);
		font-weight: 600;
	}
	.story-peek__count { flex: 1; text-align: left; color: var(--fg-3); font-variant-numeric: tabular-nums; }
	.story-peek__count--open { color: var(--caution-700); font-weight: 600; }
	.story-peek:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	.conversation-workspace {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
	}
	/* Thread and composer share one column, so a side pane (Story ledger,
	 * artifacts) runs the full height beside them, like a Slack thread pane. */
	.conversation-main {
		flex: 1 1 auto;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	/* Side mode (viewport >= 1100px): the pane takes the space the thread does
	 * not need, capped at 520px. The thread keeps its own min-width. */
	.artifact-slot {
		display: flex;
		min-height: 0;
		min-width: 0;
	}
	.artifact-slot--side {
		flex: 0 1 520px;
		min-width: 300px;
		animation: nc-slide-in-right var(--dur-slow) var(--ease-emphasized);
	}
	/* Overlay drawer (viewport < 1100px): out of the row, over the right edge. */
	.artifact-slot--overlay {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 61;
		width: min(520px, 100vw);
		box-shadow: var(--shadow-3);
		animation: artifact-drawer-in var(--dur-slow) var(--ease-emphasized);
	}
	@keyframes artifact-drawer-in {
		from { transform: translateX(100%); }
		to { transform: none; }
	}
	/* Phone story sheet: rises from the bottom edge on open. Entrance only, so it
	 * never fights the sheet's own height-based drag. */
	.conversation-workspace > :global(.story-pane--sheet) {
		animation: nc-slide-up var(--dur-slow) var(--ease-emphasized);
	}
	.artifact-scrim {
		position: fixed;
		inset: 0;
		z-index: 60;
		border: 0;
		padding: 0;
		background: color-mix(in srgb, var(--ink-900) 32%, transparent);
		cursor: default;
		animation: nc-fade-in var(--dur-base) var(--ease-out);
	}
	.feedback-backdrop {
		position: fixed;
		inset: 0;
		z-index: 80;
		display: grid;
		place-items: center;
		padding: 20px;
		background: color-mix(in srgb, var(--rail-900, var(--ink-900)) 36%, transparent);
		animation: nc-fade-in var(--dur-base) var(--ease-out);
	}
	.feedback-backdrop__dismiss {
		position: absolute;
		inset: 0;
		border: 0;
		background: transparent;
		padding: 0;
		cursor: default;
	}
	.feedback-dialog {
		position: relative;
		width: min(560px, 100%);
		border: 1px solid var(--border-soft);
		border-radius: 12px;
		background: var(--bg-surface);
		box-shadow: var(--shadow-pop);
		padding: 20px;
		display: grid;
		gap: 14px;
		animation: nc-pop var(--dur-base) var(--ease-emphasized);
	}
	.feedback-dialog__icon:focus-visible,
	.feedback-dialog__btn:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	.feedback-dialog__icon:active:not(:disabled),
	.feedback-dialog__btn:active:not(:disabled) { transform: scale(0.97); }
	.feedback-dialog__head {
		display: flex;
		align-items: start;
		justify-content: space-between;
		gap: 12px;
	}
	.feedback-dialog__title {
		font-family: var(--font-body);
		font-size: 18px;
		font-weight: 650;
		letter-spacing: -0.012em;
		color: var(--fg-1);
	}
	.feedback-dialog__meta {
		margin-top: 2px;
		font-family: var(--font-body);
		font-size: 13px;
		color: var(--fg-3);
	}
	.feedback-dialog__icon {
		width: 32px;
		height: 32px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm, 6px);
		background: transparent;
		color: var(--fg-3);
		display: inline-grid;
		place-items: center;
		cursor: pointer;
		transition: background var(--dur-fast) var(--ease-std), transform var(--dur-instant) var(--ease-std);
	}
	.feedback-dialog__icon:hover:not(:disabled) {
		background: var(--bg-raised);
		color: var(--fg-1);
	}
	.feedback-dialog__icon:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.feedback-dialog__textarea {
		width: 100%;
		min-height: 120px;
		resize: vertical;
		border: 1px solid var(--border-default);
		border-radius: 8px;
		background: var(--bg-surface);
		color: var(--fg-1);
		font: inherit;
		font-size: 14.5px;
		line-height: 1.5;
		padding: 10px 12px;
		outline: none;
		transition: border-color var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std);
	}
	.feedback-dialog__textarea:focus {
		border-color: var(--accent);
		box-shadow: var(--shadow-focus);
	}
	.feedback-dialog__textarea::placeholder {
		color: var(--fg-4);
	}
	.feedback-dialog__error,
	.feedback-dialog__status {
		font-family: var(--font-body);
		font-size: 13px;
		letter-spacing: 0;
	}
	.feedback-dialog__error {
		color: var(--danger-fg, #b34040);
	}
	.feedback-dialog__status {
		color: var(--cobalt-700);
	}
	.feedback-dialog__actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	.feedback-dialog__btn {
		min-height: 36px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-sm, 6px);
		background: var(--bg-surface);
		color: var(--fg-1);
		padding: 0 14px;
		font-family: var(--font-body);
		font-size: 13.5px;
		font-weight: 600;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-std);
	}
	.feedback-dialog__btn:hover:not(:disabled) {
		background: var(--bg-raised);
		color: var(--fg-1);
	}
	.feedback-dialog__btn:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.feedback-dialog__btn--primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--fg-on-accent, #fff);
	}
	.feedback-dialog__btn--primary:hover:not(:disabled) {
		background: var(--accent-hover);
		border-color: var(--accent-hover);
		color: var(--fg-on-accent, #fff);
	}
	@media (max-width: 560px) {
		.feedback-backdrop {
			padding: 12px;
			align-items: end;
		}
		.feedback-dialog {
			max-width: 100%;
			width: 100%;
			max-height: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 24px);
			overflow: auto;
			overscroll-behavior: contain;
			animation: nc-slide-up var(--dur-slow) var(--ease-emphasized);
		}
		.feedback-dialog__head {
			gap: 8px;
		}
		.feedback-dialog__btn {
			width: 100%;
		}
		.feedback-dialog__btn,
		.feedback-dialog__icon {
			min-height: 44px;
			height: 44px;
		}
		.feedback-dialog__btn--primary {
			min-height: 44px;
		}
		.feedback-dialog__textarea {
			font-size: 16px;
		}
	}
	@media (max-width: 620px) {
		.feedback-backdrop {
			align-items: end;
			padding: 12px 12px calc(env(safe-area-inset-bottom, 0px) + 12px);
		}
		.feedback-dialog__actions {
			display: grid;
			grid-template-columns: 1fr 1fr;
		}
		.feedback-dialog__btn {
			min-height: 44px;
		}
		.feedback-dialog__icon {
			min-width: 44px;
			width: 44px;
		}
	}
</style>
