<script lang="ts">
	import type { CitationRecord } from '@newscraft/shared';
	import type { ChatMessage, ContentPart, MessageContent } from '$lib/types';
	import { contentText } from '$lib/types';
	import ArrowDown from 'lucide-svelte/icons/arrow-down';
	import Check from 'lucide-svelte/icons/check';
	import Copy from 'lucide-svelte/icons/copy';
	import Download from 'lucide-svelte/icons/download';
	import RotateCcw from 'lucide-svelte/icons/rotate-ccw';
	import UserRound from 'lucide-svelte/icons/user-round';
	import AnswerActions from './AnswerActions.svelte';
	import EvidencePreview from './EvidencePreview.svelte';
	import Markdown from './Markdown.svelte';
	import ToolActivity from './ToolActivity.svelte';
	import PlanTimeline from './PlanTimeline.svelte';
	import SourceDisclosure from './SourceDisclosure.svelte';
	import ArtifactCard from './ArtifactCard.svelte';
	import { chat } from '$lib/stores/chat.svelte';
	import { formatShortTime } from '$lib/utils/time';
	import { onDestroy, tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import type { HistoryGap } from '$lib/client/message-history';
	import { durableFailureReason, durableRunPresentation } from '$lib/utils/durable-run-presentation';
	import { answerSourcesForAnswer, parseToolMetadata } from '$lib/utils/tool-metadata';
	import {
		answerExportUrl,
		footerCitationRecords,
		mergeCitationRecords,
		type AnswerUseAction
	} from './journalist-ui';

	interface Props {
		messages: ChatMessage[];
		conversationId?: string | null;
		userInitials?: string;
		userName?: string;
		onRegenerate?: () => void;
		onResume?: (messageId: string) => void;
		onDiscard?: (messageId: string) => void;
		onRetryFailure?: () => void;
		onRetryPersisted?: () => void;
		onUseAnswer?: (action: AnswerUseAction, messageId: string) => Promise<void> | void;
		onExportAnswer?: (messageId: string, url: string) => Promise<void> | void;
		history?: {
			hasOlder: boolean;
			loading: boolean;
			error: string | null;
			status?: string | null;
			gaps: HistoryGap[];
			loadingGapIds?: string[];
		};
		historyMutation?: { kind: 'prepend' | 'merge'; version: number };
		latestAssistantId?: string | null;
		latestReadyAssistantId?: string | null;
		onLoadOlder?: () => Promise<void> | void;
		onRetryHistory?: () => Promise<void> | void;
		onLoadGap?: (gap: HistoryGap) => Promise<void> | void;
		onOpenArtifact?: (artifact: import('$lib/types/artifacts').ArtifactSummary) => Promise<void> | void;
	}
	let {
		messages,
		conversationId = null,
		userInitials = '',
		userName = 'You',
		onRegenerate,
		onResume,
		onDiscard,
		onRetryFailure,
		onRetryPersisted,
		onUseAnswer,
		onExportAnswer,
		history = { hasOlder: false, loading: false, error: null, status: null, gaps: [], loadingGapIds: [] },
		historyMutation = { kind: 'merge', version: 0 },
		latestAssistantId = null,
		latestReadyAssistantId = null,
		onLoadOlder,
		onRetryHistory,
		onLoadGap,
		onOpenArtifact
	}: Props = $props();

	let scroller: HTMLDivElement | undefined = $state();
	let copyFeedback = $state<{ id: string; state: 'success' | 'error' } | null>(null);
	let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
	let selectedEvidence = $state<{ citation: CitationRecord; trigger: HTMLElement } | null>(null);
	let scrolledToHash = $state(false);
	// Track conversation by the first message id; switching threads resets
	// the initial-scroll machinery so a fresh open always lands deterministically.
	let conversationKey = $state<string | null>(null);
	let didInitialScroll = $state(false);
	let hashMessageId = $state<string | null>(null);
	// Stay glued to the bottom while streaming, but only when the user hasn't
	// scrolled up to read history. Default true so the first stream tail-follows.
	let stickToBottom = $state(true);
	let pendingHistoryAnchor = $state<{ id: string; offset: number } | null>(null);
	let seenHistoryMutation = $state(0);
	let restoredHistoryMutation = $state(0);

	const THREAD_CONTAINMENT_THRESHOLD = 80;
	const UNCONTAINED_TAIL_COUNT = 12;
	const deferredBeforeIndex = $derived(
		messages.length >= THREAD_CONTAINMENT_THRESHOLD
			? Math.max(0, messages.length - UNCONTAINED_TAIL_COUNT)
			: 0
	);

	function lengthOf(c: MessageContent): number {
		return typeof c === 'string' ? c.length : c.length;
	}
	function textOf(c: MessageContent): string {
		return typeof c === 'string' ? c : contentText(c);
	}
	function partsOf(c: MessageContent): ContentPart[] {
		if (typeof c === 'string') return [{ type: 'text', text: c }];
		return c;
	}

	function isNearBottom(): boolean {
		if (!scroller) return true;
		return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 96;
	}

	function scrollToBottom(): void {
		if (!scroller) return;
		scroller.scrollTop = scroller.scrollHeight;
	}

	// Tail-follow is coalesced to one write per frame: streamed tokens can land
	// many times a frame, and each scrollHeight read forces a layout.
	let scrollFrame: number | null = null;
	function scheduleScrollToBottom(): void {
		if (scrollFrame !== null || typeof requestAnimationFrame === 'undefined') return;
		scrollFrame = requestAnimationFrame(() => {
			scrollFrame = null;
			if (stickToBottom) scrollToBottom();
		});
	}
	onDestroy(() => {
		if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
		if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
	});

	function jumpToLatest(): void {
		stickToBottom = true;
		scheduleScrollToBottom();
	}

	/** Optimistic (just-sent / just-started) messages rise in once on arrival.
	 * Persisted history never animates, and the swap to the saved row does not
	 * replay it because the saved row carries a different id. */
	function isArrival(m: ChatMessage): boolean {
		return m.id.startsWith('tmp-');
	}

	function onScroll(): void {
		stickToBottom = isNearBottom();
	}

	function captureHistoryAnchor(): { id: string; offset: number } | null {
		if (!scroller) return null;
		const scrollerRect = scroller.getBoundingClientRect();
		const candidates = Array.from(scroller.querySelectorAll<HTMLElement>('[data-message-id]'));
		for (const element of candidates) {
			const rect = element.getBoundingClientRect();
			if (rect.bottom >= scrollerRect.top) {
				return { id: element.dataset.messageId || '', offset: rect.top - scrollerRect.top };
			}
		}
		return null;
	}

	function restoreHistoryAnchor(anchor: { id: string; offset: number } | null): void {
		if (!anchor?.id || !scroller) return;
		const element = scroller.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(anchor.id)}"]`);
		if (!element) return;
		const scrollerRect = scroller.getBoundingClientRect();
		const rect = element.getBoundingClientRect();
		scroller.scrollTop += rect.top - scrollerRect.top - anchor.offset;
	}

	async function requestOlder(): Promise<void> {
		if (!onLoadOlder || history.loading) return;
		const focused = document.activeElement as HTMLElement | null;
		await onLoadOlder();
		await tick();
		if (focused?.isConnected) focused.focus();
		else scroller?.focus();
	}

	async function requestGap(gap: HistoryGap): Promise<void> {
		if (!onLoadGap || history.loadingGapIds?.includes(gap.id)) return;
		const focused = document.activeElement as HTMLElement | null;
		await onLoadGap(gap);
		await tick();
		if (focused?.isConnected) focused.focus();
		else scroller?.focus();
	}

	function messageIdFromHash(): string | null {
		if (typeof location === 'undefined') return null;
		const match = location.hash.match(/^#m=(.+)$/);
		if (!match) return null;
		try {
			return decodeURIComponent(match[1]);
		} catch {
			return null;
		}
	}

	function shouldDeferMessage(m: ChatMessage, index: number): boolean {
		if (index >= deferredBeforeIndex) return false;
		if (m.streaming || m.id === hashMessageId) return false;
		return true;
	}

	// Reset initial-scroll state when switching conversations (first message id
	// changes). Without this, navigating from one thread to another would keep
	// the previous scroll position instead of landing at the latest message.
	$effect(() => {
		const key = messages[0]?.id ?? null;
		if (key !== conversationKey) {
			conversationKey = key;
			didInitialScroll = false;
			scrolledToHash = false;
			hashMessageId = null;
			stickToBottom = true;
		}
	});

	// Capture the anchor before a prepend changes the DOM. The parent increments
	// this version in the same update as its message merge, so this is the
	// user's current viewport, not the position from request start.
	$effect.pre(() => {
		const version = historyMutation?.version ?? 0;
		if (version === seenHistoryMutation) return;
		seenHistoryMutation = version;
		pendingHistoryAnchor = historyMutation?.kind === 'prepend' ? captureHistoryAnchor() : null;
	});

	$effect(() => {
		const version = historyMutation?.version ?? 0;
		if (version === restoredHistoryMutation) return;
		restoredHistoryMutation = version;
		if (historyMutation?.kind !== 'prepend' || !pendingHistoryAnchor) return;
		void tick().then(() => {
			restoreHistoryAnchor(pendingHistoryAnchor);
			pendingHistoryAnchor = null;
		});
	});

	$effect(() => {
		// Track length AND the tail's content length so streaming token-by-token
		// triggers re-evaluation and tail-follow scroll.
		messages.length;
		const last = messages[messages.length - 1];
		if (last) lengthOf(last.content);

		if (!scroller) return;

		if (!didInitialScroll) {
			const hashId = messageIdFromHash();
			hashMessageId = hashId;
			// Two rAFs let rich text + late-loading images settle before we measure
			// scrollHeight; a 60ms re-anchor catches images that decode after that.
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					if (hashId && !scrolledToHash) {
						const el = document.getElementById(`m-${hashId}`);
						if (el) {
							el.scrollIntoView({ block: 'center' });
							scrolledToHash = true;
							didInitialScroll = true;
							return;
						}
					}
					scrollToBottom();
					setTimeout(scrollToBottom, 60);
					didInitialScroll = true;
				})
			);
			return;
		}

		if (stickToBottom) scheduleScrollToBottom();
	});

	function timeOf(m: ChatMessage): string {
		const ts = (m as ChatMessage & { createdAt?: number }).createdAt ?? Date.now();
		return formatShortTime(ts);
	}

	const renderedLastAssistantId = $derived.by(() => {
		for (let i = messages.length - 1; i >= 0; i--) {
			if (messages[i].role === 'assistant') return messages[i].id;
		}
		return null;
	});
	const lastAssistantId = $derived(latestAssistantId ?? renderedLastAssistantId);
	const latestReadyAssistant = $derived.by(() => {
		if (latestReadyAssistantId) {
			const targetIndex = messages.findIndex((message) => message.id === latestReadyAssistantId);
			if (targetIndex < 0) return null;
			// A failed turn can still be stored as finished; step back to the last answer that landed.
			for (let i = targetIndex; i >= 0; i--) {
				if (isReadyAnswer(messages[i])) return messages[i];
			}
			return null;
		}
		for (let i = messages.length - 1; i >= 0; i--) {
			if (isReadyAnswer(messages[i])) return messages[i];
		}
		return null;
	});
	const latestReadySources = $derived(
		latestReadyAssistant ? answerSourcesOf(latestReadyAssistant, textOf(latestReadyAssistant.content), false) : []
	);
	const latestPrimaryCount = $derived(
		latestReadySources.filter(
			(source) => source.sourceType === 'official' || source.sourceType === 'primary'
		).length
	);
	const latestExportUrl = $derived(
		latestReadyAssistant ? answerExportUrl(conversationId, latestReadyAssistant.id) : null
	);
	const showJumpLatest = $derived(
		chat.streaming && chat.activityConversationId === conversationId && !stickToBottom
	);

	function setCopyFeedback(id: string, state: 'success' | 'error') {
		copyFeedback = { id, state };
		if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
		copyFeedbackTimer = setTimeout(() => {
			if (copyFeedback?.id === id) copyFeedback = null;
		}, 1600);
	}

	function copyButtonLabel(m: ChatMessage): string {
		if (copyFeedback?.id !== m.id) return 'Copy';
		return copyFeedback.state === 'success' ? 'Copied' : 'Copy failed';
	}

	async function copy(m: ChatMessage) {
		try {
			if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
			await navigator.clipboard.writeText(textOf(m.content));
			setCopyFeedback(m.id, 'success');
		} catch {
			setCopyFeedback(m.id, 'error');
		}
	}

	function citationsOf(message: ChatMessage, activeAssistant: boolean): CitationRecord[] {
		const persisted = parseToolMetadata(message.toolCalls).citations;
		const live = activeAssistant ? chat.citations : [];
		return mergeCitationRecords(persisted, live);
	}

	function isReadyAnswer(message: ChatMessage): boolean {
		return (
			message.role === 'assistant' &&
			!message.partial &&
			!message.failure &&
			message.durableState !== 'failed'
		);
	}

	function answerSourcesOf(message: ChatMessage, text: string, activeAssistant: boolean) {
		return answerSourcesForAnswer(
			message.toolCalls,
			text,
			footerCitationRecords(text, citationsOf(message, activeAssistant)),
			activeAssistant ? chat.sources : []
		);
	}

	function openEvidence(citation: CitationRecord, trigger: HTMLElement) {
		selectedEvidence = { citation, trigger };
	}

	function closeEvidence() {
		selectedEvidence = null;
	}

