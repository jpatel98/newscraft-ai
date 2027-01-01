<script lang="ts">
	import { displayConversationTitle } from '$lib/utils/conversation-title-display';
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
		| { kind: 'cmd'; item: Cmd; section: 'Commands' }
		| { kind: 'thread'; item: Conversation; section: 'Chats' };

	const rows = $derived.by<Row[]>(() => {
		const cmdHits = fuzzyRank(query, commands, (c) => c.label).filter((h) => h.item.enabled);
		const threadHits = query
			? fuzzyRank(query, conversations, (c) => displayConversationTitle(c.title))
			: conversations.map((item) => ({ item, score: 0 }));
		const out: Row[] = [];
		for (const h of cmdHits) out.push({ kind: 'cmd', item: h.item, section: 'Commands' });
		for (const h of threadHits) out.push({ kind: 'thread', item: h.item, section: 'Chats' });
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
			<div class="cmdk__field">
			<svg class="cmdk__glyph" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
			<input
				bind:this={inputEl}
				bind:value={query}
				type="text"
				class="cmdk__input"
				placeholder="Type a command or search chats…"
				autocomplete="off"
				spellcheck="false"
				aria-label="Command palette search"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded="true"
				aria-controls={listboxId}
				aria-activedescendant={rows[active] ? optionId(active) : undefined}
			/>
			<kbd class="cmdk__esc" aria-hidden="true">Esc</kbd>
			</div>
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
						<span class="cmdk__row__icon" aria-hidden="true">{row.kind === 'cmd' ? '›' : '#'}</span>
						<span class="cmdk__row__label">
							{row.kind === 'cmd' ? row.item.label : displayConversationTitle(row.item.title)}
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
		background: color-mix(in srgb, var(--rail-900) 42%, transparent);
		display: grid;
		place-items: start center;
		padding: max(12vh, calc(env(safe-area-inset-top, 0px) + 16px)) 16px 16px;
		z-index: 60;
		overscroll-behavior: contain;
	}
	.cmdk__panel {
		background: var(--bg-surface);
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-pop), 0 24px 48px -16px rgba(15, 18, 25, 0.24);
		width: 620px;
		max-width: 100%;
		max-height: 70vh;
		max-height: 70dvh;
		display: flex;
		flex-direction: column;
		position: relative;
		overflow: hidden;
	}
	.cmdk__field {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 16px;
		border-bottom: 1px solid var(--border-soft);
	}
	.cmdk__glyph {
		flex-shrink: 0;
		color: var(--fg-3);
		transition: color var(--dur-fast) var(--ease-std);
	}
	.cmdk__field:focus-within .cmdk__glyph {
		color: var(--accent);
	}
	.cmdk__input {
		flex: 1;
		min-width: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		font-family: var(--font-body);
		font-size: 18px;
		font-weight: 400;
		letter-spacing: 0;
		color: var(--fg-1);
		padding: 18px 0;
		outline: none;
		width: 100%;
		caret-color: var(--accent);
	}
	.cmdk__input::placeholder {
		color: var(--fg-3);
		opacity: 1;
	}
	.cmdk__esc {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 6px;
		font-family: var(--font-body);
		font-size: 11.5px;
		font-weight: 500;
		color: var(--fg-3);
		background: var(--bg-raised);
		border: 1px solid var(--border-soft);
		border-radius: 4px;
	}
	.cmdk__list {
		position: relative;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 6px 8px 8px;
		min-height: 0;
		scrollbar-width: thin;
		scrollbar-color: var(--border-default) transparent;
	}
	/* One rounded highlight slides between rows (Slack quick-switcher style). */
	.cmdk__highlight {
		position: absolute;
		top: 0;
		left: 8px;
		right: 8px;
		background: var(--accent);
		border-radius: var(--radius-md);
		pointer-events: none;
		transition:
			transform var(--dur-fast) var(--ease-out),
			height var(--dur-fast) var(--ease-out);
		will-change: transform;
	}
	.cmdk__section {
		position: relative;
		font-family: var(--font-body);
		font-size: 12px;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
		color: var(--fg-3);
		padding: 10px 10px 4px;
	}
	.cmdk__row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 36px;
		padding: 7px 10px;
		border-radius: var(--radius-md);
		cursor: pointer;
		color: var(--fg-1);
		font-size: 14.5px;
		font-weight: 400;
		transition: color var(--dur-instant) var(--ease-std);
		-webkit-tap-highlight-color: transparent;
	}
	.cmdk__row--active {
		color: var(--fg-on-accent);
	}
	.cmdk__row:active {
		color: var(--fg-on-accent);
	}
	.cmdk__row__icon {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		border-radius: 5px;
		background: var(--bg-raised);
		color: var(--fg-3);
		font-size: 13px;
		font-weight: 600;
		line-height: 1;
		transition:
			background var(--dur-instant) var(--ease-std),
			color var(--dur-instant) var(--ease-std);
	}
	.cmdk__row--active .cmdk__row__icon {
		background: rgba(255, 255, 255, 0.2);
		color: var(--fg-on-accent);
	}
	.cmdk__row__label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cmdk__row__hint {
		font-family: var(--font-body);
		font-size: 12px;
		font-weight: 500;
		color: var(--fg-3);
		padding: 1px 6px;
		border: 1px solid var(--border-soft);
		border-radius: 4px;
		background: var(--bg-raised);
		transition:
			color var(--dur-instant) var(--ease-std),
			background var(--dur-instant) var(--ease-std),
			border-color var(--dur-instant) var(--ease-std);
	}
	.cmdk__row--active .cmdk__row__hint {
		color: var(--fg-on-accent);
		background: rgba(255, 255, 255, 0.16);
		border-color: rgba(255, 255, 255, 0.28);
	}
	.cmdk__empty {
		position: relative;
		padding: 20px 10px;
		color: var(--fg-3);
		font-size: 14px;
		animation: nc-fade-in var(--dur-base) var(--ease-out);
	}
	@media (max-width: 760px) {
		.cmdk {
			padding-top: calc(env(safe-area-inset-top, 0px) + 12px);
			padding-inline: 10px;
		}
		.cmdk__panel {
			max-height: calc(var(--visual-vh, 100dvh) - env(safe-area-inset-top, 0px) - 28px);
		}
		/* 16px stops iOS from zooming the page when the field takes focus. */
		.cmdk__input {
			font-size: 16px;
			min-height: 52px;
		}
		.cmdk__esc {
			display: none;
		}
		.cmdk__row {
			min-height: 44px;
		}
	}
</style>
