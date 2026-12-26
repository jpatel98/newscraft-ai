<script lang="ts">
	import ChevronDown from 'lucide-svelte/icons/chevron-down';
	import FileText from 'lucide-svelte/icons/file-text';
	import {
		ANSWER_USE_ACTIONS,
		type AnswerUseAction
	} from './journalist-ui';

	interface Props {
		messageId: string;
		disabled?: boolean;
		onSelect: (action: AnswerUseAction) => Promise<void> | void;
	}

	let { messageId, disabled = false, onSelect }: Props = $props();
	let open = $state(false);
	let dispatching = $state(false);
	let actionError = $state<string | null>(null);
	let wrapper: HTMLDivElement | undefined = $state();
	let trigger: HTMLButtonElement | undefined = $state();
	let menu: HTMLDivElement | undefined = $state();

	const menuId = $derived(`answer-actions-${messageId.replace(/[^A-Za-z0-9_-]/g, '-')}`);

	function menuButtons(): HTMLButtonElement[] {
		return menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')) : [];
	}

	function openMenu(focusFirst = false) {
		if (disabled || dispatching) return;
		actionError = null;
		open = true;
		if (focusFirst) queueMicrotask(() => menuButtons()[0]?.focus());
	}

	function closeMenu(restoreFocus = false) {
		open = false;
		if (restoreFocus) queueMicrotask(() => trigger?.focus());
	}

	function onWindowClick(event: MouseEvent) {
		if (!open || wrapper?.contains(event.target as Node)) return;
		closeMenu();
	}

	function onTriggerKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			openMenu(true);
		} else if (event.key === 'Escape' && open) {
			event.preventDefault();
			closeMenu(true);
		}
	}

	function onMenuKeydown(event: KeyboardEvent) {
		const buttons = menuButtons();
		const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === 'Escape') {
			event.preventDefault();
			closeMenu(true);
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			buttons[(index + 1 + buttons.length) % buttons.length]?.focus();
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
		} else if (event.key === 'Home') {
			event.preventDefault();
			buttons[0]?.focus();
		} else if (event.key === 'End') {
			event.preventDefault();
			buttons.at(-1)?.focus();
		}
	}

	function select(action: AnswerUseAction) {
		closeMenu(true);
		dispatching = true;
		actionError = null;
		void Promise.resolve(onSelect(action))
			.catch(() => {
				actionError = "Couldn't start that format. Your answer is unchanged.";
			})
			.finally(() => {
				dispatching = false;
			});
	}
</script>

<svelte:window onclick={onWindowClick} />

