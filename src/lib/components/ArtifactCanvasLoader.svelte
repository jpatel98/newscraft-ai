<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import type { ArtifactDetail } from '$lib/types/artifacts';
	import { validatedSourceUrl } from '$lib/utils/artifact-presentation';
	import { activeHTMLElement, focusDialog, restoreFocus, trapTabKey } from '$lib/utils/focus';

	interface Props {
		artifact: ArtifactDetail;
		conversationId: string;
		onClose: () => void;
		onRetry?: () => void;
	}
	type Canvas = typeof import('./ArtifactCanvas.svelte')['default'];
	let { artifact, conversationId, onClose, onRetry }: Props = $props();
	let Component = $state<Canvas | null>(null);
	let shell = $state<HTMLDivElement | null>(null);
	let failed = $state(false);
	let opener: HTMLElement | null = null;
	let disposed = false;

	const sources = $derived((artifact.spec.sources ?? []).map((source) => ({
		...source, href: validatedSourceUrl(source.url)
	})));
	const asset = $derived(artifact.assets.find((item) => item.role === 'preview') ?? artifact.assets.find((item) => item.role === 'source'));
	const assetUrl = $derived(asset ? `/api/conversations/${encodeURIComponent(conversationId)}/artifacts/${encodeURIComponent(artifact.id)}/revisions/${encodeURIComponent(artifact.revisionId)}/assets/${encodeURIComponent(asset.id)}` : null);

	onMount(() => {
		opener = activeHTMLElement();
		void import('./ArtifactCanvas.svelte').then(({ default: component }) => {
			if (!disposed) Component = component;
		}).catch(() => { if (!disposed) failed = true; });
		void tick().then(() => { if (!disposed && !Component) focusDialog(shell); });
	});
	onDestroy(() => { disposed = true; restoreFocus(opener); });

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onClose();
			return;
		}
		trapTabKey(event, shell);
	}
</script>

