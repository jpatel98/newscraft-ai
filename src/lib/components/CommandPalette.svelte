<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { chat } from '$lib/stores/chat.svelte';
	import { fuzzyRank } from '$lib/utils/fuzzy';
	import { activeHTMLElement, focusDialog, restoreFocus, trapTabKey } from '$lib/utils/focus';

	interface Conversation { id: string; title: string; updatedAt: number; }
	interface Cmd { id: string; label: string; hint?: string; enabled: boolean; run: () => void | Promise<void>; }
	interface Props { open: boolean; conversations: Conversation[]; onClose: () => void; }
	let { open, conversations, onClose }: Props = $props();

	const commands = $derived<Cmd[]>([
		{ id: 'new-chat', label: 'New chat', hint: '⌘⇧O', enabled: true, run: () => goto('/') },
		{ id: 'open-settings', label: 'Open settings', enabled: true, run: () => goto('/settings') },
		{
			id: 'abort-stream',
			label: 'Abort current stream',
			hint: 'Esc',
			enabled: chat.streaming,
			run: () => chat.cancel()
		},
		{
			id: 'sign-out',
			label: 'Sign out',
			enabled: true,
			run: async () => {
				await fetch('/logout', { method: 'POST', redirect: 'manual' });
				await goto('/login', { invalidateAll: true });
			}
		}
	]);

	let query = $state('');
	let active = $state(0);
	let dialogEl = $state<HTMLDivElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);
	let opener = $state<HTMLElement | null>(null);
	let wasOpen = false;

	const listboxId = 'command-palette-listbox';
	function optionId(i: number): string {
		return `command-palette-option-${i}`;
	}

	type Row =
		| { kind: 'cmd'; item: Cmd; section: 'COMMANDS' }
		| { kind: 'thread'; item: Conversation; section: 'THREADS' };

	const rows = $derived.by<Row[]>(() => {
		const cmdHits = fuzzyRank(query, commands, (c) => c.label).filter((h) => h.item.enabled);
		const threadHits = query
			? fuzzyRank(query, conversations, (c) => c.title || 'Untitled thread')
			: conversations.map((item) => ({ item, score: 0 }));
		const out: Row[] = [];
		for (const h of cmdHits) out.push({ kind: 'cmd', item: h.item, section: 'COMMANDS' });
		for (const h of threadHits) out.push({ kind: 'thread', item: h.item, section: 'THREADS' });
		return out.slice(0, 50);
	});

	$effect(() => { void rows; void query; active = 0; });

	$effect(() => {
		if (open && !wasOpen) {
			opener = activeHTMLElement();
			query = '';
			active = 0;
			void tick().then(() => {
				if (open) focusDialog(dialogEl, inputEl);
			});
		} else if (!open && wasOpen) {
			const restoreTarget = opener;
			opener = null;
			void tick().then(() => restoreFocus(restoreTarget));
		}
		wasOpen = open;
	});

	// A single highlight slides between rows instead of each row repainting,
	// so arrow-key and pointer movement read as one continuous selection.
	let highlight = $state<{ top: number; height: number } | null>(null);

	$effect(() => {
		void rows;
		if (!listEl) {
			highlight = null;
			return;
		}
		const el = listEl.querySelector<HTMLElement>(`[data-i="${active}"]`);
		el?.scrollIntoView({ block: 'nearest' });
		highlight = el ? { top: el.offsetTop, height: el.offsetHeight } : null;
	});

	function activate(i: number) {
		const row = rows[i];
		if (!row) return;
		onClose();
		if (row.kind === 'cmd') row.item.run();
		else goto(`/c/${row.item.id}`);
	}

	function onKeydown(e: KeyboardEvent) {
		if (trapTabKey(e, dialogEl)) return;
		if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			e.stopPropagation();
			if (rows.length) active = (active + 1) % rows.length;
			return;
		}
		if (e.key === 'ArrowUp') {
			e.preventDefault();
			e.stopPropagation();
			if (rows.length) active = (active - 1 + rows.length) % rows.length;
			return;
		}
		if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); activate(active); }
	}

	function sectionHead(i: number): string | null {
		if (i === 0) return rows[0].section;
		return rows[i].section !== rows[i - 1].section ? rows[i].section : null;
	}
</script>