</script>

<div class="thread-shell">
	<div
		class="thread {deferredBeforeIndex > 0 ? 'thread--contained' : ''}"
		data-hydrated={scroller ? 'true' : 'false'}
		bind:this={scroller}
		tabindex="-1"
		onscroll={onScroll}
	>
		<div class="thread__inner">
			{#if history.hasOlder}
				<div class="history-control history-control--older" data-testid="load-older-control">
					<button
						type="button"
						class="history-control__button"
						disabled={history.loading}
						onclick={() => void requestOlder()}
						aria-label="Load older messages"
					>
						{history.loading ? 'Loading older messages…' : 'Load older messages'}
					</button>
				</div>
			{/if}
			{#if history.error}
				<div class="history-control history-control--error" role="alert">
					<span>{history.error}</span>
					{#if onRetryHistory}
						<button type="button" class="history-control__button" onclick={() => void onRetryHistory?.()}>Retry</button>
					{/if}
				</div>
			{/if}
			{#if history.status}
				<div class="history-control" role="status">{history.status}</div>
			{/if}
			{#each messages as m, i (m.id)}
				{@const prev = messages[i - 1]}
				{@const stacked = prev && prev.role === m.role}
				{@const roleChange = prev && prev.role !== m.role}
				{@const deferred = shouldDeferMessage(m, i)}
				{@const messageText = textOf(m.content)}
				{@const activeAssistant =
					m.role === 'assistant' &&
					m.id === renderedLastAssistantId &&
					chat.activityConversationId === conversationId &&
					!['complete', 'cancelled', 'failed'].includes(m.durableState || '')}
				{@const activityAssistant = m.role === 'assistant' && m.id === renderedLastAssistantId && chat.activityConversationId === conversationId}
				{@const activity = parseToolMetadata(m.toolCalls)}
				{@const citationRecords =
					m.role === 'assistant' ? citationsOf(m, activeAssistant) : []}
				{@const exportUrl =
					m.role === 'assistant' ? answerExportUrl(conversationId, m.id) : null}
				{@const answerSources =
					m.role === 'assistant' ? answerSourcesOf(m, messageText, activeAssistant) : []}
				{@const failure = m.failure}
				{@const runPresentation = durableRunPresentation(m.durableState)}
				{@const failureReason = m.durableState === 'failed' ? durableFailureReason(m.durableError) : null}
				{#each history.gaps.filter((gap) => gap.before.id === m.id) as gap (gap.id)}
					<div class="history-gap" data-testid="history-gap" role="separator">
						<span>Some messages are not loaded.</span>
						<button
							type="button"
							class="history-control__button"
							disabled={history.loadingGapIds?.includes(gap.id)}
							onclick={() => void requestGap(gap)}
						>
							{history.loadingGapIds?.includes(gap.id) ? 'Loading…' : 'Load missing messages'}
						</button>
					</div>
				{/each}
				<article
					id={`m-${m.id}`}
					data-message-id={m.id}
					class="msg msg--{m.role} {stacked ? 'msg--stacked' : ''} {roleChange
						? 'msg--role-change'
						: ''} {deferred ? 'msg--deferred' : ''} {isArrival(m) ? 'msg--enter' : ''}"
				>
					{#if m.role === 'assistant'}
						<div class="msg__avatar msg__avatar--bot" aria-hidden="true">
							<img class="msg__avatar-img" src="/brand/newscraft-agent-avatar.png" alt="" />
						</div>
					{:else if m.role === 'user'}
						<div class="msg__avatar msg__avatar--user" aria-hidden="true">
							{#if userInitials}
								{userInitials}
							{:else}
								<UserRound size="18" strokeWidth={1.8} />
							{/if}
						</div>
					{:else}
						<div class="msg__avatar msg__avatar--user" aria-hidden="true">
							{m.role[0].toUpperCase()}
						</div>
					{/if}
					<div>
						<div class="msg__head">
							{#if m.role === 'assistant'}
								<span class="msg__name">NewsCraft</span>
								<span class="msg__app-tag">AI</span>
							{:else if m.role === 'user'}
								<span class="msg__name">{userName}</span>
							{/if}
							<span class="msg__time">{timeOf(m)}</span>
						</div>

						<div class="msg__body" aria-live={m.role === 'assistant' && m.streaming ? 'polite' : 'off'}>
							{#if m.role === 'assistant' && m.streaming && lengthOf(m.content) === 0}
								<!-- Empty streaming state intentionally renders nothing here; the
							   ToolActivity card below shows the live "Drafting answer" pulse.
							   That avoids two pulses competing for the same moment. -->
							{:else if m.role === 'assistant'}
								<Markdown
									content={messageText}
									partial={m.streaming}
									assistant
									citations={citationRecords}
									onCitationSelect={openEvidence}
								/>
								{#if m.partial && !m.streaming && !m.durableState}
									<span class="msg__interrupted">interrupted</span>
								{/if}
							{:else if Array.isArray(m.content)}
								{#each partsOf(m.content) as p, pi (pi)}
									{#if p.type === 'text'}
										{p.text}
									{:else if p.type === 'image_url'}
										<a
											class="msg__img-link"
											href={p.image_url.url}
											target="_blank"
											rel="noopener noreferrer"
										>
											<img class="msg__img" src={p.image_url.url} alt="attachment" />
										</a>
									{/if}
								{/each}
								{#if m.streaming}<span class="msg__caret" aria-hidden="true"></span>{/if}
							{:else}
								{m.content}{#if m.streaming}<span class="msg__caret" aria-hidden="true"></span>{/if}
							{/if}
						</div>

						{#if answerSources.length > 0 && !m.streaming}
							<SourceDisclosure sources={answerSources} />
						{/if}

						{#if m.role === 'assistant' && m.artifacts?.length}
							<div class="msg__artifacts" aria-label="Artifacts attached to this answer">
								{#each m.artifacts as artifact (artifact.id)}
									<ArtifactCard artifact={artifact} onOpen={(value) => onOpenArtifact?.(value)} />
								{/each}
							</div>
						{/if}

						{#if m.role === 'assistant'}
							<PlanTimeline
								activeTurn={activeAssistant}
								plan={activityAssistant ? chat.plan ?? activity.plan : activity.plan}
								decisions={activityAssistant && chat.decisions.length ? chat.decisions : activity.decisions ?? []}
							/>
							<ToolActivity activeTurn={activeAssistant} runState={m.durableState}
								completedTools={activityAssistant && chat.toolHistory.length ? chat.toolHistory : activity.tools} />
						{/if}

						{#if m.role === 'assistant' && m.partial && !m.streaming && runPresentation && !runPresentation.terminal}
							<div class="msg__resume" role="status">
								<span class="msg__resume__label">{runPresentation.label}</span>
							</div>
						{:else if m.role === 'assistant' && m.partial && !m.streaming && runPresentation && !runPresentation.retryable}
							<div class="msg__resume" role="status">
								<span class="msg__resume__label">{runPresentation.label}</span>
							</div>
						{:else if m.role === 'assistant' && m.partial && !m.streaming && runPresentation?.retryable}
							<div class="msg__resume" role="status">
								<span class="msg__resume__label">{runPresentation.label}</span>
								{#if failureReason}
									<span class="msg__resume__reason" data-testid="run-failure-reason">{failureReason}</span>
								{/if}
								{#if onRetryPersisted}
									<button type="button" class="msg__resume__btn msg__resume__btn--primary" onclick={() => onRetryPersisted?.()}>Retry</button>
								{/if}
							</div>
						{:else if m.role === 'assistant' && m.partial && !m.streaming && !m.id.startsWith('tmp-')}
							<div class="msg__resume" role="status">
								<span class="msg__resume__label">Stream interrupted</span>
								{#if onResume}
									<button
										type="button"
										class="msg__resume__btn msg__resume__btn--primary"
										onclick={() => onResume?.(m.id)}
									>
										Resume
									</button>
								{/if}
								{#if onDiscard}
									<button
										type="button"
										class="msg__resume__btn"
										onclick={() => onDiscard?.(m.id)}
									>
										Discard
									</button>
								{/if}
							</div>
						{/if}

						{#if m.role === 'assistant' && failure?.retryable}
							<div class="msg__resume" role="status">
								<span class="msg__resume__label">Send failed</span>
								{#if failureReason}
									<span class="msg__resume__reason" data-testid="run-failure-reason">{failureReason}</span>
								{/if}
								{#if onRetryFailure}
									<button
										type="button"
										class="msg__resume__btn msg__resume__btn--primary"
										onclick={() => onRetryFailure?.()}
									>
										Retry
									</button>
								{/if}
							</div>
						{/if}

						{#if !m.partial &&
							!failure &&
							(m.role === 'assistant' || m.role === 'user') &&
							m.id !== latestReadyAssistant?.id}
							<div class="msg__actions">
								<button
									type="button"
									class="msg__action msg__action--copy {copyFeedback?.id === m.id && copyFeedback.state === 'success'
										? 'msg__action--success'
										: ''} {copyFeedback?.id === m.id && copyFeedback.state === 'error'
										? 'msg__action--error'
										: ''}"
									onclick={() => copy(m)}
									aria-label={copyButtonLabel(m) === 'Copy' ? 'Copy message' : copyButtonLabel(m)}
									title={copyButtonLabel(m) === 'Copy' ? 'Copy message' : copyButtonLabel(m)}
								>
									{#if copyFeedback?.id === m.id && copyFeedback.state === 'success'}
										<span class="msg__action-icon" aria-hidden="true"><Check size="11" strokeWidth={2} /></span>
									{:else}
										<Copy size="11" strokeWidth={1.5} />
									{/if}
									<span aria-live="polite">{copyButtonLabel(m)}</span>
								</button>
								{#if m.role === 'assistant'}
									{#if exportUrl}
										<a
										class="msg__action msg__action--export"
										href={exportUrl}
										download
										onclick={() => void onExportAnswer?.(m.id, exportUrl)}
										aria-label="Export answer as Markdown"
										title="Export answer as Markdown"
									>
										<Download size="11" strokeWidth={1.5} aria-hidden="true" />
										<span>Markdown</span>
									</a>
									{/if}
									{#if onUseAnswer}
										<AnswerActions
											messageId={m.id}
											onSelect={(action) => onUseAnswer?.(action, m.id)}
										/>
									{/if}
								{/if}
								{#if m.role === 'assistant' && m.id === lastAssistantId && onRegenerate}
									<button
										type="button"
										class="msg__action"
										onclick={() => onRegenerate?.()}
										aria-label="Regenerate reply"
										title="Regenerate reply"
									>
										<RotateCcw size="11" strokeWidth={1.5} />
										<span>Regenerate</span>
									</button>
								{/if}
							</div>
						{/if}
					</div>
				</article>
			{/each}
		</div>
	</div>
	{#if latestReadyAssistant}
		<div
			class="answer-utility"
			data-testid="answer-utility-bar"
			aria-label="Latest answer actions"
		>
			<div class="answer-utility__trust">
				<span>{latestReadySources.length === 0 ? 'No sources' : `${latestReadySources.length} source${latestReadySources.length === 1 ? '' : 's'}`}</span>
				{#if latestPrimaryCount > 0}
					<span aria-hidden="true">·</span>
					<span>{latestPrimaryCount} primary</span>
				{/if}
			</div>
			<div class="answer-utility__actions">
				<button
					type="button"
					class="msg__action msg__action--copy {copyFeedback?.id === latestReadyAssistant.id && copyFeedback.state === 'success'
						? 'msg__action--success'
						: ''} {copyFeedback?.id === latestReadyAssistant.id && copyFeedback.state === 'error'
						? 'msg__action--error'
						: ''}"
					onclick={() => copy(latestReadyAssistant)}
					aria-label="Copy answer"
					title="Copy answer"
				>
					{#if copyFeedback?.id === latestReadyAssistant.id && copyFeedback.state === 'success'}
						<span class="msg__action-icon" aria-hidden="true"><Check size="12" strokeWidth={2} /></span>
					{:else}
						<Copy size="12" strokeWidth={1.6} aria-hidden="true" />
					{/if}
					<span aria-live="polite">{copyButtonLabel(latestReadyAssistant)}</span>
				</button>
				{#if latestExportUrl}
					<a
						class="msg__action msg__action--export"
						href={latestExportUrl}
						download
						onclick={() => void onExportAnswer?.(latestReadyAssistant.id, latestExportUrl)}
					>
						<Download size="12" strokeWidth={1.6} aria-hidden="true" />
						<span>Markdown</span>
					</a>
				{/if}
				{#if onUseAnswer}
					<AnswerActions
						messageId={`utility-${latestReadyAssistant.id}`}
						onSelect={(action) => onUseAnswer?.(action, latestReadyAssistant.id)}
					/>
				{/if}
				{#if latestReadyAssistant.id === lastAssistantId && onRegenerate}
					<button
						type="button"
						class="msg__action answer-utility__regenerate"
						onclick={() => onRegenerate?.()}
						aria-label="Regenerate reply"
						title="Regenerate reply"
					>
						<RotateCcw size="12" strokeWidth={1.6} aria-hidden="true" />
						<span>Regenerate</span>
					</button>
				{/if}
			</div>
		</div>
	{/if}
	{#if showJumpLatest}
		<button
			type="button"
			class="thread__jump"
			transition:fly={{ y: 8, duration: 180, easing: cubicOut }}
			onclick={jumpToLatest}
			aria-label="Jump to latest message"
		>
			<ArrowDown size="14" strokeWidth={1.8} aria-hidden="true" />
			<span>Jump to latest</span>
		</button>
	{/if}
</div>

{#if selectedEvidence}
	<EvidencePreview
		citation={selectedEvidence.citation}
		returnFocus={selectedEvidence.trigger}
		onClose={closeEvidence}
	/>
{/if}

<style>
	.thread-shell {
		position: relative;
		flex: 1;
		min-height: 0;
		/* Never let a sibling pane squeeze the thread: 380px of message content
		 * plus the 48px inner padding and 44px avatar column + gap. */
		min-width: min(100%, 472px);
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
	}
	.history-control,
	.history-gap {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 40px;
		margin: 8px auto;
		padding: 6px 8px 6px 14px;
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-md);
		background: var(--bg-surface);
		box-shadow: var(--shadow-1);
		color: var(--fg-2);
		font-family: var(--font-body);
		font-size: 13px;
		text-align: center;
	}
	.history-control--error {
		color: var(--fg-danger, #b42318);
	}
	.history-control__button {
		min-height: 28px;
		padding: 0 10px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--fg-1);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}
	@media (hover: hover) {
		.history-control__button:hover:not(:disabled) {
			background: var(--bg-raised);
			border-color: var(--border-strong);
		}
	}
	.history-control__button:active:not(:disabled) {
		transform: scale(0.97);
	}
	.history-control__button:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}
	.history-control,
	.history-gap {
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.history-control__button:disabled {
		cursor: wait;
		opacity: 0.65;
	}
	.history-gap {
		justify-content: space-between;
		border-style: dashed;
		color: var(--fg-3);
	}
	.answer-utility {
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px max(24px, calc((100% - 880px) / 2 + 24px)) 0;
		border-top: 0;
		background: var(--bg-surface);
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.answer-utility__trust,
	.answer-utility__actions {
		display: flex;
		align-items: center;
		gap: 5px;
	}
	.answer-utility__trust {
		font-family: var(--font-body);
		font-size: 12.5px;
		font-weight: 500;
		color: var(--fg-3);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.answer-utility :global(.msg__action),
	.answer-utility :global(.answer-actions__trigger) {
		min-height: 30px;
		opacity: 1;
	}
	.thread__jump {
		position: absolute;
		left: 50%;
		bottom: 14px;
		transform: translateX(-50%);
		z-index: 5;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 34px;
		border: 1px solid transparent;
		border-radius: var(--radius-pill);
		background: var(--accent);
		color: var(--fg-on-accent, #fff);
		box-shadow: var(--shadow-pop);
		padding: 0 14px;
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-fast) var(--ease-std);
	}
	@media (hover: hover) {
		.thread__jump:hover {
			background: var(--accent-hover);
			box-shadow: var(--shadow-3);
		}
	}
	.thread__jump:active {
		background: var(--accent-press);
		box-shadow: var(--shadow-1);
	}
	.thread__jump:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus), var(--shadow-2);
	}
	.thread--contained .msg--deferred {
		content-visibility: auto;
		contain-intrinsic-size: auto 120px;
	}
	.thread--contained .msg--deferred.msg--assistant {
		contain-intrinsic-size: auto 220px;
	}
	.thread--contained .msg--deferred.msg--user {
		contain-intrinsic-size: auto 72px;
	}

	:global(.msg__img-link) {
		display: inline-block;
		margin: 6px 6px 0 0;
	}
	:global(.msg__img) {
		max-width: 320px;
		max-height: 320px;
		width: auto;
		height: auto;
		display: block;
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-md);
		cursor: zoom-in;
		background: var(--bg-raised);
	}
	:global(.msg__action--error) {
		color: var(--danger-fg, #b34040);
	}
	:global(a.msg__action) {
		text-decoration: none;
	}
	@media (max-width: 620px), (orientation: landscape) and (max-width: 1024px) and (max-height: 600px) {
		.answer-utility {
			padding: 6px 10px;
			overflow-x: auto;
			justify-content: flex-start;
		}
		.answer-utility :global(.msg__action),
		.answer-utility :global(.answer-actions__trigger) {
			min-height: 44px;
		}
		.answer-utility__regenerate {
			min-width: 44px;
			justify-content: center;
			padding-inline: 0;
		}
		.answer-utility__trust {
			display: none;
		}
		.answer-utility__actions {
			min-width: max-content;
		}
		.answer-utility__regenerate span {
			display: none;
		}
		.thread__jump {
			bottom: 58px;
			min-height: 38px;
		}
	}
</style>
