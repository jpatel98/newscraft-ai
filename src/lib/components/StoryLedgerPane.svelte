<script lang="ts">
	import { isCitationUrl, type CitationRecord } from '@newscraft/shared';
	import { resolvableCitationRecordForNumber } from '$lib/utils/tool-metadata';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { crossfade, fade, fly, slide } from 'svelte/transition';
	import ChevronDown from 'lucide-svelte/icons/chevron-down';
	import Copy from 'lucide-svelte/icons/copy';
	import RefreshCw from 'lucide-svelte/icons/refresh-cw';
	import X from 'lucide-svelte/icons/x';
	import EvidencePreview from './EvidencePreview.svelte';
	import { attributionFor, publisherName } from '$lib/utils/claim-air';
	import { COPY_FORMAT_LABELS, COPY_FORMATS, type CopyFormat } from '$lib/utils/ledger-copy';
	import { LEDGER_STATUSES, type LedgerStatus } from '$lib/utils/story-ledger';
	import {
		CHECK_REASON,
		groupLedgerClaims,
		LEDGER_STATUS_LABELS,
		ledgerBrief,
		ledgerChangeLines,
		type StoryClaimReviewInput,
		type StoryLedgerChangeView,
		type StoryLedgerClaimView,
		type StoryLedgerSourceView
	} from '$lib/utils/story-ledger-view';

	interface Props {
		claims: StoryLedgerClaimView[];
		/** Title of the chat these claims belong to; the ledger is per chat. */
		title?: string;
		/** Citation map for the thread, keyed by citation number (fallback for claims without resolved sources). */
		citations?: CitationRecord[];
		/** Ledger events since the person last looked. */
		changes?: StoryLedgerChangeView[];
		loading?: boolean;
		error?: string | null;
		onRefresh?: () => void;
		/** Saves a person's call on one claim; rejects when the save failed. */
		onReview?: (claimId: string, review: StoryClaimReviewInput) => Promise<void>;
		/** The person has seen the listed changes. */
		onMarkSeen?: () => void;
		/** Writes broadcast copy from the ledger; rejects with a message to show. */
		onWriteCopy?: (format: CopyFormat) => Promise<WrittenCopy>;
		onClose: () => void;
		/** Phone layout: a bottom sheet that drags between half and full height,
		 * with swipe on a claim to mark it checked or flag it. */
		sheet?: boolean;
	}

	interface WrittenCopy {
		text: string;
		repaired: number;
		withheld: number;
	}

	let {
		claims,
		title = '',
		citations = [],
		changes = [],
		loading = false,
		error = null,
		onRefresh,
		onReview,
		onMarkSeen,
		onWriteCopy,
		onClose,
		sheet = false
	}: Props = $props();
	let draft = $state<(WrittenCopy & { format: CopyFormat }) | null>(null);
	let writing = $state<CopyFormat | null>(null);
	let writeError = $state<string | null>(null);
	let draftCopied = $state(false);
	const airReady = $derived(claims.filter((claim) => !claim.needs_check && ['confirmed', 'reported', 'alleged'].includes(claim.status)).length);

	async function writeCopy(format: CopyFormat) {
		if (!onWriteCopy || writing) return;
		writing = format;
		writeError = null;
		draftCopied = false;
		try {
			draft = { ...(await onWriteCopy(format)), format };
		} catch (err) {
			writeError = err instanceof Error && err.message ? err.message : "Couldn't write copy. Try again.";
		} finally {
			writing = null;
		}
	}

	async function copyDraft() {
		if (!draft) return;
		try {
			await navigator.clipboard.writeText(draft.text);
			draftCopied = true;
		} catch {
			writeError = 'Copy failed. Select the text instead.';
		}
	}
	let savingId = $state<string | null>(null);
	let reviewError = $state<{ id: string; message: string } | null>(null);
	let openChecksOnly = $state(false);
	let copyState = $state<'idle' | 'success' | 'error'>('idle');
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	let selectedEvidence = $state<{ citation: CitationRecord; trigger: HTMLElement } | null>(null);

	const groups = $derived(groupLedgerClaims(claims, { openChecksOnly }));
	/** Every claim by air bucket, unfiltered: drives the summary bar under the title. */
	const summary = $derived(groupLedgerClaims(claims));

	// ---- Motion ----
	// Svelte transitions run on the Web Animations API, which the global
	// reduced-motion CSS rule does not reach, so gate their durations here.
	const reduceMotion =
		typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	const ms = (duration: number) => (reduceMotion ? 0 : duration);
	/** Claims glide from their old group to the new one when their status changes. */
	const [send, receive] = crossfade({
		duration: (distance) => ms(Math.min(320, Math.max(200, Math.sqrt(distance) * 14))),
		easing: cubicOut,
		fallback: () => ({
			duration: ms(180),
			easing: cubicOut,
			css: (t) => `opacity: ${t}; transform: translateY(${(1 - t) * 6}px)`
		})
	});
	/** The claim a person just changed: highlighted briefly where it lands. */
	let flashId = $state<string | null>(null);
	let flashTimer: ReturnType<typeof setTimeout> | null = null;
	function flash(claimId: string) {
		flashId = claimId;
		if (flashTimer) clearTimeout(flashTimer);
		flashTimer = setTimeout(() => (flashId = null), 1200);
	}
	const openCheckCount = $derived(claims.filter((claim) => claim.needs_check).length);
	const changeLines = $derived(ledgerChangeLines(changes, claims));
	const citationByNumber = $derived(
		new Map(citations.map((citation) => [citation.citationNumber, resolvableCitationRecordForNumber(citations, citation.citationNumber)]))
	);

	/** A claim's chips: its own resolved sources, else the thread's citation map. */
	function chipsFor(claim: StoryLedgerClaimView): { n: number; label: string; citation: CitationRecord | null }[] {
		if (claim.sources?.length) {
			return claim.sources.map((source) => ({ n: source.n, label: publisherName(source.host), citation: asCitation(source) }));
		}
		return claim.citations.map((n) => ({ n, label: '', citation: citationByNumber.get(n) ?? null }));
	}

	function asCitation(source: StoryLedgerSourceView): CitationRecord | null {
		if (!isCitationUrl(source.url)) return null;
		const known = resolvableCitationRecordForNumber(citations.filter((citation) => citation.url === source.url), source.n);
		return (
			known ?? {
				citationNumber: source.n,
				title: source.host,
				url: source.url,
				domain: source.host,
				publicationDate: source.date || null,
				sourceType: source.tier === 'official' ? 'official' : source.tier === 'aggregator' ? 'aggregator' : 'news_report',
				supportingExcerpt: ''
			}
		);
	}

	function setCopyState(state: 'success' | 'error') {
		copyState = state;
		if (copyTimer) clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copyState = 'idle'), 1600);
	}

	async function review(claimId: string, input: StoryClaimReviewInput) {
		if (!onReview || savingId) return;
		savingId = claimId;
		reviewError = null;
		try {
			await onReview(claimId, input);
			flash(claimId);
		} catch {
			reviewError = { id: claimId, message: "Couldn't save that. Try again." };
		} finally {
			savingId = null;
		}
	}

	function reviewedWhen(iso: string | null | undefined): string {
		if (!iso) return '';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
	}

	// ---- Bottom sheet (phone) ----
	const SWIPE_COMMIT_PX = 90;
	let pane: HTMLElement | undefined = $state();
	let snap = $state<'half' | 'full'>('half');
	let dragHeight = $state<number | null>(null);
	let drag: { pointerId: number; startY: number; startHeight: number; moved: boolean } | null = null;

	function fullHeight(): number {
		const viewport = window.visualViewport?.height ?? window.innerHeight;
		return Math.max(200, viewport - 24);
	}

	function onGrabDown(event: PointerEvent) {
		if (!sheet || !pane) return;
		drag = {
			pointerId: event.pointerId,
			startY: event.clientY,
			startHeight: pane.getBoundingClientRect().height,
			moved: false
		};
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function onGrabMove(event: PointerEvent) {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const dy = event.clientY - drag.startY;
		if (Math.abs(dy) > 4) drag.moved = true;
		if (drag.moved) dragHeight = Math.min(fullHeight(), Math.max(60, drag.startHeight - dy));
	}

	function onGrabUp(event: PointerEvent) {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const { moved, startHeight } = drag;
		drag = null;
		const height = dragHeight;
		dragHeight = null;
		if (!moved || height === null) {
			snap = snap === 'half' ? 'full' : 'half';
			return;
		}
		const full = fullHeight();
		const half = full * 0.6;
		if (height < Math.min(half, startHeight) * 0.65) onClose();
		else snap = height > (half + full) / 2 ? 'full' : 'half';
	}

	let swipe = $state<{ id: string; dx: number } | null>(null);
	let swipeStart: { id: string; pointerId: number; x: number; y: number; active: boolean } | null = null;

	function onClaimDown(event: PointerEvent, id: string) {
		if (!sheet || !onReview || savingId || (event.target as HTMLElement).closest('button, select, a')) return;
		swipeStart = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
	}

	function onClaimMove(event: PointerEvent) {
		if (!swipeStart || event.pointerId !== swipeStart.pointerId) return;
		const dx = event.clientX - swipeStart.x;
		const dy = event.clientY - swipeStart.y;
		if (!swipeStart.active) {
			if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
				swipeStart = null;
				return;
			}
			if (Math.abs(dx) < 10) return;
			swipeStart.active = true;
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		}
		swipe = { id: swipeStart.id, dx: Math.max(-140, Math.min(140, dx)) };
	}

	function onClaimUp(event: PointerEvent, claim: StoryLedgerClaimView) {
		if (!swipeStart || event.pointerId !== swipeStart.pointerId) return;
		const dx = swipe?.id === claim.id ? swipe.dx : 0;
		swipeStart = null;
		swipe = null;
		if (dx >= SWIPE_COMMIT_PX && claim.needs_check) void review(claim.id, { needs_check: false });
		else if (dx <= -SWIPE_COMMIT_PX && !claim.needs_check) void review(claim.id, { needs_check: true });
	}

	function cancelSwipe() {
		swipeStart = null;
		swipe = null;
	}

	async function copyBrief() {
		try {
			if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
			await navigator.clipboard.writeText(ledgerBrief(claims));
			setCopyState('success');
		} catch {
			setCopyState('error');
		}
	}
