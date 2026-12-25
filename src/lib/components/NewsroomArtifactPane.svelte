<script lang="ts">
	import type { CitationRecord } from '@newscraft/shared';
	import Check from 'lucide-svelte/icons/check';
	import Copy from 'lucide-svelte/icons/copy';
	import Download from 'lucide-svelte/icons/download';
	import X from 'lucide-svelte/icons/x';
	import EvidencePreview from './EvidencePreview.svelte';
	import Markdown from './Markdown.svelte';
	import { ANSWER_USE_ACTIONS, type AnswerUseAction } from './journalist-ui';

	import type { ArtifactDraft } from './artifact-draft';
	export type { ArtifactDraft } from './artifact-draft';

	interface Props {
		draft: ArtifactDraft;
		disabled?: boolean;
		onSelect: (action: AnswerUseAction, sourceMessageId: string) => Promise<void> | void;
		onClose: () => void;
	}

	let { draft, disabled = false, onSelect, onClose }: Props = $props();
	let copyState = $state<'idle' | 'success' | 'error'>('idle');
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	let selectedEvidence = $state<{ citation: CitationRecord; trigger: HTMLElement } | null>(null);

	const title = $derived(
		ANSWER_USE_ACTIONS.find((candidate) => candidate.action === draft.action)?.label ?? 'Newsroom copy'
	);

	function setCopyState(state: 'success' | 'error') {
		copyState = state;
		if (copyTimer) clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copyState = 'idle'), 1600);
	}

	async function copyArtifact() {
		try {
			if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
			await navigator.clipboard.writeText(draft.content);
			setCopyState('success');
		} catch {
			setCopyState('error');
		}
	}

	function downloadArtifact() {
		const blob = new Blob([draft.content], { type: 'text/markdown;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `${draft.action.replaceAll('_', '-')}.md`;
		link.click();
		URL.revokeObjectURL(url);
	}
</script>

<aside class="artifact-pane" data-testid="newsroom-artifact-pane" aria-label="Newsroom artifact">
	<header class="artifact-pane__header">
		<div>
			<div class="artifact-pane__eyebrow">Newsroom artifact</div>
			<h2>{title}</h2>
		</div>
		<button type="button" class="artifact-pane__icon" onclick={onClose} aria-label="Close artifact pane">
			<X size="16" strokeWidth={1.8} aria-hidden="true" />
		</button>
	</header>

	<div class="artifact-pane__formats" aria-label="Artifact format">
		{#each ANSWER_USE_ACTIONS as option (option.action)}
			<button
				type="button"
				class:artifact-pane__format--active={option.action === draft.action}
				class="artifact-pane__format"
				disabled={disabled || draft.status === 'generating'}
				onclick={() => onSelect(option.action, draft.sourceMessageId)}
				aria-pressed={option.action === draft.action}
			>
				{option.label}
			</button>
		{/each}
	</div>

	<div class="artifact-pane__status artifact-pane__status--{draft.status}" role="status">
		{#key draft.status}
			<span class="artifact-pane__status-text">
				{#if draft.status === 'generating'}
					<span class="artifact-pane__pulse" aria-hidden="true"></span>
					Drafting {title.toLowerCase()}
				{:else if draft.status === 'error'}
					The draft could not be completed. The source answer is unchanged.
				{:else}
					<Check size="13" strokeWidth={2} aria-hidden="true" />
					Ready · {draft.citations.length} citation{draft.citations.length === 1 ? '' : 's'}
				{/if}
			</span>
		{/key}
	</div>

	<div class="artifact-pane__body" aria-live="polite">
		{#if draft.content}
			{#key draft.action}
				<div class="artifact-pane__content">
					<Markdown
						content={draft.content}
						partial={draft.status === 'generating'}
						assistant
						citations={draft.citations}
						onCitationSelect={(citation, trigger) => (selectedEvidence = { citation, trigger })}
					/>
				</div>
			{/key}
		{:else if draft.status === 'generating'}
			<div class="artifact-pane__skeleton" aria-hidden="true">
				<span></span><span></span><span></span><span></span><span></span>
			</div>
		{/if}
	</div>

	<footer class="artifact-pane__footer">
		<button
			type="button"
			class="artifact-pane__button"
			class:artifact-pane__button--done={copyState === 'success'}
			onclick={copyArtifact}
			disabled={!draft.content}
		>
			{#if copyState === 'success'}
				<Check size="14" strokeWidth={2} aria-hidden="true" />
			{:else}
				<Copy size="14" strokeWidth={1.7} aria-hidden="true" />
			{/if}
			<span aria-live="polite">
				{copyState === 'success' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy'}
			</span>
		</button>
		<button
			type="button"
			class="artifact-pane__button"
			onclick={downloadArtifact}
			disabled={!draft.content}
		>
			<Download size="14" strokeWidth={1.7} aria-hidden="true" />
			<span>Markdown</span>
		</button>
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
	.artifact-pane {
		/* Width is owned by the hosting slot (side column or overlay drawer). */
		flex: 1 1 auto;
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
		min-height: 0;
		overflow-wrap: anywhere;
		display: grid;
		grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		border-left: 1px solid var(--border-soft);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-body);
		animation: nc-slide-in-right var(--dur-slow) var(--ease-emphasized) both;
	}
	.artifact-pane__header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 54px;
		box-sizing: border-box;
		padding: 10px 12px 10px 16px;
	}
	.artifact-pane__header > div { min-width: 0; display: flex; flex-direction: column; padding-top: 2px; }
	/* Kicker becomes a quiet secondary line under the title, Slack-thread style. */
	.artifact-pane__eyebrow {
		order: 1;
		margin-top: 1px;
		font-size: 12.5px;
		font-weight: 400;
		line-height: 1.35;
		color: var(--fg-3);
	}
	.artifact-pane h2 {
		order: 0;
		margin: 0;
		font-family: var(--font-body);
		font-size: 16.5px;
		font-weight: 600;
		line-height: 1.3;
		letter-spacing: -0.01em;
	}
	.artifact-pane__icon {
		width: 32px;
		height: 32px;
		flex: 0 0 32px;
		display: grid;
		place-items: center;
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
	/* Format switcher: soft segmented control. */
	.artifact-pane__formats {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 2px;
		margin: 0 16px 12px;
		padding: 3px;
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}
	.artifact-pane__format {
		position: relative;
		min-height: 32px;
		padding: 5px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--fg-2);
		font-family: var(--font-body);
		font-size: 12.5px;
		font-weight: 500;
		line-height: 1.2;
		letter-spacing: 0;
		text-align: left;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	.artifact-pane__format:last-child:nth-child(odd) { grid-column: 1 / -1; }
	.artifact-pane__format--active {
		background: var(--bg-surface);
		color: var(--fg-1);
		font-weight: 600;
		box-shadow: 0 0 0 1px var(--border-soft), 0 1px 2px rgba(14, 14, 13, 0.08);
	}
	.artifact-pane__format:disabled {
		cursor: default;
		opacity: 0.6;
	}
	.artifact-pane__status {
		min-height: 36px;
		display: flex;
		align-items: center;
		padding: 6px 16px;
		border-top: 1px solid var(--border-soft);
		border-bottom: 1px solid var(--border-soft);
		background: var(--bg-surface);
		font-size: 12.5px;
		font-weight: 500;
		color: var(--fg-3);
		transition: color var(--dur-base) var(--ease-out);
	}
	.artifact-pane__status--ready { color: var(--signal-700); }
	.artifact-pane__status--error { color: var(--flag-700); }
	.artifact-pane__status-text {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.artifact-pane__pulse {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--cobalt-500);
		animation: nc-pulse-dot 1.2s var(--ease-std) infinite;
	}
	.artifact-pane__body {
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 16px;
		font-family: var(--font-body);
		font-size: 15px;
		line-height: 1.55;
	}
	.artifact-pane__content { animation: nc-rise var(--dur-slow) var(--ease-out) both; }
	.artifact-pane__skeleton {
		display: grid;
		gap: 10px;
	}
	.artifact-pane__skeleton span {
		height: 10px;
		border-radius: var(--radius-pill);
		background: linear-gradient(90deg, var(--bg-raised) 0%, var(--bg-sunken) 50%, var(--bg-raised) 100%);
		background-size: 200% 100%;
		animation: nc-shimmer 1.4s linear infinite;
	}
	.artifact-pane__skeleton span:nth-child(1) { width: 42%; height: 14px; margin-bottom: 6px; }
	.artifact-pane__skeleton span:nth-child(3) { width: 92%; }
	.artifact-pane__skeleton span:nth-child(4) { width: 88%; }
	.artifact-pane__skeleton span:nth-child(5) { width: 60%; }
	.artifact-pane__footer {
		display: flex;
		gap: 8px;
		padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
		border-top: 1px solid var(--border-soft);
		background: var(--bg-raised);
	}
	.artifact-pane__button {
		min-height: 32px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 12px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-instant) var(--ease-out);
	}
	.artifact-pane__button :global(svg) { color: var(--fg-2); }
	.artifact-pane__button--done { border-color: var(--signal-300); background: var(--signal-50); color: var(--signal-700); }
	.artifact-pane__button--done :global(svg) { color: var(--signal-500); }
	.artifact-pane__button:disabled { opacity: 0.45; cursor: default; }
	@media (hover: hover) {
		.artifact-pane__icon:hover { background: var(--bg-raised); color: var(--fg-1); }
		.artifact-pane__button:hover:not(:disabled):not(.artifact-pane__button--done) { border-color: var(--border-strong); background: var(--bg-raised); }
		.artifact-pane__format:hover:not(:disabled):not(.artifact-pane__format--active) { background: rgba(14, 14, 13, 0.04); color: var(--fg-1); }
	}
	.artifact-pane__icon:active,
	.artifact-pane__button:active:not(:disabled),
	.artifact-pane__format:active:not(:disabled) { transform: scale(0.97); }
	.artifact-pane__icon:focus-visible,
	.artifact-pane__button:focus-visible,
	.artifact-pane__format:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	@media (max-width: 760px) {
		.artifact-pane__header { padding-inline: var(--space-4) var(--space-3); }
		.artifact-pane h2 { font-size: 17px; }
		.artifact-pane__formats { margin-inline: var(--space-4); }
		.artifact-pane__status,
		.artifact-pane__footer { padding-inline: var(--space-4); }
		.artifact-pane__body { padding: var(--space-4); font-size: 15px; }
		.artifact-pane__icon { width: 44px; height: 44px; flex-basis: 44px; }
		.artifact-pane__format { min-height: 44px; font-size: 14px; }
		.artifact-pane__button { min-height: 44px; flex: 1 1 0; justify-content: center; font-size: 14px; }
	}
</style>