<div class="answer-actions" bind:this={wrapper}>
	<button
		bind:this={trigger}
		type="button"
		class="answer-actions__trigger"
		disabled={disabled || dispatching}
		aria-haspopup="menu"
		aria-controls={menuId}
		aria-expanded={open}
		onclick={() => (open ? closeMenu() : openMenu())}
		onkeydown={onTriggerKeydown}
	>
		<FileText size="11" strokeWidth={1.6} aria-hidden="true" />
		<span>{dispatching ? 'Starting' : 'Use answer'}</span>
		<span class="answer-actions__chev" aria-hidden="true"><ChevronDown size="11" strokeWidth={1.7} /></span>
	</button>

	{#if open}
		<!-- Phone only: the menu is a bottom sheet and this dims the page behind it. -->
		<button
			type="button"
			class="answer-actions__scrim"
			tabindex="-1"
			aria-hidden="true"
			onclick={() => closeMenu()}
		></button>
		<div
			bind:this={menu}
			id={menuId}
			class="answer-actions__menu"
			role="menu"
			tabindex="-1"
			aria-label="Use answer as"
			onkeydown={onMenuKeydown}
		>
			<div class="answer-actions__sheet-title" aria-hidden="true">Use answer as</div>
			{#each ANSWER_USE_ACTIONS as action (action.action)}
				<button
					type="button"
					class="answer-actions__item"
					role="menuitem"
					onclick={() => select(action.action)}
				>
					{action.label}
				</button>
			{/each}
		</div>
	{/if}

	{#if actionError}
		<span class="answer-actions__error" role="status">{actionError}</span>
	{/if}
</div>

<style>
	.answer-actions {
		position: relative;
		display: inline-flex;
		align-items: center;
	}

	.answer-actions__trigger {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 28px;
		padding: 0 8px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm, 6px);
		background: transparent;
		color: var(--fg-3);
		font-family: var(--font-body);
		font-size: 12.5px;
		font-weight: 500;
		text-transform: none;
		letter-spacing: 0;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		transition:
			color var(--dur-fast) var(--ease-std),
			background var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	@media (hover: hover) {
		.answer-actions__trigger:hover:not(:disabled) {
			background: var(--bg-raised);
			color: var(--fg-1);
		}
	}

	.answer-actions__trigger[aria-expanded='true'] {
		background: var(--cobalt-50);
		color: var(--cobalt-700);
	}

	.answer-actions__trigger:active:not(:disabled) {
		transform: scale(0.97);
	}

	.answer-actions__chev {
		display: inline-flex;
		transition: transform var(--dur-base) var(--ease-out);
	}

	.answer-actions__trigger[aria-expanded='true'] .answer-actions__chev {
		transform: rotate(180deg);
	}

	.answer-actions__trigger:focus-visible,
	.answer-actions__item:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}

	.answer-actions__trigger:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.answer-actions__menu {
		position: absolute;
		left: 0;
		bottom: calc(100% + 5px);
		z-index: 25;
		width: 210px;
		padding: 4px;
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-md, 8px);
		background: var(--bg-surface);
		box-shadow: var(--shadow-pop);
		transform-origin: bottom left;
		animation: nc-pop var(--dur-fast) var(--ease-out) both;
	}

	.answer-actions__item {
		display: block;
		width: 100%;
		min-height: 34px;
		padding: 7px 10px;
		border: 0;
		border-radius: var(--radius-sm, 6px);
		background: transparent;
		color: var(--fg-1);
		font-family: var(--font-body);
		font-size: 13.5px;
		font-weight: 500;
		line-height: 1.3;
		letter-spacing: 0;
		text-align: left;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		transition: background var(--dur-instant) var(--ease-std);
	}

	@media (hover: hover) {
		.answer-actions__item:hover {
			background: var(--accent);
			color: var(--fg-on-accent, #fff);
		}
	}

	.answer-actions__item:focus-visible,
	.answer-actions__item:active {
		background: var(--bg-raised);
	}

	.answer-actions__error {
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}

	.answer-actions__error {
		position: absolute;
		left: 0;
		top: calc(100% + 5px);
		width: max-content;
		max-width: min(300px, 70vw);
		font-family: var(--font-body);
		font-size: 12px;
		color: var(--danger-fg, #b34040);
	}

	.answer-actions__scrim,
	.answer-actions__sheet-title {
		display: none;
	}
	/* Phone: a bottom sheet with full-width rows instead of a small dropdown.
	 * Fixed positioning also keeps it from being clipped by the scrolling
	 * action bar above the composer. */
	@media (max-width: 760px) {
		.answer-actions__trigger {
			min-height: 44px;
			padding-inline: 8px;
		}
		.answer-actions__scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 70;
			padding: 0;
			border: 0;
			background: color-mix(in srgb, var(--rail-900, var(--ink-900)) 36%, transparent);
			cursor: default;
			animation: nc-fade-in var(--dur-base) var(--ease-out) both;
		}
		.answer-actions__menu {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 71;
			width: auto;
			padding: 6px 8px calc(10px + env(safe-area-inset-bottom, 0px));
			border-width: 1px 0 0;
			border-radius: 16px 16px 0 0;
			box-shadow: var(--shadow-3);
			animation: nc-slide-up var(--dur-slow) var(--ease-emphasized) both;
		}
		/* Grab handle: tells the eye this is a sheet. */
		.answer-actions__menu::before {
			content: '';
			display: block;
			width: 36px;
			height: 4px;
			margin: 2px auto 0;
			border-radius: 999px;
			background: var(--border-strong);
		}
		.answer-actions__sheet-title {
			display: block;
			padding: 10px 12px 6px;
			color: var(--fg-1);
			font-family: var(--font-body);
			font-size: 15px;
			font-weight: 650;
			text-transform: none;
			letter-spacing: -0.01em;
		}
		.answer-actions__item {
			min-height: 48px;
			padding: 12px;
			border-radius: 10px;
			font-size: 16px;
		}
	}
</style>