{#if Component}
	<Component {artifact} {conversationId} {onClose} {onRetry} />
{:else}
	<div class="loader-backdrop" role="presentation">
		<div bind:this={shell} class="loader-dialog" role="dialog" aria-modal="true" aria-labelledby="artifact-loader-title" tabindex="-1" onkeydown={keydown}>
			<header>
				<div><small>Newsroom canvas</small><h2 id="artifact-loader-title">{artifact.title}</h2></div>
				<button class="close" type="button" aria-label="Close canvas" onclick={onClose}>×</button>
			</header>
			{#if failed}
				<p role="alert">The interactive view could not load. Available content is shown below.</p>
			{:else}
				<p class="loader-status" role="status"><span class="loader-bar" aria-hidden="true"></span>Loading interactive view…</p>
				<div class="loader-skeleton" aria-hidden="true"><span></span><span></span><span></span></div>
			{/if}
			{#if artifact.status === 'publishing' || artifact.status === 'draft'}
				<p role="status">Preparing this artifact. The written answer remains available.</p>
			{:else if artifact.status === 'failed' || artifact.status === 'cancelled' || artifact.status === 'missing'}
				<p role="alert">{artifact.error?.message ?? 'Artifact data is unavailable. The written answer remains available.'}</p>
				{#if onRetry}<button type="button" onclick={onRetry}>Try loading artifact data again</button>{/if}
			{:else if artifact.spec.kind === 'markdown'}
				<pre>{artifact.spec.markdown}</pre>
			{:else if artifact.spec.kind === 'image'}
				{#if assetUrl}<img src={assetUrl} alt={artifact.spec.alt} />{/if}
				<p>{artifact.spec.caption ?? artifact.spec.alt}</p>
			{:else if artifact.spec.kind === 'chart'}
				<table>
					<caption>{artifact.spec.title}</caption>
					<thead><tr><th scope="col">Period</th><th scope="col">Series</th><th scope="col">Value</th><th scope="col">Unit</th><th scope="col">Status</th></tr></thead>
					<tbody>{#each artifact.spec.series as series}{#each series.points as point}
						<tr><td>{point.period}</td><td>{series.label}</td><td>{point.value ?? '—'}</td><td>{series.unit ?? artifact.spec.unit ?? '—'}</td><td>{point.status ?? (point.value === null ? 'missing' : 'observed')}</td></tr>
					{/each}{/each}</tbody>
				</table>
			{:else if artifact.spec.kind === 'table'}
				<table>
					<caption>{artifact.spec.title}</caption>
					<thead><tr>{#each artifact.spec.columns as column}<th scope="col">{column.label}</th>{/each}</tr></thead>
					<tbody>{#each artifact.spec.rows as row}<tr>{#each artifact.spec.columns as column}<td>{row[column.id] ?? '—'}</td>{/each}</tr>{/each}</tbody>
				</table>
			{:else if artifact.spec.kind === 'map'}
				<table>
					<caption>{artifact.spec.title}</caption>
					<thead><tr><th scope="col">Place</th><th scope="col">Geometry</th><th scope="col">Coordinates (longitude, latitude)</th></tr></thead>
					<tbody>{#each artifact.spec.features as feature, index}<tr><td>{feature.properties?.label ?? `Place ${index + 1}`}</td><td>{feature.geometry.type}</td><td>{JSON.stringify(feature.geometry.coordinates)}</td></tr>{/each}</tbody>
				</table>
			{/if}
			{#if sources.length}
				<h3>Sources</h3>
				<ul>{#each sources as source}<li>{#if source.href}<a href={source.href} target="_blank" rel="noreferrer">{source.label}</a>{:else}{source.label}{/if}</li>{/each}</ul>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* Usually on screen for a frame while the canvas code loads: fade in late so a
	 * fast load never flashes this fallback, and match the canvas's chrome. */
	.loader-backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 20px; background: color-mix(in srgb, var(--ink-900) 35%, transparent); animation: nc-fade-in var(--dur-base) var(--ease-out) 140ms both; }
	.loader-dialog { box-sizing: border-box; min-width: 0; width: min(980px, 100%); max-height: calc(100dvh - 40px); overflow: auto; padding: 16px 20px 20px; border: 1px solid var(--border-soft); border-radius: var(--radius-lg); background: var(--bg-surface); color: var(--fg-1); font-family: var(--font-body); box-shadow: var(--shadow-pop); }
	.loader-dialog:focus { outline: none; }
	header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
	header > div { min-width: 0; display: flex; flex-direction: column; }
	small { order: 1; margin-bottom: 12px; color: var(--fg-3); font: 400 12.5px var(--font-body); }
	h2 { order: 0; margin: 2px 0 2px; font: 600 18px/1.3 var(--font-body); letter-spacing: -0.01em; overflow-wrap: anywhere; }
	h3 { margin: 16px 0 6px; font: 600 13px var(--font-body); color: var(--fg-1); }
	p { margin-block: 12px; }
	.loader-status { position: relative; padding-bottom: 10px; border-bottom: 1px solid var(--border-soft); color: var(--fg-3); font: 500 12.5px var(--font-body); }
	.loader-bar { position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: var(--radius-pill); background: linear-gradient(90deg, transparent 0%, var(--accent) 50%, transparent 100%); background-size: 200% 100%; animation: nc-shimmer 1.2s linear infinite; }
	.loader-skeleton { display: grid; gap: 10px; margin: 16px 0; }
	.loader-skeleton span { display: block; height: 10px; border-radius: var(--radius-pill); background: linear-gradient(90deg, var(--bg-raised) 0%, var(--bg-sunken) 50%, var(--bg-raised) 100%); background-size: 200% 100%; animation: nc-shimmer 1.4s linear infinite; }
	.loader-skeleton span:first-child { height: 180px; border-radius: var(--radius-md); }
	.loader-skeleton span:nth-child(3) { width: 62%; }
	pre { white-space: pre-wrap; overflow-wrap: anywhere; }
	table { width: 100%; border-collapse: collapse; text-align: left; font-size: 12px; }
	caption { padding: 8px 0; text-align: left; color: var(--fg-3); font: 12px var(--font-body); }
	th, td { padding: 6px 8px; border-bottom: 1px solid var(--border-soft); }
	img { max-width: 100%; height: auto; }
	button { padding: 6px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); font: 500 13px var(--font-body); background: var(--bg-surface); color: var(--fg-1); cursor: pointer; transition: background-color var(--dur-fast) var(--ease-out), transform var(--dur-instant) var(--ease-out); }
	button:active { transform: scale(0.96); }
	@media (hover: hover) { button:hover { background: var(--bg-raised); color: var(--fg-1); } }
	.close { flex: 0 0 32px; width: 32px; height: 32px; padding: 0; border: 0; background: transparent; color: var(--fg-2); font-size: 22px; line-height: 1; }
	button:focus-visible, a:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
	a { color: var(--accent-fg); }
	@media (max-width: 760px) { .close { width: 44px; height: 44px; flex-basis: 44px; } button { min-height: 44px; } }
	@media (max-width: 700px) { .loader-backdrop { padding: 0; } .loader-dialog { width: 100%; max-height: 100dvh; border-radius: 0; border: 0; box-shadow: none; padding-top: calc(14px + env(safe-area-inset-top, 0px)); } }
</style>