</script>

<aside
	bind:this={pane}
	class="story-pane"
	class:story-pane--sheet={sheet}
	class:story-pane--dragging={dragHeight !== null}
	data-testid="story-ledger-pane"
	data-snap={sheet ? snap : undefined}
	style={dragHeight !== null ? `height: ${dragHeight}px` : undefined}
	aria-label="Story ledger"
>
	{#if sheet}
		<button
			type="button"
			class="story-pane__grab"
			aria-label={snap === 'half' ? 'Expand story ledger' : 'Shrink story ledger'}
			onclick={(event) => event.preventDefault()}
			onpointerdown={onGrabDown}
			onpointermove={onGrabMove}
			onpointerup={onGrabUp}
			onpointercancel={() => {
				drag = null;
				dragHeight = null;
			}}
			onkeydown={(event) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					snap = snap === 'half' ? 'full' : 'half';
				}
			}}
		><span aria-hidden="true"></span></button>
	{/if}
	<header class="story-pane__header">
		<div class="story-pane__heading">
			<div class="story-pane__eyebrow">Story ledger · this chat</div>
			<h2 title={title || undefined}>{title || 'Untitled chat'}</h2>
			{#if summary.length}
				<div
					class="story-summary"
					data-testid="story-ledger-summary"
					role="img"
					aria-label={summary.map((group) => `${group.claims.length} ${group.label}`).join(', ')}
				>
					<div class="story-summary__bar">
						{#each summary as group (group.bucket)}
							<span
								class="story-summary__segment story-summary__segment--{group.bucket}"
								style="flex-grow: {group.claims.length}"
								title="{group.claims.length} {group.label}"
							></span>
						{/each}
					</div>
					<div class="story-summary__legend" aria-hidden="true">
						{#each summary as group (group.bucket)}
							<span class="story-summary__key story-summary__key--{group.bucket}">{group.claims.length} {group.label}</span>
						{/each}
					</div>
				</div>
			{/if}
		</div>
		<div class="story-pane__header-actions">
			{#if onRefresh}
				<button
					type="button"
					class="story-pane__icon"
					class:story-pane__icon--spinning={loading}
					onclick={onRefresh}
					disabled={loading}
					aria-label="Refresh story ledger"
				>
					<RefreshCw size="14" strokeWidth={1.8} aria-hidden="true" />
				</button>
			{/if}
			<button type="button" class="story-pane__icon" onclick={onClose} aria-label="Close story pane">
				<X size="16" strokeWidth={1.8} aria-hidden="true" />
			</button>
		</div>
	</header>

	<div class="story-pane__toolbar">
		<label class="story-pane__toggle">
			<input type="checkbox" bind:checked={openChecksOnly} />
			<span>Open checks only</span>
			<span class="story-pane__count">{openCheckCount}</span>
		</label>
		<span class="story-pane__status" role="status">
			{#if loading}Updating…{:else}{claims.length} claim{claims.length === 1 ? '' : 's'}{/if}
		</span>
	</div>

	<div class="story-pane__body">
		{#if changeLines.length && !openChecksOnly}
			<section
				class="story-changes"
				data-testid="story-ledger-changes"
				aria-label="Changed since you last looked"
				transition:slide={{ duration: ms(200), easing: cubicOut }}
			>
				<div class="story-changes__head">
					<h3>Changed since you last looked<span>{changeLines.length}</span></h3>
					{#if onMarkSeen}
						<button type="button" class="story-claim__action" onclick={onMarkSeen}>Mark as seen</button>
					{/if}
				</div>
				<ul>
					{#each changeLines as line, index (`${line.claimId}-${index}`)}
						<li><span class="story-changes__what">{line.what}</span> {line.claim}</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if error}
			<p class="story-pane__empty" role="alert">{error}</p>
		{:else if loading && !claims.length}
			<div class="story-skeleton" aria-hidden="true">
				<span class="story-skeleton__title"></span>
				{#each [0, 1, 2] as row (row)}
					<div class="story-skeleton__row">
						<span></span><span></span><span class="story-skeleton__meta"></span>
					</div>
				{/each}
			</div>
		{:else if !claims.length}
			<p class="story-pane__empty">No facts recorded in this chat yet. The ledger fills as answers here are researched.</p>
		{:else if !groups.length}
			<p class="story-pane__empty">No claims need a check right now.</p>
		{:else}
			{#each groups as group (group.bucket)}
				<section
					class="story-group"
					aria-label={group.label}
					data-bucket={group.bucket}
					transition:fade|global={{ duration: ms(160) }}
				>
					<h3 class="story-group__title story-group__title--{group.bucket}">
						{group.label}<span>{group.claims.length}</span>
					</h3>
					<ul>
						{#each group.claims as claim (claim.id)}
							{@const attribution = attributionFor(claim)}
							{@const dx = swipe?.id === claim.id ? swipe.dx : 0}
							<li
								class="story-claim-row"
								in:receive|global={{ key: claim.id }}
								out:send|global={{ key: claim.id }}
								animate:flip={{ duration: ms(220), easing: cubicOut }}
							>
								{#if sheet && onReview && dx !== 0}
									<span
										class="story-claim__swipe-hint story-claim__swipe-hint--{dx > 0 ? 'check' : 'flag'}"
										class:story-claim__swipe-hint--ready={Math.abs(dx) >= SWIPE_COMMIT_PX &&
											(dx > 0 ? claim.needs_check : !claim.needs_check)}
										aria-hidden="true"
									>{dx > 0
											? claim.needs_check ? 'Mark checked' : 'Already checked'
											: claim.needs_check ? 'Already flagged' : 'Flag for check'}</span>
								{/if}
								<div
									class="story-claim"
									data-testid="story-claim"
									class:story-claim--swiping={dx !== 0}
									class:story-claim--flash={flashId === claim.id}
									class:story-claim--saving={savingId === claim.id}
									style={dx !== 0 ? `transform: translateX(${dx}px)` : undefined}
									onpointerdown={(event) => onClaimDown(event, claim.id)}
									onpointermove={onClaimMove}
									onpointerup={(event) => onClaimUp(event, claim)}
									onpointercancel={cancelSwipe}
									role="group"
									aria-label={claim.claim}
								>
								<p class="story-claim__text">{claim.claim}</p>
								{#if attribution.required && attribution.phrase && claim.status !== 'unverified' && claim.status !== 'retracted'}
									<p class="story-claim__say" data-testid="story-claim-say">Say: “{attribution.phrase}”</p>
								{/if}
								<div class="story-claim__meta">
									{#if !onReview}
										<!-- With review controls, the status picker below shows the status. -->
										<span class="story-claim__status-tag story-claim__status-tag--{claim.status}">{LEDGER_STATUS_LABELS[claim.status]}</span>
									{/if}
									{#if claim.suggested_status && claim.suggested_status !== claim.status && !claim.reviewed_by}
										<span title="What the research said before the sources were weighed">model said {LEDGER_STATUS_LABELS[claim.suggested_status].toLowerCase()}</span>
									{/if}
									{#if claim.attributed_to}<span>per {claim.attributed_to}</span>{/if}
									{#if claim.date}<span>{claim.date}</span>{/if}
									{#each chipsFor(claim) as chip, index (`${chip.n}-${index}`)}
										{#if chip.citation}
											{@const citation = chip.citation}
											<button
												type="button"
												class="story-claim__chip"
												aria-label={`Open source ${chip.n}`}
												onclick={(event) =>
													(selectedEvidence = {
														citation,
														trigger: event.currentTarget as HTMLElement
													})}
											>[{chip.n}]{chip.label ? ` ${chip.label}` : ''}</button>
										{:else}
											<span class="story-claim__chip story-claim__chip--plain">[{chip.n}]</span>
										{/if}
									{/each}
									{#if claim.needs_check}<span class="story-claim__check">needs check{claim.check_reason && CHECK_REASON[claim.check_reason] ? `: ${CHECK_REASON[claim.check_reason]}` : ''}</span>{/if}
								</div>
								{#if claim.reviewed_by}
									<p class="story-claim__reviewed">
										Checked by {claim.reviewed_by}{#if reviewedWhen(claim.reviewed_at)}, {reviewedWhen(claim.reviewed_at)}{/if}
									</p>
								{/if}
								{#if onReview}
									<div class="story-claim__actions">
										<span class="story-claim__status-wrap story-claim__status-wrap--{claim.status}">
											<select
												class="story-claim__status"
												aria-label="Change status"
												value={claim.status}
												disabled={savingId !== null}
												onchange={(event) => {
													const next = (event.currentTarget as HTMLSelectElement).value as LedgerStatus;
													if (next !== claim.status) void review(claim.id, { status: next });
												}}
											>
												{#each LEDGER_STATUSES as status (status)}
													<option value={status}>{LEDGER_STATUS_LABELS[status]}</option>
												{/each}
											</select>
											<ChevronDown size="12" strokeWidth={2} aria-hidden="true" />
										</span>
										<button
											type="button"
											class="story-claim__action"
											class:story-claim__action--primary={claim.needs_check}
											disabled={savingId !== null}
											onclick={() => review(claim.id, { needs_check: !claim.needs_check })}
										>{claim.needs_check ? 'Mark checked' : 'Flag for check'}</button>
										{#if savingId === claim.id}<span class="story-claim__saving" role="status" in:fade={{ duration: ms(120) }}>Saving…</span>{/if}
									</div>
									{#if reviewError?.id === claim.id}
										<p class="story-claim__error" role="alert" in:fly={{ y: -4, duration: ms(160) }}>{reviewError.message}</p>
									{/if}
								{/if}
								</div>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		{/if}
	</div>

	<footer class="story-pane__footer">
		{#if draft}
			<section
				class="story-draft"
				data-testid="story-copy-draft"
				aria-label="{COPY_FORMAT_LABELS[draft.format]} draft"
				in:fly={{ y: 8, duration: ms(200), easing: cubicOut }}
				out:fade={{ duration: ms(120) }}
			>
				<div class="story-draft__head">
					<span>{COPY_FORMAT_LABELS[draft.format]} from the ledger</span>
					<button type="button" class="story-pane__icon" onclick={() => (draft = null)} aria-label="Close draft">
						<X size="13" strokeWidth={1.8} aria-hidden="true" />
					</button>
				</div>
				<p class="story-draft__text" data-testid="story-copy-text">{draft.text}</p>
				<p class="story-draft__note">
					{#if draft.repaired}Attribution put back in {draft.repaired} sentence{draft.repaired === 1 ? '' : 's'}. {/if}{#if draft.withheld}Leaves out {draft.withheld} claim{draft.withheld === 1 ? '' : 's'} not ready for air.{/if}
				</p>
				<button type="button" class="story-pane__button" onclick={copyDraft}>
					<Copy size="14" strokeWidth={1.7} aria-hidden="true" />
					<span aria-live="polite">{draftCopied ? 'Copied' : 'Copy draft'}</span>
				</button>
			</section>
		{/if}
		{#if writeError}<p class="story-draft__error" role="alert" in:fade={{ duration: ms(160) }}>{writeError}</p>{/if}
		<div class="story-pane__actions">
		{#if onWriteCopy}
			<span class="story-pane__write-label">Write</span>
			{#each COPY_FORMATS as format (format)}
				<button
					type="button"
					class="story-pane__button"
					data-testid="story-write-{format}"
					onclick={() => void writeCopy(format)}
					disabled={!airReady || writing !== null}
				>{writing === format ? 'Writing…' : COPY_FORMAT_LABELS[format]}</button>
			{/each}
		{/if}
		<button type="button" class="story-pane__button" onclick={copyBrief} disabled={!claims.length}>
			<Copy size="14" strokeWidth={1.7} aria-hidden="true" />
			<span aria-live="polite">
				{copyState === 'success' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy as brief'}
			</span>
		</button>
		</div>
	</footer>
</aside>

{#if selectedEvidence}
	<EvidencePreview
		citation={selectedEvidence.citation}
		returnFocus={selectedEvidence.trigger}
		onClose={() => (selectedEvidence = null)}
	/>
{/if}

<style>
	.story-pane {
		flex: 1 1 auto;
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
		min-height: 0;
		overflow-wrap: anywhere;
		display: grid;
		grid-template-rows: auto auto minmax(0, 1fr) auto;
		border-left: var(--rule-ink);
		background: var(--bg-surface);
		color: var(--fg-1);
		animation: nc-slide-in-right var(--dur-slow) var(--ease-emphasized) both;
	}
	.story-pane__header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-4) 18px 14px;
		border-top: 3px solid var(--ink-900);
	}
	.story-pane__heading {
		flex: 1 1 auto;
		min-width: 0;
	}
	.story-pane__header-actions { display: flex; gap: 6px; }
	.story-pane__eyebrow {
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		color: var(--accent);
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.story-pane h2 {
		margin: 6px 0 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-display);
		font-size: 20px;
		font-weight: 800;
		line-height: 1.15;
		letter-spacing: -0.02em;
	}

	/* ---- Status summary: one bar, one segment per air bucket ---- */
	.story-summary {
		margin-top: 12px;
		display: grid;
		gap: 8px;
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.story-summary__bar {
		display: flex;
		gap: 2px;
		height: 6px;
		overflow: hidden;
		border-radius: var(--radius-0);
		background: var(--bg-sunken);
	}
	.story-summary__segment {
		flex: 1 1 0;
		min-width: 6px;
		background: currentColor;
		transition: flex-grow var(--dur-slow) var(--ease-std);
	}
	.story-summary__legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
		color: var(--fg-2);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.story-summary__key { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
	.story-summary__key::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: var(--radius-0);
		background: var(--key-color, currentColor);
	}
	/* Same colours as the Story button's meter: green airs, blue airs with attribution, red holds, amber needs a look. */
	.story-summary__segment--safe { color: var(--signal-500); }
	.story-summary__segment--careful { color: var(--cobalt-500); }
	.story-summary__segment--hold { color: var(--flag-500); }
	.story-summary__segment--check { color: var(--caution-500); }
	.story-summary__key--safe { --key-color: var(--signal-500); }
	.story-summary__key--careful { --key-color: var(--cobalt-500); }
	.story-summary__key--hold { --key-color: var(--flag-500); }
	.story-summary__key--check { --key-color: var(--caution-500); }

	/* ---- Buttons ---- */
	.story-pane__icon {
		width: 32px;
		height: 32px;
		flex: 0 0 32px;
		display: grid;
		place-items: center;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		color: var(--fg-1);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	.story-pane__icon--spinning :global(svg) { animation: story-spin 900ms linear infinite; }
	@keyframes story-spin { to { transform: rotate(360deg); } }
	.story-pane__button {
		min-height: 34px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 12px;
		border: 1px solid var(--ink-900);
		border-radius: var(--radius-0);
		background: var(--ink-900);
		color: var(--fg-inverse);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	.story-pane__button:disabled,
	.story-pane__icon:disabled { opacity: 0.4; cursor: default; }
	@media (hover: hover) {
		.story-pane__icon:hover:not(:disabled) {
			border-color: var(--ink-900);
			background: var(--bg-raised);
			color: var(--fg-1);
		}
		.story-pane__button:hover:not(:disabled) {
			border-color: var(--accent);
			background: var(--accent);
			color: var(--fg-on-accent);
		}
	}
	.story-pane__icon:active:not(:disabled) { transform: scale(0.96); background: var(--bg-sunken); }
	.story-pane__button:active:not(:disabled) { transform: scale(0.97); border-color: var(--accent-press); background: var(--accent-press); }

	/* ---- Toolbar ---- */
	.story-pane__toolbar {
		min-height: 36px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 6px 18px;
		border-top: 1px solid var(--border-soft);
		border-bottom: var(--rule-ink);
		background: var(--bg-page);
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-2);
	}
	.story-pane__toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		cursor: pointer;
		color: var(--fg-1);
	}
	.story-pane__toggle input { accent-color: var(--accent); margin: 0; }
	.story-pane__toggle input:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	.story-pane__count {
		min-width: 18px;
		padding: 1px 6px;
		border-radius: var(--radius-pill);
		background: var(--ink-900);
		color: var(--fg-inverse);
		font-weight: 700;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.story-pane__status { font-variant-numeric: tabular-nums; }

	/* ---- Body ---- */
	.story-pane__body {
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-4) 18px var(--space-5);
		background: var(--bg-page);
		font-size: 14px;
		line-height: 1.5;
	}
	.story-pane__empty {
		margin: 0;
		padding: var(--space-6) var(--space-2);
		color: var(--fg-3);
		font-size: 13px;
		text-align: center;
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}

	/* Loading skeleton */
	.story-skeleton { display: grid; gap: 10px; }
	.story-skeleton span,
	.story-skeleton__title {
		display: block;
		height: 10px;
		border-radius: var(--radius-0);
		background: linear-gradient(90deg, var(--bg-raised) 0%, var(--bg-sunken) 50%, var(--bg-raised) 100%);
		background-size: 200% 100%;
		animation: nc-shimmer 1.4s linear infinite;
	}
	.story-skeleton__title { width: 30%; height: 8px; }
	.story-skeleton__row {
		display: grid;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
	}
	.story-skeleton__row span:nth-child(2) { width: 82%; }
	.story-skeleton__row .story-skeleton__meta { width: 44%; height: 8px; }

	/* Groups */
	/* Wire-board slugs: each air bucket gets a solid status label with its count. */
	.story-group + .story-group { margin-top: 22px; }
	.story-group ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
	.story-group__title {
		--group-color: var(--ink-900);
		--group-fg: var(--fg-inverse);
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 28px;
		margin: 0 0 10px;
		padding: 0 6px 0 10px;
		background: var(--group-color);
		color: var(--group-fg);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.story-group__title span {
		margin-left: auto;
		min-width: 20px;
		padding: 1px 7px;
		border-radius: var(--radius-pill);
		background: var(--bg-surface);
		color: var(--ink-900);
		font-weight: 800;
		letter-spacing: 0;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	/* Same colours as the Story button's meter: green airs, blue airs with attribution, red holds, amber needs a look. */
	.story-group__title--safe { --group-color: var(--signal-500); }
	.story-group__title--careful { --group-color: var(--cobalt-500); }
	.story-group__title--hold { --group-color: var(--flag-500); }
	.story-group__title--check { --group-color: var(--caution-500); --group-fg: var(--ink-900); }

	/* Changes since last look */
	.story-changes {
		margin-bottom: 20px;
		padding: 10px 12px;
		border: var(--rule-ink-thin);
		border-left: 4px solid var(--accent);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		font-size: 12.5px;
	}
	.story-changes__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.story-changes h3 {
		display: flex;
		gap: 8px;
		margin: 0;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.story-changes h3 span { color: var(--fg-2); font-weight: 600; font-variant-numeric: tabular-nums; }
	.story-changes ul { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
	.story-changes__what { font-family: var(--font-mono); font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: var(--accent-fg); }

	/* Claim rows */
	.story-claim-row { position: relative; }
	.story-claim {
		position: relative;
		padding: 12px 14px;
		border: 1px solid var(--ink-300);
		border-left: 3px solid var(--claim-bar, var(--ink-900));
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		transition:
			border-color var(--dur-fast) var(--ease-out),
			background-color var(--dur-base) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}
	.story-group[data-bucket='safe'] .story-claim { --claim-bar: var(--signal-500); }
	.story-group[data-bucket='careful'] .story-claim { --claim-bar: var(--cobalt-500); }
	.story-group[data-bucket='hold'] .story-claim { --claim-bar: var(--flag-500); }
	.story-group[data-bucket='check'] .story-claim { --claim-bar: var(--caution-500); }
	@media (hover: hover) {
		.story-claim:hover { border-color: var(--ink-900); border-left-color: var(--claim-bar, var(--ink-900)); }
	}
	.story-claim:focus-within { border-color: var(--ink-900); border-left-color: var(--claim-bar, var(--ink-900)); }
	.story-claim--saving { opacity: 0.72; }
	.story-claim--flash { animation: story-claim-flash 1.1s var(--ease-out); }
	@keyframes story-claim-flash {
		0%, 25% {
			background-color: var(--accent-soft);
			border-color: var(--cobalt-300);
			box-shadow: inset 2px 0 0 var(--accent);
		}
		100% { box-shadow: inset 2px 0 0 transparent; }
	}
	.story-claim__text {
		margin: 0;
		font-family: var(--font-serif);
		font-size: 16px;
		line-height: 1.5;
		color: var(--fg-1);
	}
	.story-claim__say {
		margin: 6px 0 0;
		padding-left: 8px;
		border-left: 2px solid var(--cobalt-300);
		font-size: 12.5px;
		font-weight: 600;
		line-height: 1.45;
		color: var(--cobalt-700);
	}
	.story-claim__status-tag { font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: var(--fg-1); }
	.story-claim__status-tag--retracted { text-decoration: line-through; }
	.story-claim__meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		margin-top: 8px;
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--fg-2);
	}
	.story-claim__chip {
		padding: 1px 5px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		color: var(--accent-fg);
		font-weight: 700;
		font: inherit;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	@media (hover: hover) {
		.story-claim__chip:not(.story-claim__chip--plain):hover { border-color: var(--accent); background: var(--accent); color: var(--fg-on-accent); }
	}
	.story-claim__chip:not(.story-claim__chip--plain):active { transform: scale(0.95); }
	.story-claim__chip--plain { color: var(--fg-3); font-weight: 500; cursor: default; }
	.story-claim__check {
		padding: 1px 6px;
		border-radius: var(--radius-0);
		background: var(--caution-500);
		color: var(--ink-900);
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.story-claim__reviewed {
		margin: 6px 0 0;
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--fg-3);
	}
	.story-claim__actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--border-soft);
	}
	.story-claim__action,
	.story-claim__status {
		min-height: 30px;
		padding: 0 10px;
		border: 1px solid var(--ink-900);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	.story-claim__action { margin-left: auto; }
	/* The one action the claim is waiting on is the solid ink button. */
	.story-claim__action--primary {
		border-color: var(--ink-900);
		background: var(--ink-900);
		color: var(--fg-inverse);
		font-weight: 800;
	}
	/* Status picker reads as the claim's status tag, with a quiet chevron. */
	.story-claim__status-wrap {
		position: relative;
		display: inline-flex;
		align-items: center;
		color: var(--fg-1);
	}
	.story-claim__status-wrap :global(svg) {
		position: absolute;
		right: 8px;
		pointer-events: none;
	}
	.story-claim__status {
		appearance: none;
		-webkit-appearance: none;
		padding-right: 26px;
		border-color: var(--border-strong);
		background: var(--bg-page);
		color: inherit;
		font-weight: 800;
	}
	.story-claim__status-wrap--retracted .story-claim__status { text-decoration: line-through; }
	@media (hover: hover) {
		.story-claim__action:hover:not(:disabled):not(.story-claim__action--primary),
		.story-claim__status:hover:not(:disabled) { border-color: var(--ink-900); background: var(--bg-raised); color: var(--fg-1); }
		.story-claim__action--primary:hover:not(:disabled) { border-color: var(--accent); background: var(--accent); color: var(--fg-on-accent); }
	}
	.story-claim__action:active:not(:disabled),
	.story-claim__status:active:not(:disabled) { transform: scale(0.97); }
	.story-claim__action--primary:active:not(:disabled) { background: var(--accent-press); border-color: var(--accent-press); }
	.story-claim__action:disabled,
	.story-claim__status:disabled { opacity: 0.5; cursor: default; }
	.story-claim__action:focus-visible,
	.story-claim__status:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	.story-claim__saving { font-family: var(--font-mono); font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--fg-2); }
	.story-claim__saving::before {
		content: '';
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-right: 6px;
		border-radius: var(--radius-0);
		background: var(--accent);
		vertical-align: middle;
		animation: nc-pulse-dot 1s var(--ease-std) infinite;
	}
	.story-claim__error { margin: 6px 0 0; font-size: 12px; color: var(--danger-fg, var(--flag-700)); }

	/* ---- Footer ---- */
	.story-pane__footer {
		display: grid;
		gap: 10px;
		padding: var(--space-3) 18px calc(var(--space-3) + env(safe-area-inset-bottom, 0px));
		border-top: var(--rule-ink);
		background: var(--bg-surface);
	}
	.story-pane__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.story-pane__write-label {
		margin-right: 4px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 800;
		color: var(--accent);
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.story-draft {
		display: grid;
		gap: 8px;
		max-height: 40vh;
		overflow: auto;
		padding: var(--space-3);
		border: var(--rule-ink);
		border-radius: var(--radius-0);
		background: var(--bg-surface);
		box-shadow: var(--shadow-print-sm);
	}
	.story-draft__head { display: flex; align-items: center; justify-content: space-between; font-family: var(--font-mono); font-size: 11px; font-weight: 800; color: var(--accent); text-transform: uppercase; letter-spacing: 0.08em; }
	.story-draft__text { margin: 0; font-family: var(--font-serif); font-size: 15px; line-height: 1.55; white-space: pre-wrap; color: var(--fg-1); }
	.story-draft__note { margin: 0; font-size: 12px; color: var(--fg-2); }
	.story-draft__note:empty { display: none; }
	.story-draft__error { margin: 0; font-size: 12px; color: var(--danger-fg, var(--flag-700)); }

	/* ---- Phone bottom sheet ---- */
	.story-pane--sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 61;
		height: calc(var(--visual-vh, 100dvh) * 0.6);
		grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		border: 0;
		border-top: 3px solid var(--ink-900);
		border-radius: var(--radius-0);
		box-shadow: 0 -10px 30px rgb(14 14 13 / 22%);
		transition: height var(--dur-base) var(--ease-emphasized);
		animation: nc-slide-up var(--dur-slow) var(--ease-emphasized) both;
	}
	.story-pane--sheet[data-snap='full'] {
		height: calc(var(--visual-vh, 100dvh) - 24px);
	}
	.story-pane--dragging { transition: none; }
	.story-pane__grab {
		display: flex;
		justify-content: center;
		width: 100%;
		height: 28px;
		padding: 10px 0 0;
		border: 0;
		background: transparent;
		cursor: grab;
		touch-action: none;
	}
	.story-pane__grab:active { cursor: grabbing; }
	.story-pane__grab span {
		width: 44px;
		height: 5px;
		border-radius: var(--radius-1);
		background: var(--ink-900);
		transition: width var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
	}
	.story-pane__grab:active span,
	.story-pane--dragging .story-pane__grab span { width: 60px; background: var(--accent); }
	.story-pane__grab:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	.story-pane--sheet .story-pane__header { padding: 4px var(--space-4) 12px; border-top: 0; }
	.story-pane--sheet .story-claim__text { font-size: 16px; }
	.story-pane--sheet .story-pane__toolbar,
	.story-pane--sheet .story-pane__body,
	.story-pane--sheet .story-pane__footer { padding-inline: var(--space-4); }
	.story-pane--sheet .story-pane__icon { width: 44px; height: 44px; flex-basis: 44px; }
	.story-pane--sheet .story-pane__toggle { min-height: 44px; }
	.story-pane--sheet .story-claim { touch-action: pan-y; transition: transform var(--dur-base) var(--ease-emphasized), border-color var(--dur-fast) var(--ease-out), background-color var(--dur-base) var(--ease-out); }
	.story-pane--sheet .story-claim--swiping { transition: none; }
	.story-pane--sheet .story-claim__action,
	.story-pane--sheet .story-claim__status { min-height: 44px; font-size: 12px; }
	.story-pane--sheet .story-claim__action { padding-inline: 14px; }
	.story-pane--sheet .story-claim__chip { min-height: 32px; min-width: 36px; }
	.story-pane--sheet .story-pane__button { min-height: 44px; }
	.story-pane--sheet .story-pane__actions { gap: 8px; }
	.story-claim__swipe-hint {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		padding: 0 16px;
		border-radius: var(--radius-0);
		background: var(--bg-sunken);
		color: var(--fg-2);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
		animation: nc-fade-in var(--dur-fast) var(--ease-out) both;
	}
	.story-claim__swipe-hint--flag { justify-content: flex-end; }
	.story-claim__swipe-hint--ready.story-claim__swipe-hint--check { background: var(--signal-500); color: var(--fg-on-accent); }
	.story-claim__swipe-hint--ready.story-claim__swipe-hint--flag { background: var(--caution-500); color: var(--ink-900); }
	.story-pane__icon:focus-visible,
	.story-pane__button:focus-visible,
	.story-claim__chip:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
</style>
