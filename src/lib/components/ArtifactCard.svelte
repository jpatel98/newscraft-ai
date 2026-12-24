<script lang="ts">
	import type { ArtifactSummary } from '$lib/types/artifacts';
	import BarChart3 from 'lucide-svelte/icons/bar-chart-3';
	import Image from 'lucide-svelte/icons/image';
	import Map from 'lucide-svelte/icons/map';
	import Table2 from 'lucide-svelte/icons/table-2';
	import FileText from 'lucide-svelte/icons/file-text';

	interface Props { artifact: ArtifactSummary; onOpen: (artifact: ArtifactSummary) => void; }
	let { artifact, onOpen }: Props = $props();
	const Icon = $derived(artifact.kind === 'chart' ? BarChart3 : artifact.kind === 'map' ? Map : artifact.kind === 'table' ? Table2 : artifact.kind === 'image' ? Image : FileText);
	const statusLabel = $derived(artifact.status === 'ready' ? 'Ready' : artifact.status === 'publishing' || artifact.status === 'draft' ? 'Preparing' : artifact.status === 'cancelled' ? 'Cancelled' : artifact.status === 'missing' ? 'Missing' : 'Unavailable');
</script>

<button class="artifact-card" type="button" data-testid="artifact-card" onclick={() => onOpen(artifact)} aria-label={`Open ${artifact.title}`}>
	<span class="artifact-card__icon" aria-hidden="true"><Icon size="16" strokeWidth={1.8} /></span>
	<span class="artifact-card__copy">
		<span class="artifact-card__title">{artifact.title}</span>
		<span class="artifact-card__meta">{artifact.kind} · {statusLabel}{artifact.fixture ? ' · synthetic fixture' : ''}</span>
	</span>
	<span class="artifact-card__chevron" aria-hidden="true">›</span>
</button>

<style>
	.artifact-card {
		width: min(560px, 100%);
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 12px;
		padding: 10px 12px;
		min-height: 52px;
		border: var(--rule-ink);
		border-radius: 0;
		background: var(--bg-surface);
		color: var(--fg-1);
		text-align: left;
		cursor: pointer;
		box-shadow: var(--shadow-print-sm);
		-webkit-tap-highlight-color: transparent;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-base) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}
	@media (hover: hover) {
		.artifact-card:hover { background: var(--bg-surface); box-shadow: var(--shadow-print); transform: translate(-2px, -2px); }
		.artifact-card:hover .artifact-card__chevron { transform: translateX(2px); color: var(--fg-1); }
	}
	.artifact-card:active { transform: translate(2px, 2px); background: var(--bg-raised); box-shadow: none; }
	.artifact-card:focus-visible { outline: none; box-shadow: var(--shadow-focus), var(--shadow-print-sm); }
	.artifact-card__icon { flex: none; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 0; background: var(--ink-900); color: var(--ink-0); }
	@media (prefers-reduced-motion: reduce) {
		.artifact-card:hover,
		.artifact-card:active { transform: none; }
	}
	.artifact-card__copy { min-width: 0; display: grid; gap: 3px; }
	.artifact-card__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-display); font-size: 14px; font-weight: 800; letter-spacing: -0.01em; }
	.artifact-card__meta { color: var(--accent-fg); font: 700 10px var(--font-mono); letter-spacing: 0.08em; text-transform: uppercase; }
	.artifact-card__chevron { margin-left: auto; color: var(--fg-3); font-size: 20px; line-height: 1; transition: transform var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-std); }
</style>
