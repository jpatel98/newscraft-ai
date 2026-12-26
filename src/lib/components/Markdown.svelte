<script lang="ts">
	import type { CitationRecord } from '@newscraft/shared';
	import { onDestroy, onMount, tick } from 'svelte';
	import { highlight } from '$lib/utils/highlight';
	import { prepareAssistantMarkdown, renderMarkdownToHtml } from '$lib/utils/markdown-render';
	import { createMarkdownStreamScheduler } from '$lib/utils/markdown-stream-scheduler';
	import { outletLabel, shortSourceDateLabel } from '$lib/utils/source-labels';
	import { isInspectableCitationRecord } from '$lib/utils/tool-metadata';

	interface Props {
		content: string;
		partial?: boolean;
		assistant?: boolean;
		citations?: ReadonlyArray<CitationRecord>;
		onCitationSelect?: (citation: CitationRecord, trigger: HTMLElement) => void;
	}
	let {
		content,
		partial = false,
		assistant = false,
		citations = [],
		onCitationSelect
	}: Props = $props();

	let renderedContent = $state<string | null>(null);
	let renderedPartial = $state<boolean | null>(null);
	const renderScheduler = createMarkdownStreamScheduler(({ content: nextContent, partial: nextPartial }) => {
		renderedContent = nextContent;
		renderedPartial = nextPartial;
	});

	$effect(() => {
		renderScheduler.update(content, partial);
	});

	onDestroy(() => {
		disposed = true;
		codeDecorationGeneration += 1;
		renderScheduler.destroy();
	});

	const markdown = $derived(
		assistant
			? prepareAssistantMarkdown(renderedContent ?? content)
			: renderedContent ?? content
	);

	const html = $derived.by(() => {
		try {
			return renderMarkdownToHtml(markdown);
		} catch {
			return '<p>(failed to render)</p>';
		}
	});

	let container: HTMLDivElement | undefined = $state();
	let mounted = $state(false);
	let disposed = false;
	let codeDecorationGeneration = 0;
	const pendingCodeBlocks = new WeakSet<HTMLPreElement>();
	onMount(() => {
		mounted = true;
	});

	function restoreCitationMarkers() {
		if (!container) return;
		for (const marker of container.querySelectorAll<HTMLButtonElement>('.md-citation')) {
			const number = marker.dataset.citationNumber;
			if (number) marker.replaceWith(document.createTextNode(`[${number}]`));
		}
		container.normalize();
	}

	function decorateCitationMarkers() {
		if (!container) return;
		restoreCitationMarkers();
		if (partial || (renderedPartial ?? false) || !onCitationSelect || citations.length === 0) return;

		const recordsByNumber = new Map<number, CitationRecord[]>();
		for (const citation of citations) {
			const records = recordsByNumber.get(citation.citationNumber) ?? [];
			records.push(citation);
			recordsByNumber.set(citation.citationNumber, records);
		}

		const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
		const textNodes: Text[] = [];
		while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

		for (const textNode of textNodes) {
			const parent = textNode.parentElement;
			if (!parent || parent.closest('a, button, code, pre, script, style, textarea')) continue;
			const text = textNode.data;
			const matches = Array.from(text.matchAll(/\[(\d+)\](?!\s*\()/g));
			if (matches.length === 0) continue;

			const fragment = document.createDocumentFragment();
			let cursor = 0;
			let replaced = false;
			for (const match of matches) {
				const index = match.index ?? 0;
				const number = Number(match[1]);
				const records = recordsByNumber.get(number) ?? [];
				if (
					text[index - 1] === '\\' ||
					records.length !== 1 ||
					!isInspectableCitationRecord(records[0])
				) {
					continue;
				}

				fragment.append(text.slice(cursor, index));
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'md-citation';
				button.dataset.citationNumber = String(number);
				button.textContent = `[${number}]`;
				button.setAttribute('aria-label', `Citation ${number}: ${records[0].title}`);
				button.title = `${outletLabel(records[0].domain) || 'Source'} · ${shortSourceDateLabel(records[0].publicationDate)}`;
				button.addEventListener('click', () => onCitationSelect?.(records[0], button));
				fragment.append(button);
				cursor = index + match[0].length;
				replaced = true;
			}
			if (!replaced) continue;
			fragment.append(text.slice(cursor));
			textNode.replaceWith(fragment);
		}
	}

	$effect(() => {
		const _rendered = html;
		const _citations = citations;
		const _partial = partial;
		const _select = onCitationSelect;
		void _rendered;
		void _citations;
		void _partial;
		void _select;
		if (!mounted) return;
		queueMicrotask(decorateCitationMarkers);
	});

	// Highlight + decorate code blocks once streaming is done.
	$effect(() => {
		const _rendered = html;
		const _mounted = mounted;
		const _partial = partial;
		const _renderedPartial = renderedPartial;
		const target = container;
		const generation = ++codeDecorationGeneration;
		void _rendered;
		void _mounted;
		void _partial;
		void _renderedPartial;
		if (!_mounted || !target || _partial || (_renderedPartial ?? false)) return;

		// renderedContent changes in an effect, so the HTML produced by {@html}
		// is committed on the following Svelte tick. Querying the container here
		// can otherwise observe the previous partial DOM and never rerun.
		void tick().then(() => {
			if (disposed || generation !== codeDecorationGeneration || container !== target) return;
			const blocks = Array.from(target.querySelectorAll<HTMLPreElement>('pre > code'));
			if (blocks.length === 0) return;

			void Promise.all(
				blocks.map(async (codeEl) => {
					const pre = codeEl.parentElement;
					if (!(pre instanceof HTMLPreElement)) return;
					if (pre.dataset.highlighted === '1' || pendingCodeBlocks.has(pre)) return;
					pendingCodeBlocks.add(pre);

					const langClass = Array.from(codeEl.classList).find((c) => c.startsWith('language-'));
					const lang = langClass ? langClass.slice(9) : 'text';
					const text = codeEl.textContent ?? '';

					try {
						const highlighted = await highlight(text, lang, 'light');
						if (
							disposed ||
							generation !== codeDecorationGeneration ||
							container !== target ||
							!pre.isConnected ||
							!target.contains(pre)
						)
							return;
						const wrapper = document.createElement('div');
						wrapper.innerHTML = highlighted;
						const newPre = wrapper.firstElementChild as HTMLPreElement | null;
						if (newPre) {
							newPre.classList.add('md-code');
							newPre.dataset.lang = lang;
							newPre.dataset.highlighted = '1';
							pre.replaceWith(newPre);
							decorate(newPre, text);
						}
					} catch {
						if (
							disposed ||
							generation !== codeDecorationGeneration ||
							container !== target ||
							!pre.isConnected ||
							!target.contains(pre)
						)
							return;
						pre.dataset.highlighted = '1';
						decorate(pre, text);
					} finally {
						pendingCodeBlocks.delete(pre);
					}
				})
			);
		});
	});

	function decorate(pre: HTMLPreElement, text: string) {
		if (pre.parentElement?.classList.contains('md-code-wrap')) return; // already wrapped

		const head = document.createElement('div');
		head.className = 'md-code__head';

		const lang = pre.dataset.lang || 'text';
		const tag = document.createElement('span');
		tag.className = 'md-code__lang';
		tag.textContent = lang;
		head.appendChild(tag);

		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'md-code__copy';
		btn.setAttribute('aria-label', 'Copy code');
		btn.textContent = 'Copy';
		let resetTimer: ReturnType<typeof setTimeout> | null = null;
		btn.addEventListener('click', async () => {
			if (resetTimer) clearTimeout(resetTimer);
			try {
				await navigator.clipboard.writeText(text);
				btn.textContent = 'Copied';
				btn.dataset.state = 'done';
			} catch {
				btn.textContent = 'Failed';
				btn.dataset.state = 'failed';
			}
			resetTimer = setTimeout(() => {
				btn.textContent = 'Copy';
				delete btn.dataset.state;
			}, 1400);
		});
		head.appendChild(btn);

		// Wrap the <pre> so the head sits OUTSIDE the horizontal scroll
		// container — otherwise scrolling the code drags the bar along with it.
		const wrap = document.createElement('div');
		wrap.className = 'md-code-wrap';
		const parent = pre.parentNode;
		if (!parent) return;
		parent.insertBefore(wrap, pre);
		wrap.appendChild(head);
		wrap.appendChild(pre);
	}
</script>

<!-- md--streaming draws the caret after the last line of text while tokens
     arrive (see components.css); nothing here animates per token. -->
<div bind:this={container} class="md" class:md--streaming={partial}>
	{@html html}
</div>

<style>
	:global(.md .md-citation) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 20px;
		height: 18px;
		margin: 0 1px;
		padding: 0 5px;
		vertical-align: 0.14em;
		border: 1px solid transparent;
		border-radius: 6px;
		background: var(--cobalt-50);
		color: var(--cobalt-700);
		font-family: var(--font-body);
		font-size: 11px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		letter-spacing: 0;
		cursor: pointer;
		transition:
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	@media (hover: hover) {
		:global(.md .md-citation:hover) {
			border-color: var(--cobalt-200);
			background: var(--cobalt-100);
			color: var(--cobalt-800, var(--cobalt-700));
		}
	}

	:global(.md .md-citation:active) {
		transform: scale(0.94);
		background: var(--cobalt-200);
		color: var(--cobalt-800, var(--cobalt-700));
	}

	:global(.md .md-citation:focus-visible) {
		outline: none;
		box-shadow: var(--shadow-focus);
	}

	/* Chips stay small in the text; on touch screens the tap area grows to about
	 * 44px tall without moving the line. */
	@media (pointer: coarse) {
		:global(.md .md-citation) {
			position: relative;
		}
		:global(.md .md-citation::after) {
			content: '';
			position: absolute;
			inset: -12px -5px;
		}
	}
</style>
