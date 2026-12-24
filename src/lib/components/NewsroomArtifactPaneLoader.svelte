<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { ArtifactDraft } from './artifact-draft';
	import type { AnswerUseAction } from './journalist-ui';
	import { validatedSourceUrl } from '$lib/utils/artifact-presentation';

	interface Props { draft: ArtifactDraft; disabled?: boolean; onSelect: (action: AnswerUseAction, sourceMessageId: string) => Promise<void> | void; onClose: () => void; }
	type Pane = typeof import('./NewsroomArtifactPane.svelte')['default'];
	let { draft, disabled = false, onSelect, onClose }: Props = $props();
	let Component = $state<Pane | null>(null);
	let failed = $state(false);
	let disposed = false;
	const sources = $derived(draft.citations.map((citation) => ({ ...citation, href: validatedSourceUrl(citation.url) })).filter((citation) => citation.href));
	onMount(() => {
		void import('./NewsroomArtifactPane.svelte').then(({ default: component }) => { if (!disposed) Component = component; }).catch(() => { if (!disposed) failed = true; });
	});
	onDestroy(() => { disposed = true; });
</script>

{#if Component}
	<Component {draft} {disabled} {onSelect} {onClose} />
{:else}
	<aside class="loader-pane" data-testid="newsroom-artifact-pane" aria-label="Newsroom artifact">
		<header><div><small>Newsroom artifact</small><h2>Newsroom copy</h2></div><button type="button" aria-label="Close artifact pane" onclick={onClose}>×</button></header>
		{#if failed}<p class="loader-note loader-note--error" role="alert"><strong>Interactive view unavailable.</strong> The readable view remains available below.</p>{:else}<p class="loader-note" role="status"><span class="loader-bar" aria-hidden="true"></span>Loading interactive view. Readable copy remains available.</p>{/if}
		<pre>{draft.content || 'Drafting newsroom copy…'}</pre>
		{#if sources.length}<h3>Sources</h3><ul>{#each sources as source}<li><a href={source.href} target="_blank" rel="noreferrer">{source.title}</a></li>{/each}</ul>{/if}
	</aside>
{/if}

<style>
	/* Usually on screen for a frame while the pane's code loads: fade in late so a
	 * fast load never flashes this view, and match the real pane's chrome. */
	.loader-pane { flex:1 1 auto; width:100%; min-width:0; overflow:auto; overflow-wrap:anywhere; box-sizing:border-box; padding:var(--space-4) 18px; border-left:var(--rule-ink); border-top:3px solid var(--ink-900); background:var(--bg-surface); color:var(--fg-1); animation:nc-fade-in var(--dur-base) var(--ease-out) 160ms both; }
	header { display:flex; justify-content:space-between; align-items:flex-start; gap:var(--space-3); }
	header > div { min-width:0; }
	small { font-family:var(--font-mono); font-size:11px; font-weight:700; color:var(--accent); text-transform:uppercase; letter-spacing:0.08em; }
	h2 { margin:6px 0 0; font-family:var(--font-display); font-size:20px; font-weight:800; line-height:1.15; letter-spacing:-0.02em; }
	h3 { margin:var(--space-4) 0 var(--space-2); font-family:var(--font-mono); font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.08em; color:var(--fg-1); }
	button { flex:0 0 32px; width:32px; height:32px; display:grid; place-items:center; padding:0; border:1px solid var(--border-default); border-radius:var(--radius-0); background:var(--bg-surface); color:var(--fg-1); font-size:20px; line-height:1; cursor:pointer; transition:background-color var(--dur-fast) var(--ease-out), transform var(--dur-instant) var(--ease-out); }
	button:active { transform:scale(0.96); }
	@media (hover: hover) { button:hover { background:var(--bg-raised); color:var(--fg-1); } }
	button:focus-visible, a:focus-visible { outline:none; box-shadow:var(--shadow-focus); }
	.loader-note { position:relative; margin:var(--space-3) 0; padding:8px 0 10px; border-top:1px solid var(--border-soft); border-bottom:var(--rule-ink); font-family:var(--font-mono); font-size:10.5px; font-weight:600; text-transform:uppercase; letter-spacing:0.04em; color:var(--fg-2); }
	.loader-note--error { color:var(--flag-700); }
	.loader-bar { position:absolute; left:0; right:0; bottom:-2px; height:2px; background:linear-gradient(90deg, transparent 0%, var(--accent) 50%, transparent 100%); background-size:200% 100%; animation:nc-shimmer 1.2s linear infinite; }
	pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; font-family:var(--font-serif); font-size:16px; line-height:1.6; color:var(--fg-2); }
	ul { margin:0; padding-left:18px; font-size:13px; }
	a { color:var(--accent-fg); }
	@media (max-width: 760px) { .loader-pane { padding-inline:var(--space-4); } button { width:44px; height:44px; flex-basis:44px; } }
</style>