{#if open}
	<div
		bind:this={dialogEl}
		class="cmdk"
		role="dialog"
		aria-label="Command palette"
		aria-modal="true"
		tabindex="-1"
		onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
		onkeydown={onKeydown}
		transition:fade={{ duration: 140, easing: cubicOut }}
	>
		<div class="cmdk__panel" in:fly={{ y: -8, duration: 220, easing: cubicOut }}>
			<input
				bind:this={inputEl}
				bind:value={query}
				type="text"
				class="cmdk__input"
				placeholder="Type a command or search threads…"
				autocomplete="off"
				spellcheck="false"
				aria-label="Command palette search"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded="true"
				aria-controls={listboxId}
				aria-activedescendant={rows[active] ? optionId(active) : undefined}
			/>
			<div id={listboxId} class="cmdk__list" bind:this={listEl} role="listbox" aria-label="Command palette results">
				{#if highlight}
					<div
						class="cmdk__highlight"
						aria-hidden="true"
						style:transform={`translateY(${highlight.top}px)`}
						style:height={`${highlight.height}px`}
					></div>
				{/if}
				{#if rows.length === 0}
					<div class="cmdk__empty">No matches</div>
				{/if}
				{#each rows as row, i (row.kind + ':' + row.item.id)}
					{@const head = sectionHead(i)}
					{#if head}<div class="cmdk__section">{head}</div>{/if}
					<div
						id={optionId(i)}
						class="cmdk__row {i === active ? 'cmdk__row--active' : ''}"
						role="option"
						aria-selected={i === active}
						tabindex="-1"
						data-i={i}
						onmousemove={() => (active = i)}
						onclick={() => activate(i)}
						onkeydown={onKeydown}
					>
						<span class="cmdk__row__label">
							{row.kind === 'cmd' ? row.item.label : row.item.title || 'Untitled thread'}
						</span>
						{#if row.kind === 'cmd' && row.item.hint}
							<span class="cmdk__row__hint">{row.item.hint}</span>
						{/if}
					</div>
				{/each}
			</div>
		</div>
	</div>
{/if}

<style>
	.cmdk {
		position: fixed;
		inset: 0;
		background: color-mix(in srgb, var(--ink-900) 50%, transparent);
		display: grid;
		place-items: start center;
		padding: max(12vh, calc(env(safe-area-inset-top, 0px) + 16px)) 16px 16px;
		z-index: 60;
		overscroll-behavior: contain;
	}
	.cmdk__panel {
		background: var(--bg-surface);
		border: var(--rule-ink);
		border-radius: var(--radius-0);
		box-shadow: var(--shadow-print-hover);
		width: 600px;
		max-width: 100%;
		max-height: 70vh;
		max-height: 70dvh;
		display: flex;
		flex-direction: column;
		position: relative;
		overflow: hidden;
	}
	.cmdk__input {
		border: 0;
		border-bottom: var(--rule-ink);
		border-radius: 0;
		background: transparent;
		font-family: var(--font-display);
		font-size: 19px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--fg-1);
		padding: 18px 18px 16px;
		outline: none;
		width: 100%;
		caret-color: var(--accent);
		transition: box-shadow var(--dur-fast) var(--ease-std);
	}
	.cmdk__input:focus {
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.cmdk__input::placeholder {
		color: var(--fg-3);
		font-weight: 500;
		opacity: 1;
	}
	.cmdk__list {
		position: relative;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 6px 0 8px;
		min-height: 0;
		scrollbar-width: thin;
		scrollbar-color: var(--border-default) transparent;
	}
	.cmdk__highlight {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		background: var(--accent-soft);
		box-shadow: inset 4px 0 0 var(--accent);
		pointer-events: none;
		transition: transform var(--dur-fast) var(--ease-out);
		will-change: transform;
	}
	.cmdk__section {
		position: relative;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--accent-fg);
		padding: 12px 18px 5px;
	}
	.cmdk__row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 9px 18px;
		cursor: pointer;
		color: var(--fg-1);
		font-size: 14px;
		font-weight: 500;
		transition: color var(--dur-fast) var(--ease-std);
		-webkit-tap-highlight-color: transparent;
	}
	.cmdk__row--active {
		color: var(--ink-900);
		font-weight: 600;
	}
	.cmdk__row:active {
		color: var(--accent-fg);
	}
	.cmdk__row__label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cmdk__row__hint {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
		color: var(--fg-1);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 1px 6px;
		border: 1px solid var(--ink-900);
		border-bottom-width: 2px;
		border-radius: var(--radius-1);
		background: var(--bg-surface);
		transition:
			color var(--dur-fast) var(--ease-std),
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std);
	}
	.cmdk__row--active .cmdk__row__hint {
		color: var(--fg-on-accent);
		background: var(--accent);
		border-color: var(--accent-press);
	}
	.cmdk__empty {
		position: relative;
		padding: 20px 16px;
		color: var(--fg-3);
		font-size: 13px;
		animation: nc-fade-in var(--dur-base) var(--ease-out);
	}
	@media (max-width: 760px) {
		.cmdk {
			padding-top: calc(env(safe-area-inset-top, 0px) + 12px);
		}
		.cmdk__panel {
			box-shadow: var(--shadow-print);
			max-height: calc(var(--visual-vh, 100dvh) - env(safe-area-inset-top, 0px) - 28px);
		}
		/* 16px stops iOS from zooming the page when the field takes focus. */
		.cmdk__input {
			font-size: 16px;
			min-height: 52px;
		}
		.cmdk__row {
			min-height: 44px;
		}
	}
</style>
