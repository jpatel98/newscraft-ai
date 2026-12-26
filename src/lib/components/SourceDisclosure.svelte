<script lang="ts">
	import { fade } from 'svelte/transition';
	import { outletLabel, shortSourceDateLabel } from '$lib/utils/source-labels';
	import type { AnswerSource } from '$lib/utils/tool-metadata';

	interface Props {
		/** Distinct sources the answer used, already sorted newest first. */
		sources: AnswerSource[];
	}

	const COLLAPSED_LIMIT = 6;

	let { sources }: Props = $props();
	let expanded = $state(false);

	const visible = $derived(expanded ? sources : sources.slice(0, COLLAPSED_LIMIT));
	const hiddenCount = $derived(sources.length - visible.length);

	function sourceName(source: AnswerSource): string {
		// Web sources read best as the outlet; documents and notes as their own label.
		return source.domain.includes('.') ? outletLabel(source.domain) : source.label;
	}
</script>

{#if sources.length > 0}
	<div class="source-row" data-testid="message-sources">
		<span class="source-row__label">Sources</span>
		<ul class="source-row__list">
			{#each visible as source, index (source.url)}
				<!-- Only rows revealed by "+N more" fade in; the first render stays still. -->
				<li class="source-row__item" in:fade={{ duration: 180, delay: Math.max(0, index - COLLAPSED_LIMIT) * 25 }}>
					<a
						class="source-row__link"
						href={source.url}
						target="_blank"
						rel="noopener noreferrer"
						title={source.label}
					>
						{sourceName(source)}
					</a>
					<span class="source-row__date">{shortSourceDateLabel(source.publicationDate)}</span>
					{#if source.archivedUrl}
						<a
							class="source-row__archive-link"
							href={source.archivedUrl}
							target="_blank"
							rel="noopener noreferrer"
						>
							archive copy
						</a>
					{/if}
				</li>
			{/each}
			{#if hiddenCount > 0}
				<li>
					<button type="button" class="source-row__more" onclick={() => (expanded = true)}>
						+{hiddenCount} more
					</button>
				</li>
			{/if}
		</ul>
	</div>
{/if}

<style>
	.source-row {
		display: flex;
		align-items: baseline;
		gap: 10px;
		margin-top: 10px;
		max-width: 100%;
		font-family: var(--font-body);
		font-size: 12.5px;
		color: var(--fg-2);
	}

	.source-row__label {
		flex: none;
		color: var(--fg-3);
		font-size: 12.5px;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
	}

	.source-row__list {
		display: flex;
		min-width: 0;
		flex-wrap: wrap;
		gap: 6px 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.source-row__item {
		display: inline-flex;
		min-width: 0;
		max-width: 100%;
		align-items: baseline;
		gap: 6px;
		padding: 2px 8px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: var(--cobalt-50);
		transition:
			border-color var(--dur-fast) var(--ease-std),
			background var(--dur-fast) var(--ease-std);
	}
	@media (hover: hover) {
		.source-row__item:hover {
			border-color: var(--cobalt-200);
			background: var(--cobalt-100);
		}
	}

	.source-row__link {
		min-width: 0;
		border-bottom: 0;
		color: var(--cobalt-700);
		font-weight: 600;
		text-decoration: none;
		text-decoration-color: color-mix(in srgb, var(--cobalt-700) 35%, transparent);
		text-underline-offset: 2px;
		overflow-wrap: anywhere;
		transition:
			color var(--dur-fast) var(--ease-std),
			text-decoration-color var(--dur-fast) var(--ease-std);
	}

	@media (hover: hover) {
		.source-row__link:hover {
			color: var(--cobalt-800, var(--cobalt-700));
			text-decoration: underline;
			text-decoration-color: currentColor;
		}
		.source-row__archive-link:hover {
			color: var(--fg-1);
		}
	}

	.source-row__link:active {
		color: var(--cobalt-800, var(--cobalt-700));
	}

	.source-row__date {
		flex: none;
		color: var(--fg-3);
	}

	.source-row__archive-link {
		border-bottom: 0;
		color: var(--fg-3);
		font-size: 12px;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.source-row__more {
		padding: 2px 8px;
		border: 1px solid var(--border-default);
		border-radius: 6px;
		background: var(--bg-surface);
		color: var(--fg-2);
		font: inherit;
		font-weight: 600;
		line-height: 1.6;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		transition:
			color var(--dur-fast) var(--ease-std),
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	@media (hover: hover) {
		.source-row__more:hover {
			color: var(--fg-1);
			background: var(--bg-raised);
			border-color: var(--border-strong);
		}
	}

	.source-row__more:active {
		transform: scale(0.96);
		background: var(--bg-raised);
	}

	@media (pointer: coarse) {
		.source-row__list {
			row-gap: 12px;
		}
		.source-row__link,
		.source-row__more {
			position: relative;
		}
		.source-row__link::after,
		.source-row__more::after {
			content: '';
			position: absolute;
			inset: -12px -3px;
		}
	}

	.source-row__more:focus-visible,
	.source-row__link:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}
</style>
