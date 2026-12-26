<script lang="ts">
	import type { CitationRecord } from '@newscraft/shared';
	import { onDestroy, onMount } from 'svelte';
	import ExternalLink from 'lucide-svelte/icons/external-link';
	import X from 'lucide-svelte/icons/x';
	import { citationSourceTypeLabel, publicationDateLabel } from './journalist-ui';

	interface Props {
		citation: CitationRecord;
		returnFocus?: HTMLElement | null;
		onClose: () => void;
	}

	let { citation, returnFocus = null, onClose }: Props = $props();
	let dialog: HTMLElement | undefined = $state();
	let closeButton: HTMLButtonElement | undefined = $state();
	let previousFocus: HTMLElement | null = null;

	const titleId = $derived(`evidence-title-${citation.citationNumber}`);
	const excerptId = $derived(`evidence-excerpt-${citation.citationNumber}`);

	onMount(() => {
		previousFocus = returnFocus ?? (document.activeElement as HTMLElement | null);
		requestAnimationFrame(() => closeButton?.focus());
	});

	onDestroy(() => {
		const target = previousFocus;
		queueMicrotask(() => target?.focus());
	});

	function focusableElements(): HTMLElement[] {
		if (!dialog) return [];
		return Array.from(
			dialog.querySelectorAll<HTMLElement>(
				'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
			)
		).filter((element) => element.getClientRects().length > 0);
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
			return;
		}
		if (event.key !== 'Tab') return;
		const focusable = focusableElements();
		if (focusable.length === 0) {
			event.preventDefault();
			dialog?.focus();
			return;
		}
		const first = focusable[0];
		const last = focusable[focusable.length - 1];
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="evidence-backdrop" data-testid="evidence-backdrop">
	<button
		type="button"
		class="evidence-backdrop__dismiss"
		aria-label="Dismiss evidence preview"
		aria-hidden="true"
		tabindex="-1"
		onclick={onClose}
	></button>
	<div
		bind:this={dialog}
		class="evidence-preview"
		data-testid="evidence-preview"
		role="dialog"
		aria-modal="true"
		aria-labelledby={titleId}
		aria-describedby={excerptId}
		tabindex="-1"
	>
		<div class="evidence-preview__handle" aria-hidden="true"></div>
		<header class="evidence-preview__header">
			<div class="evidence-preview__heading">
				<span class="evidence-preview__number">Citation {citation.citationNumber}</span>
				<h2 id={titleId}>{citation.title}</h2>
			</div>
			<button
				bind:this={closeButton}
				type="button"
				class="evidence-preview__close"
				onclick={onClose}
				aria-label="Close evidence preview"
				title="Close evidence preview"
			>
				<X size="16" strokeWidth={1.8} aria-hidden="true" />
			</button>
		</header>

		<div class="evidence-preview__meta">
			<span>{publicationDateLabel(citation.publicationDate)}</span>
			<span aria-hidden="true">·</span>
			<span class="evidence-preview__badge evidence-preview__badge--{citation.sourceType}"
				>{citationSourceTypeLabel(citation.sourceType)}</span
			>
			{#if citation.documentPage}
				<span aria-hidden="true">·</span>
				<span>Page {citation.documentPage}</span>
			{/if}
			{#if citation.retrieval?.retrievalMode === 'archive'}
				<span aria-hidden="true">·</span>
				<span>Archived fallback</span>
			{/if}
		</div>

		<blockquote id={excerptId} class="evidence-preview__excerpt">
			{citation.supportingExcerpt || 'No supporting excerpt is available.'}
		</blockquote>

		<footer class="evidence-preview__footer">
			<span class="evidence-preview__domain">{citation.domain}</span>
			<a
				class="evidence-preview__link"
				href={citation.url}
				target="_blank"
				rel="noopener noreferrer"
			>
				<span>Open original</span>
				<ExternalLink size="13" strokeWidth={1.8} aria-hidden="true" />
			</a>
			{#if citation.retrieval?.archivedUrl}
				<a
					class="evidence-preview__archive-link"
					href={citation.retrieval.archivedUrl}
					target="_blank"
					rel="noopener noreferrer"
				>
					<span>Open archive copy</span>
					<ExternalLink size="13" strokeWidth={1.8} aria-hidden="true" />
				</a>
			{/if}
		</footer>
	</div>
</div>

<style>
	.evidence-backdrop {
		position: fixed;
		inset: 0;
		z-index: 90;
		display: grid;
		place-items: center;
		padding: 20px;
		background: color-mix(in srgb, var(--ink-900) 35%, transparent);
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}

	.evidence-preview {
		position: relative;
		width: min(520px, 100%);
		max-height: min(680px, calc(100dvh - 40px));
		overflow-y: auto;
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-lg);
		background: var(--bg-surface);
		box-shadow: var(--shadow-pop);
		padding: 16px 20px 20px;
		color: var(--fg-1);
		font-family: var(--font-body);
		transform-origin: 50% 40%;
		animation: nc-pop var(--dur-base) var(--ease-emphasized) both;
	}

	.evidence-backdrop__dismiss {
		position: absolute;
		inset: 0;
		border: 0;
		background: transparent;
		padding: 0;
		cursor: default;
	}

	.evidence-preview:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus), var(--shadow-pop);
	}

	.evidence-preview__handle {
		display: none;
	}

	.evidence-preview__header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.evidence-preview__heading {
		min-width: 0;
		padding-top: 2px;
	}

	.evidence-preview__number {
		display: block;
		margin-bottom: 4px;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--fg-3);
	}

	.evidence-preview h2 {
		margin: 0;
		font-family: var(--font-body);
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}

	.evidence-preview__close {
		width: 32px;
		height: 32px;
		flex: 0 0 32px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		margin: -4px -8px 0 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--fg-2);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}

	@media (hover: hover) {
		.evidence-preview__close:hover {
			background: var(--bg-raised);
			color: var(--fg-1);
		}

		.evidence-preview__link:hover {
			border-color: var(--accent-hover);
			background: var(--accent-hover);
			color: var(--fg-on-accent);
		}

		.evidence-preview__archive-link:hover {
			border-color: var(--border-strong);
			background: var(--bg-raised);
			color: var(--fg-1);
		}
	}

	.evidence-preview__close:active,
	.evidence-preview__link:active,
	.evidence-preview__archive-link:active {
		transform: scale(0.97);
	}

	.evidence-preview__close:focus-visible,
	.evidence-preview__link:focus-visible,
	.evidence-preview__archive-link:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}

	.evidence-preview__meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		margin-top: 10px;
		font-size: 12px;
		color: var(--fg-3);
		letter-spacing: 0;
	}

	.evidence-preview__badge {
		padding: 1px 8px;
		border-radius: var(--radius-pill);
		background: var(--bg-sunken);
		color: var(--fg-2);
		font-weight: 600;
		line-height: 1.6;
	}

	.evidence-preview__badge--aggregator {
		background: var(--caution-50);
		color: var(--caution-700);
	}

	.evidence-preview__badge--official {
		background: var(--signal-50);
		color: var(--signal-700);
	}

	.evidence-preview__excerpt {
		margin: 16px 0;
		padding: 12px 14px 12px 16px;
		border-left: 3px solid var(--cobalt-200);
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		background: var(--bg-raised);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 15px;
		line-height: 1.55;
		overflow-wrap: anywhere;
	}

	.evidence-preview__footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-top: 14px;
		border-top: 1px solid var(--border-soft);
	}

	.evidence-preview__domain {
		min-width: 0;
		margin-right: auto;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--fg-3);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.evidence-preview__link {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding: 0 12px;
		border: 1px solid var(--accent);
		border-radius: var(--radius-sm);
		background: var(--accent);
		color: var(--fg-on-accent);
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 600;
		text-decoration: none;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}

	.evidence-preview__archive-link {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding: 0 12px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 500;
		text-decoration: none;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}

	@media (max-width: 640px) {
		.evidence-backdrop {
			place-items: end stretch;
			padding: 0;
		}

		.evidence-preview {
			width: 100%;
			max-height: min(78dvh, 680px);
			animation: nc-slide-up var(--dur-slow) var(--ease-emphasized) both;
			border: 0;
			border-radius: var(--radius-lg) var(--radius-lg) 0 0;
			box-shadow: 0 -1px 0 rgba(14, 14, 13, 0.06), 0 -12px 32px -8px rgba(14, 14, 13, 0.22);
			padding: 8px 16px max(18px, env(safe-area-inset-bottom));
		}

		.evidence-preview__handle {
			display: block;
			width: 40px;
			height: 5px;
			margin: 0 auto 12px;
			border-radius: var(--radius-pill);
			background: var(--ink-200);
		}

		.evidence-preview__excerpt {
			margin: 14px 0;
		}

		.evidence-preview__close {
			width: 44px;
			height: 44px;
			flex-basis: 44px;
			margin: -6px -10px 0 0;
		}

		.evidence-preview__footer {
			flex-wrap: wrap;
		}

		.evidence-preview__domain {
			flex: 1 0 100%;
		}

		.evidence-preview__link,
		.evidence-preview__archive-link {
			flex: 1 1 0;
			justify-content: center;
			min-height: 44px;
			font-size: 14px;
		}
	}
</style>
