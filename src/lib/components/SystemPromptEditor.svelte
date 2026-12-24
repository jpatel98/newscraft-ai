<script lang="ts">
	import { tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import X from 'lucide-svelte/icons/x';

	interface Props {
		conversationId: string;
		initial: string | null;
		open: boolean;
		onClose: () => void;
	}
	let { conversationId, initial, open, onClose }: Props = $props();

	const MAX = 8000;

	let value = $state('');
	let saving = $state(false);
	let error = $state<string | null>(null);
	let textarea = $state<HTMLTextAreaElement | null>(null);

	let prevId = '';
	let prevOpen = false;
	$effect(() => {
		if (open && (!prevOpen || conversationId !== prevId)) {
			value = initial ?? '';
			error = null;
			void tick().then(() => textarea?.focus());
		}
		prevOpen = open;
		prevId = conversationId;
	});

	const charCount = $derived(value.length);
	const overLimit = $derived(charCount > MAX);

	async function save() {
		if (saving || overLimit) return;
		const trimmed = value.trim();
		const payload = trimmed.length === 0 ? null : value;
		saving = true;
		error = null;
		try {
			const res = await fetch(`/api/conversations/${conversationId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ systemPrompt: payload })
			});
			if (!res.ok) {
				const text = await res.text().catch(() => '');
				error = text || `save failed (${res.status})`;
				return;
			}
			await invalidateAll();
			onClose();
		} catch (e) {
			error = e instanceof Error ? e.message : 'save failed';
		} finally {
			saving = false;
		}
	}

	async function reset() {
		if (saving) return;
		value = '';
		saving = true;
		error = null;
		try {
			const res = await fetch(`/api/conversations/${conversationId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ systemPrompt: null })
			});
			if (!res.ok) {
				const text = await res.text().catch(() => '');
				error = text || `reset failed (${res.status})`;
				return;
			}
			await invalidateAll();
			onClose();
		} catch (e) {
			error = e instanceof Error ? e.message : 'reset failed';
		} finally {
			saving = false;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		} else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
			e.preventDefault();
			void save();
		}
	}
</script>

<svelte:window onkeydown={onKey} />

{#if open}
	<button type="button" class="sp-backdrop" aria-label="Close editor" onclick={onClose}></button>
	<div class="sp-panel" role="dialog" aria-label="System prompt editor" aria-modal="true">
		<header class="sp-panel__head">
			<div>
				<div class="sp-panel__eyebrow">Thread</div>
				<h2 class="sp-panel__title">System prompt</h2>
			</div>
			<button type="button" class="sp-close" onclick={onClose} aria-label="Close">
				<X size="14" strokeWidth={1.5} />
			</button>
		</header>

		<div class="sp-panel__body">
			<label for="sp-textarea" class="sp-label">Override</label>
			<textarea
				id="sp-textarea"
				bind:this={textarea}
				bind:value
				class="sp-textarea"
				rows="14"
				maxlength={MAX + 200}
				placeholder="Leave empty to use the default. The override is injected as a leading system message on every turn in this thread."
				spellcheck="false"
			></textarea>
			<div class="sp-meta">
				<span class="sp-counter" class:sp-counter--over={overLimit}>{charCount} / {MAX}</span>
				{#if error}
					<span class="sp-error">{error}</span>
				{/if}
			</div>
		</div>

		<footer class="sp-panel__foot">
			<div class="sp-foot__note">Applies to new messages in this thread.</div>
			<div class="sp-foot__actions">
				<button
					type="button"
					class="sp-btn sp-btn--ghost"
					onclick={reset}
					disabled={saving || (initial ?? '').length === 0}
				>
					Reset to default
				</button>
				<button
					type="button"
					class="sp-btn sp-btn--primary"
					onclick={save}
					disabled={saving || overLimit}
				>
					{saving ? 'Saving…' : 'Save'}
				</button>
			</div>
		</footer>
	</div>
{/if}

<style>
	/* Base layout lives in components.css; this adds motion, press feedback
	 * and phone sizing. Enter only: the panel unmounts instantly on close. */
	.sp-backdrop {
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.sp-panel {
		animation: nc-slide-in-right var(--dur-slow) var(--ease-emphasized) both;
	}
	.sp-textarea {
		transition:
			border-color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-fast) var(--ease-std),
			background-color var(--dur-fast) var(--ease-std);
	}
	.sp-textarea:focus {
		background: var(--bg-surface);
	}
	.sp-counter {
		font-variant-numeric: tabular-nums;
		transition: color var(--dur-fast) var(--ease-std);
	}
	.sp-error {
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.sp-close,
	.sp-btn {
		-webkit-tap-highlight-color: transparent;
		transition:
			background-color var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}
	.sp-close:active,
	.sp-btn:active:not(:disabled) {
		transform: translateY(1px) scale(0.98);
	}
	.sp-btn--primary:active:not(:disabled) {
		background: var(--cobalt-700);
		border-color: var(--cobalt-700);
	}
	.sp-btn {
		min-height: 36px;
		border-radius: var(--radius-0);
		font-weight: var(--fw-bold);
	}

	/* ---- Front-page look: ink edge, 800 headline, mono kickers ---- */
	.sp-panel {
		border-left: var(--rule-ink);
	}
	@media (max-width: 760px) {
		.sp-panel {
			border-left: 0;
		}
	}
	.sp-panel__head {
		border-bottom: var(--rule-ink-thin);
	}
	.sp-panel__head::before {
		height: 3px;
	}
	.sp-panel__eyebrow {
		font-size: 11px;
		font-weight: var(--fw-bold);
		letter-spacing: 0.08em;
		color: var(--accent);
	}
	.sp-panel__title {
		font-size: 22px;
		font-weight: var(--fw-black);
		letter-spacing: -0.02em;
		line-height: 1.1;
	}
	.sp-label {
		font-size: 11px;
		font-weight: var(--fw-bold);
		letter-spacing: 0.08em;
		color: var(--fg-2);
	}
	.sp-textarea {
		border-color: var(--ink-400);
		border-radius: var(--radius-0);
	}
	.sp-textarea:focus {
		border-color: var(--ink-900);
	}
	.sp-btn--ghost {
		border-color: var(--ink-900);
		color: var(--fg-1);
	}
	.sp-btn--primary {
		background: var(--ink-900);
		border-color: var(--ink-900);
		color: var(--ink-0);
	}
	@media (hover: hover) {
		.sp-btn--primary:hover:not(:disabled) {
			background: var(--accent);
			border-color: var(--accent);
		}
	}
	.sp-btn--primary:active:not(:disabled) {
		background: var(--accent-press);
		border-color: var(--accent-press);
	}

	@media (max-width: 760px) {
		.sp-panel {
			width: 100vw;
			border-left: 0;
			padding-bottom: env(safe-area-inset-bottom, 0px);
		}
		.sp-panel__head {
			padding-top: calc(env(safe-area-inset-top, 0px) + 18px);
		}
		.sp-close {
			width: 44px;
			height: 44px;
			align-items: center;
			justify-content: center;
			margin: -8px -10px 0 0;
		}
		/* 16px keeps iOS from zooming into the field. */
		.sp-textarea {
			font-size: 16px;
			min-height: 200px;
		}
		.sp-foot__actions {
			display: grid;
			grid-template-columns: 1fr 1fr;
		}
		.sp-btn {
			min-height: 44px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sp-backdrop,
		.sp-panel,
		.sp-error {
			animation: none;
		}
	}
</style>
