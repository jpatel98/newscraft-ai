<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { tick } from 'svelte';
	import { activeHTMLElement, focusDialog, restoreFocus, trapTabKey } from '$lib/utils/focus';

	let { data } = $props();

	const accountName = $derived(data.user?.name || data.user?.email || 'Your account');
	const accountEmail = $derived(
		data.user?.email && data.user.email !== accountName ? data.user.email : ''
	);
	const accountInitials = $derived(
		accountName
			.trim()
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((part: string) => part[0]?.toUpperCase() ?? '')
			.join('')
	);
	const chatCount = $derived(data.conversations.length);

	// --- Newsroom context ---
	let newsroomTimezone = $state('');
	let newsroomHomeMarket = $state('');
	let newsroomDomains = $state('');
	let newsroomShowName = $state('');
	let newsroomAirTime = $state('');
	let newsroomAudience = $state('');
	let newsroomBeats = $state('');
	let newsroomStyleNotes = $state('');
	let newsroomRecentlyCovered = $state('');
	let newsroomHydrated = $state(false);
	let newsroomBusy = $state(false);
	let newsroomMsg = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);

	type NewsroomProfileResponse = {
		timezone: string;
		homeMarket: string;
		preferredDomains: string[];
		showName?: string;
		airTimeLocal?: string;
		audience?: string;
		beats?: string[];
		styleNotes?: string;
		recentlyCovered?: Array<{ subject: string; coveredAt: number }>;
	};

	function applyNewsroomProfile(profile: NewsroomProfileResponse) {
		newsroomTimezone = profile.timezone;
		newsroomHomeMarket = profile.homeMarket;
		newsroomDomains = profile.preferredDomains.join(', ');
		newsroomShowName = profile.showName ?? '';
		newsroomAirTime = profile.airTimeLocal ?? '';
		newsroomAudience = profile.audience ?? '';
		newsroomBeats = (profile.beats ?? []).join(', ');
		newsroomStyleNotes = profile.styleNotes ?? '';
		newsroomRecentlyCovered = (profile.recentlyCovered ?? []).map((entry) => entry.subject).join('\n');
	}

	$effect(() => {
		if (newsroomHydrated) return;
		applyNewsroomProfile(data.newsroomProfile);
		newsroomHydrated = true;
	});

	async function submitNewsroomProfile(e: Event) {
		e.preventDefault();
		newsroomBusy = true;
		newsroomMsg = null;
		try {
			const preferredDomains = newsroomDomains
				.split(/[\s,]+/)
				.map((domain) => domain.trim())
				.filter(Boolean);
			const response = await fetch('/api/settings/newsroom-profile', {
				method: 'PATCH',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({
					timezone: newsroomTimezone,
					homeMarket: newsroomHomeMarket,
					preferredDomains,
					showName: newsroomShowName,
					airTimeLocal: newsroomAirTime.trim(),
					audience: newsroomAudience,
					beats: newsroomBeats
						.split(',')
						.map((beat) => beat.trim())
						.filter(Boolean),
					styleNotes: newsroomStyleNotes,
					recentlyCovered: newsroomRecentlyCovered
						.split('\n')
						.map((subject) => subject.trim())
						.filter(Boolean)
				})
			});
			const result = (await response.json().catch(() => null)) as
				| {
						message?: string;
						profile?: NewsroomProfileResponse;
				  }
				| null;
			if (!response.ok || !result?.profile) {
				newsroomMsg = {
					kind: 'err',
					text: result?.message || 'Could not save newsroom context.'
				};
				return;
			}
			applyNewsroomProfile(result.profile);
			newsroomMsg = { kind: 'ok', text: 'Newsroom context saved.' };
		} catch {
			newsroomMsg = { kind: 'err', text: 'Could not save newsroom context.' };
		} finally {
			newsroomBusy = false;
		}
	}

	// --- Change password ---
	let pwCurrent = $state('');
	let pwNew = $state('');
	let pwConfirm = $state('');
	let pwBusy = $state(false);
	let pwMsg = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);

	async function submitPassword(e: Event) {
		e.preventDefault();
		pwMsg = null;
		if (pwNew.length < 8) {
			pwMsg = { kind: 'err', text: 'New password must be at least 8 characters.' };
			return;
		}
		if (pwNew !== pwConfirm) {
			pwMsg = { kind: 'err', text: 'New password and confirmation do not match.' };
			return;
		}
		if (pwNew === pwCurrent) {
			pwMsg = { kind: 'err', text: 'New password must differ from current.' };
			return;
		}
		pwBusy = true;
		try {
			const r = await fetch('/api/settings/password', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ current: pwCurrent, new: pwNew })
			});
			if (!r.ok) {
				pwMsg = { kind: 'err', text: 'Could not update the password.' };
				return;
			}
			pwMsg = { kind: 'ok', text: 'Password updated.' };
			pwCurrent = '';
			pwNew = '';
			pwConfirm = '';
		} catch {
			pwMsg = { kind: 'err', text: 'Could not update the password.' };
		} finally {
			pwBusy = false;
		}
	}

	// --- Wipe DB ---
	let wipePhrase = $state('');
	let wipeBusy = $state(false);
	let wipeShowConfirm = $state(false);
	let wipeMsg = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);
	let wipeDialog = $state<HTMLDivElement | null>(null);
	let wipeCancelButton = $state<HTMLButtonElement | null>(null);
	let wipeOpener = $state<HTMLElement | null>(null);
	let wasWipeConfirmOpen = false;
	const PHRASE = 'WIPE-EVERYTHING';
	const wipeArmed = $derived(wipePhrase === PHRASE);

	function openWipeConfirm() {
		if (!wipeArmed) return;
		wipeShowConfirm = true;
	}
	function cancelWipe() {
		if (wipeBusy) return;
		wipeShowConfirm = false;
	}

	function onWipeKeydown(event: KeyboardEvent) {
		if (trapTabKey(event, wipeDialog)) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelWipe();
		}
	}

	$effect(() => {
		if (wipeShowConfirm && !wasWipeConfirmOpen) {
			wipeOpener = activeHTMLElement();
			void tick().then(() => {
				if (wipeShowConfirm) focusDialog(wipeDialog, wipeCancelButton);
			});
		} else if (!wipeShowConfirm && wasWipeConfirmOpen) {
			const restoreTarget = wipeOpener;
			wipeOpener = null;
			void tick().then(() => restoreFocus(restoreTarget));
		}
		wasWipeConfirmOpen = wipeShowConfirm;
	});

	async function confirmWipe() {
		wipeBusy = true;
		wipeMsg = null;
		try {
			const r = await fetch('/api/settings/wipe-db', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ confirm: PHRASE })
			});
			if (!r.ok) {
				wipeMsg = { kind: 'err', text: 'Could not wipe conversations.' };
				wipeShowConfirm = false;
				return;
			}
			await invalidateAll();
			goto('/');
		} catch {
			wipeMsg = { kind: 'err', text: 'Could not wipe conversations.' };
			wipeShowConfirm = false;
		} finally {
			wipeBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Settings · NewsCraft</title>
</svelte:head>

<div class="page">
	<div class="settings">
		<header class="settings__masthead">
			<div class="settings__eyebrow">Settings</div>
			<h1 class="settings__title">Account &amp; preferences</h1>
			<p class="settings__intro">
				Your account, newsroom context, data and password.
			</p>
		</header>

		<section class="settings__group" style:--i={0} aria-labelledby="settings-account">
			<div class="settings__group__head">
				<h2 id="settings-account" class="settings__group__title">Account</h2>
				<p class="settings__group__copy">Manage sign-in state and account access.</p>
			</div>
			<div class="settings__section-body">
				<div class="settings__profile" aria-label="Account summary">
					<span class="settings__avatar" aria-hidden="true">{accountInitials}</span>
					<div class="settings__profile__text">
						<div class="settings__profile__name">{accountName}</div>
						<div class="settings__profile__meta">
							{#if accountEmail}<span>{accountEmail}</span><span aria-hidden="true">·</span>{/if}
							<span class="settings__profile__status">{data.user ? 'Signed in' : 'Signed out'}</span>
							<span aria-hidden="true">·</span>
							<span>{chatCount} chat{chatCount === 1 ? '' : 's'}</span>
						</div>
					</div>
				</div>
			</div>
			</section>

			<section class="settings__group" style:--i={1} aria-labelledby="settings-newsroom">
				<div class="settings__group__head">
					<h2 id="settings-newsroom" class="settings__group__title">Newsroom</h2>
					<p class="settings__group__copy">Set the local context used for current reporting.</p>
				</div>
				<div class="settings__section-body">
					<form class="settings__form newsroom-form" onsubmit={submitNewsroomProfile}>
						<div class="field">
							<label class="field__label" for="newsroom-timezone">Timezone</label>
							<input
								id="newsroom-timezone"
								class="field__input"
								type="text"
								list="newsroom-timezones"
								bind:value={newsroomTimezone}
								required
								spellcheck="false"
								autocomplete="off"
							/>
							<datalist id="newsroom-timezones">
								<option value="America/Toronto"></option>
								<option value="America/Vancouver"></option>
								<option value="America/Edmonton"></option>
								<option value="America/Winnipeg"></option>
								<option value="America/Halifax"></option>
								<option value="America/St_Johns"></option>
								<option value="America/New_York"></option>
								<option value="America/Chicago"></option>
								<option value="America/Denver"></option>
								<option value="America/Los_Angeles"></option>
								<option value="Europe/London"></option>
								<option value="UTC"></option>
							</datalist>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-market">Home market</label>
							<input
								id="newsroom-market"
								class="field__input"
								type="text"
								maxlength="120"
								bind:value={newsroomHomeMarket}
								placeholder="Toronto, Ontario"
							/>
						</div>
						<div class="field field--wide">
							<label class="field__label" for="newsroom-domains">Preferred domains</label>
							<textarea
								id="newsroom-domains"
								class="field__input newsroom-form__domains"
								rows="2"
								bind:value={newsroomDomains}
								placeholder="cbc.ca, toronto.ca"
								spellcheck="false"
							></textarea>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-show-name">Show name</label>
							<input
								id="newsroom-show-name"
								class="field__input"
								type="text"
								maxlength="120"
								bind:value={newsroomShowName}
								placeholder="CityNews at Six"
							/>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-air-time">Air time (HH:MM)</label>
							<input
								id="newsroom-air-time"
								class="field__input"
								type="text"
								inputmode="numeric"
								pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
								maxlength="5"
								bind:value={newsroomAirTime}
								placeholder="18:00"
								autocomplete="off"
								spellcheck="false"
							/>
							<p class="field__hint">24-hour time in the newsroom timezone. Leave blank if the show has no fixed air time.</p>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-audience">Audience</label>
							<input
								id="newsroom-audience"
								class="field__input"
								type="text"
								maxlength="160"
								bind:value={newsroomAudience}
								placeholder="GTA general audience"
							/>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-beats">Beats</label>
							<input
								id="newsroom-beats"
								class="field__input"
								type="text"
								bind:value={newsroomBeats}
								placeholder="local government, transit, police and courts, weather"
								autocomplete="off"
							/>
							<p class="field__hint">Comma-separated, up to 12.</p>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-style-notes">Style notes</label>
							<textarea
								id="newsroom-style-notes"
								class="field__input newsroom-form__notes"
								rows="4"
								maxlength="1200"
								bind:value={newsroomStyleNotes}
								placeholder={'No "alleged" twice in one sentence. Numbers as words under ten.'}
							></textarea>
						</div>
						<div class="field">
							<label class="field__label" for="newsroom-recently-covered">Recently covered</label>
							<textarea
								id="newsroom-recently-covered"
								class="field__input newsroom-form__notes"
								rows="4"
								bind:value={newsroomRecentlyCovered}
								placeholder="One story per line"
							></textarea>
							<p class="field__hint">One per line, up to 30. Threads from the last 7 days are added automatically.</p>
						</div>
						<div class="settings__form-actions">
							<button type="submit" class="btn btn--primary settings__submit" disabled={newsroomBusy} aria-busy={newsroomBusy}>
								{#if newsroomBusy}<span class="settings__spinner" aria-hidden="true"></span>{/if}
								{newsroomBusy ? 'Saving…' : 'Save newsroom context'}
							</button>
						</div>
						{#if newsroomMsg}
							<div class="settings__msg {newsroomMsg.kind === 'ok' ? 'settings__ok' : 'field__error'}" role={newsroomMsg.kind === 'ok' ? 'status' : 'alert'}>
								{newsroomMsg.text}
							</div>
						{/if}
					</form>
				</div>
			</section>

			<section class="settings__group settings__group--half" style:--i={2} aria-labelledby="settings-data">
			<div class="settings__group__head">
				<h2 id="settings-data" class="settings__group__title">Data</h2>
				<p class="settings__group__copy">Keep a copy of your conversations.</p>
			</div>
			<div class="settings__section-body">
				<div class="settings__section-title">Export conversations</div>
				<p class="settings__section-copy">
					Download a copy of every conversation, newest conversations first.
				</p>
				<a class="btn btn--ghost" href="/api/settings/export" download>
					Download conversations
				</a>
			</div>
		</section>

		<section class="settings__group settings__group--half" style:--i={3} aria-labelledby="settings-session">
			<div class="settings__group__head">
				<h2 id="settings-session" class="settings__group__title">Sessions</h2>
				<p class="settings__group__copy">End the current browser session.</p>
			</div>
			<div class="settings__section-body settings__session">
				<div>
					<div class="settings__section-title">Signed in session</div>
					<p class="settings__section-copy">Sign out of this device.</p>
				</div>
				<form method="post" action="/logout">
					<button type="submit" class="btn btn--ghost">Sign out</button>
				</form>
			</div>
		</section>

		<section class="settings__group" style:--i={4} aria-labelledby="settings-security">
			<div class="settings__group__head">
				<h2 id="settings-security" class="settings__group__title">Security</h2>
				<p class="settings__group__copy">Update the password for this account.</p>
			</div>
			<div class="settings__section-body">
				<form class="settings__form password-form" onsubmit={submitPassword} autocomplete="off">
					<div class="field">
						<label class="field__label" for="pw-current">Current password</label>
						<input
							id="pw-current"
							class="field__input"
							type="password"
							autocomplete="current-password"
							bind:value={pwCurrent}
							required
						/>
					</div>
					<div class="field">
						<label class="field__label" for="pw-new">New password</label>
						<input
							id="pw-new"
							class="field__input"
							type="password"
							autocomplete="new-password"
							minlength={8}
							bind:value={pwNew}
							required
						/>
					</div>
					<div class="field">
						<label class="field__label" for="pw-confirm">Confirm new password</label>
						<input
							id="pw-confirm"
							class="field__input"
							type="password"
							autocomplete="new-password"
							minlength={8}
							bind:value={pwConfirm}
							required
						/>
					</div>
					<div class="settings__form-actions">
						<button type="submit" class="btn btn--primary settings__submit" disabled={pwBusy} aria-busy={pwBusy}>
							{#if pwBusy}<span class="settings__spinner" aria-hidden="true"></span>{/if}
							{pwBusy ? 'Updating…' : 'Update password'}
						</button>
					</div>
					{#if pwMsg}
						<div class="settings__msg {pwMsg.kind === 'ok' ? 'settings__ok' : 'field__error'}" role={pwMsg.kind === 'ok' ? 'status' : 'alert'}>
							{pwMsg.text}
						</div>
					{/if}
				</form>
			</div>
		</section>

		<section class="settings__group settings__group--danger" style:--i={5} aria-labelledby="settings-danger">
			<div class="settings__group__head">
				<h2 id="settings-danger" class="settings__group__title">Danger zone</h2>
				<p class="settings__group__copy">Destructive actions require confirmation.</p>
			</div>
			<div class="settings__section-body">
				<div class="settings__danger">
					<div class="settings__danger__title">Wipe all conversations</div>
					<div class="settings__danger__copy">
						Deletes every conversation and message. Accounts and passwords are kept. This
						cannot be undone.
					</div>
					<div class="field settings__danger__field">
						<label class="field__label" for="wipe-phrase">
							Type <code class="settings__phrase">{PHRASE}</code>
							to enable
						</label>
						<input
							id="wipe-phrase"
							class="field__input"
							type="text"
							autocomplete="off"
							spellcheck="false"
							bind:value={wipePhrase}
						/>
						<button
							type="button"
							class="btn btn--danger"
							disabled={!wipeArmed || wipeBusy}
							onclick={openWipeConfirm}
						>
							Wipe everything
						</button>
					</div>
					{#if wipeMsg}
						<div class="settings__msg {wipeMsg.kind === 'ok' ? 'settings__ok' : 'field__error'}" role={wipeMsg.kind === 'ok' ? 'status' : 'alert'}>
							{wipeMsg.text}
						</div>
					{/if}
				</div>
			</div>
		</section>
	</div>
</div>

{#if wipeShowConfirm}
	<div
		bind:this={wipeDialog}
		class="kbd-help"
		role="dialog"
		aria-modal="true"
		aria-labelledby="wipe-confirm-title"
		aria-describedby="wipe-confirm-copy"
		tabindex="-1"
		onkeydown={onWipeKeydown}
	>
		<button
			type="button"
			class="modal-backdrop"
			aria-label="Close dialog"
			aria-hidden="true"
			tabindex="-1"
			onclick={cancelWipe}
		></button>
		<div class="kbd-help__panel" role="document">
			<div id="wipe-confirm-title" class="kbd-help__title">Wipe everything?</div>
			<div class="kbd-help__sub">This cannot be undone</div>
			<p id="wipe-confirm-copy" class="settings__confirm-copy">
				All {data.conversations.length} conversation{data.conversations.length === 1 ? '' : 's'}
				and every message will be deleted. Accounts and passwords stay.
			</p>
			<div class="settings__confirm-actions">
				<button
					bind:this={wipeCancelButton}
					type="button"
					class="btn btn--ghost"
					onclick={cancelWipe}
					disabled={wipeBusy}
				>
					Cancel
				</button>
				<button
					type="button"
					class="btn btn--danger"
					onclick={confirmWipe}
					disabled={wipeBusy}
				>
					{wipeBusy ? 'Wiping…' : 'Yes, wipe everything'}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	/* ---- Entrance: masthead, then each group with a 40ms stagger ---- */
	.settings__masthead,
	.settings__group {
		animation: nc-rise var(--dur-slow) var(--ease-emphasized) both;
	}
	.settings__group {
		animation-delay: calc(40ms + var(--i, 0) * 40ms);
	}

	/* ---- Preferences look: calm title, soft dividers, rounded controls ---- */
	/* ---- Layout: a two-column grid of cards that uses the pane's width.
	 * Account, Newsroom, Security and Danger zone span both columns; Data and
	 * Sessions sit side by side. Phones stack everything in one column. */
	.settings {
		max-width: 980px;
		padding-top: 48px;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
		align-items: start;
	}
	.settings > * {
		grid-column: 1 / -1;
	}
	.settings > .settings__group--half {
		grid-column: auto;
		align-self: stretch;
	}
	.settings__masthead {
		border-top: 0;
		padding-top: 0;
		margin-bottom: 8px;
	}
	.settings__eyebrow {
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: var(--fw-medium);
		text-transform: none;
		letter-spacing: 0;
		color: var(--fg-3);
	}
	.settings__title {
		font-size: 26px;
		line-height: 1.2;
		font-weight: var(--fw-semibold);
		letter-spacing: -0.015em;
		margin-top: 4px;
		text-wrap: balance;
	}
	.settings__intro {
		font-size: 15px;
		margin-top: 6px;
		color: var(--fg-3);
	}
	.settings__group {
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding: 20px 24px 22px;
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-lg);
		background: var(--bg-surface);
		box-shadow: var(--shadow-print-sm);
	}
	.settings__group:last-child {
		border-bottom: 1px solid var(--border-soft);
	}
	.settings__group__head {
		padding-bottom: 14px;
		border-bottom: 1px solid var(--border-soft);
	}
	/* Cards with a short body read better with the body right under the title. */
	.settings__group--half .settings__section-body {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		flex: 1;
	}
	.settings__group--half .settings__section-body > :last-child {
		margin-top: auto;
	}
	.settings__group__title {
		font-family: var(--font-body);
		font-size: 16px;
		line-height: 1.3;
		font-weight: var(--fw-semibold);
		text-transform: none;
		letter-spacing: 0;
		color: var(--fg-1);
		margin-bottom: 4px;
	}
	.settings__group__copy {
		font-size: 13.5px;
		color: var(--fg-3);
	}
	.settings__group--danger {
		border-color: color-mix(in srgb, var(--flag-500) 22%, var(--border-soft));
	}
	.settings__group--danger .settings__group__title {
		color: var(--flag-700);
	}
	.settings__section-title {
		font-family: var(--font-body);
		font-size: 15px;
		font-weight: var(--fw-semibold);
		letter-spacing: 0;
	}
	.settings__section-copy {
		color: var(--fg-3);
	}
	.settings__profile {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
	}
	.settings__avatar {
		flex: none;
		display: inline-grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border-radius: var(--radius-md);
		background: var(--cobalt-50);
		color: var(--cobalt-700);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--cobalt-500) 14%, transparent);
		font-size: 17px;
		font-weight: var(--fw-semibold);
	}
	.settings__profile__text {
		min-width: 0;
	}
	.settings__profile__name {
		font-size: 17px;
		font-weight: var(--fw-semibold);
		letter-spacing: -0.01em;
		color: var(--fg-1);
		overflow-wrap: anywhere;
	}
	.settings__profile__meta {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 2px;
		font-size: 13.5px;
		color: var(--fg-3);
		overflow-wrap: anywhere;
	}
	.settings__profile__status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--signal-700);
		font-weight: var(--fw-medium);
	}
	.settings__profile__status::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--signal-500);
	}
	.settings .field__label {
		font-family: var(--font-body);
		font-size: 14px;
		font-weight: var(--fw-semibold);
		text-transform: none;
		letter-spacing: 0;
		color: var(--fg-1);
	}
	.settings .field__input {
		min-height: 40px;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-md);
		padding: 8px 12px;
		font-size: 14.5px;
	}
	.settings .field__input:focus {
		border-color: var(--accent);
		box-shadow: var(--shadow-focus);
	}
	.settings :global(.btn) {
		min-height: 36px;
		border-radius: var(--radius-sm);
		font-weight: var(--fw-medium);
		text-transform: none;
		letter-spacing: 0;
	}
	.settings :global(.btn--ghost) {
		background: var(--bg-surface);
		border: 1px solid var(--border-default);
		color: var(--fg-1);
		text-decoration: none;
	}
	@media (hover: hover) {
		.settings :global(.btn--ghost:hover:not(:disabled)) {
			background: var(--bg-raised);
			border-color: var(--border-strong);
		}
	}
	/* Primary saves are cobalt. */
	.settings :global(.btn--primary) {
		background: var(--accent);
		border: 1px solid var(--accent);
		color: var(--fg-on-accent);
		font-weight: var(--fw-semibold);
	}
	@media (hover: hover) {
		.settings :global(.btn--primary:hover:not(:disabled)) {
			background: var(--accent-hover);
			border-color: var(--accent-hover);
		}
	}
	.settings :global(.btn--primary:active:not(:disabled)) {
		background: var(--accent-press);
		border-color: var(--accent-press);
	}

	/* ---- Fields: hover hint, no iOS zoom on phone ---- */
	.settings .field__label {
		transition: color var(--dur-fast) var(--ease-std);
	}
	@media (hover: hover) {
		.settings .field__input:hover:not(:focus) {
			border-color: var(--border-strong);
		}
	}

	/* ---- Buttons: press feedback + spinner while saving ---- */
	.settings :global(.btn) {
		-webkit-tap-highlight-color: transparent;
	}
	.settings :global(.btn:active:not(:disabled)) {
		transform: scale(0.98);
	}
	.settings__submit[aria-busy='true'] {
		opacity: 0.85;
		cursor: progress;
	}
	.settings__spinner {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		border: 2px solid color-mix(in srgb, var(--ink-0) 35%, transparent);
		border-top-color: var(--ink-0);
		animation: settings-spin 700ms linear infinite;
	}
	@keyframes settings-spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* ---- Save feedback: fades in under the button ---- */
	.settings__msg {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 12px;
		animation: nc-rise var(--dur-base) var(--ease-out) both;
	}
	.settings__msg.field__error {
		padding: 8px 12px;
		border: 1px solid color-mix(in srgb, var(--flag-500) 25%, transparent);
		border-radius: var(--radius-md);
		background: var(--flag-50);
		font-family: var(--font-body);
		font-size: 13.5px;
		text-transform: none;
		letter-spacing: 0;
		animation:
			nc-fade-in var(--dur-base) var(--ease-out) both,
			settings-nudge 360ms var(--ease-out) 60ms both;
	}
	@keyframes settings-nudge {
		0%,
		100% {
			transform: none;
		}
		25% {
			transform: translateX(-3px);
		}
		55% {
			transform: translateX(2px);
		}
	}
	.settings__ok {
		align-self: flex-start;
		width: fit-content;
		padding: 4px 10px;
		border-radius: var(--radius-pill);
		background: var(--signal-50);
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: var(--fw-medium);
		color: var(--signal-700);
		text-transform: none;
		letter-spacing: 0;
	}
	.settings__ok::before {
		content: '';
		flex-shrink: 0;
		width: 8px;
		height: 5px;
		margin-top: -3px;
		border-left: 2px solid currentColor;
		border-bottom: 2px solid currentColor;
		transform: rotate(-45deg);
		animation: nc-fade-in var(--dur-base) var(--ease-out) 60ms both;
	}

	/* ---- Wipe dialog: backdrop fades, panel pops ---- */
	.kbd-help {
		animation: nc-fade-in var(--dur-base) var(--ease-out) both;
	}
	.kbd-help__panel {
		border-radius: var(--radius-lg);
		animation: nc-pop var(--dur-base) var(--ease-emphasized) both;
	}

	@media (prefers-reduced-motion: reduce) {
		.settings__masthead,
		.settings__group,
		.settings__msg,
		.settings__msg.field__error,
		.settings__ok::before,
		.kbd-help,
		.kbd-help__panel {
			animation: none;
		}
	}

	@media (max-width: 760px) {
		.settings {
			padding-top: 12px;
			grid-template-columns: minmax(0, 1fr);
			gap: 12px;
		}
		.settings > .settings__group--half {
			grid-column: 1 / -1;
		}
		.settings__group {
			gap: 14px;
			padding: 16px;
		}

		.settings .field__input {
			font-size: 16px;
			min-height: 44px;
		}
		.settings :global(.btn) {
			min-height: 44px;
		}
		.settings__title {
			font-size: 22px;
		}
	}
	.newsroom-form,
	.password-form {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px 20px;
		max-width: none;
	}
	.password-form {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	.newsroom-form .field,
	.password-form .field {
		margin-bottom: 0;
	}
	.newsroom-form .field--wide,
	.settings__form-actions,
	.settings__form .settings__msg {
		grid-column: 1 / -1;
	}
	.newsroom-form .field__hint {
		margin: 0;
		font-size: 12.5px;
		color: var(--fg-3);
	}
	.newsroom-form__notes {
		min-height: 88px;
		resize: vertical;
	}
	.newsroom-form__domains {
		min-height: 88px;
		resize: vertical;
		font-family: var(--font-mono);
		font-size: 12.5px;
	}
	/* The danger card is the box; inside, copy on the left and the typed
	 * confirmation plus button on the right. */
	.settings__danger {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		grid-template-areas:
			'title field'
			'copy field'
			'msg msg';
		column-gap: 32px;
		align-items: start;
	}
	.settings__danger__title { grid-area: title; }
	.settings__danger__copy { grid-area: copy; }
	.settings__danger__field {
		grid-area: field;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: end;
		gap: 6px 8px;
		margin: 0;
	}
	.settings__danger__field .field__label { grid-column: 1 / -1; }
	.settings__danger .settings__msg { grid-area: msg; }
	.settings__danger__title {
		font-family: var(--font-body);
		font-size: 15px;
		font-weight: var(--fw-semibold);
		letter-spacing: 0;
		color: var(--flag-700);
		margin-bottom: 4px;
	}
	.settings__danger__copy {
		font-size: 13.5px;
		color: var(--fg-2);
		line-height: 1.5;
	}
	.settings__danger__field {
		margin-top: 14px;
	}
	.settings__danger .field__input {
		background: var(--bg-surface);
	}
	.settings__phrase {
		font-family: var(--font-mono);
		font-size: 12px;
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--bg-surface);
		border: 1px solid color-mix(in srgb, var(--flag-500) 22%, transparent);
		color: var(--flag-700);
	}
	.settings__confirm-copy {
		font-size: 14px;
		color: var(--fg-1);
		margin: 0 0 18px;
		line-height: 1.5;
	}
	.settings__confirm-actions {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
	}
	.settings__confirm-actions :global(.btn) {
		border-radius: var(--radius-sm);
	}
	:global(.btn--danger) {
		background: var(--flag-500);
		color: var(--ink-0);
		border: 1px solid var(--flag-500);
		border-radius: var(--radius-sm);
		font-weight: var(--fw-semibold);
	}
	:global(.btn--danger:hover:not(:disabled)) {
		background: var(--flag-700);
		border-color: var(--flag-700);
	}
	:global(.btn--danger:active:not(:disabled)) {
		transform: scale(0.98);
		filter: brightness(0.92);
	}
	:global(.btn--danger:disabled) {
		background: color-mix(in srgb, var(--flag-500) 40%, var(--bg-surface));
		border-color: transparent;
	}
	.modal-backdrop {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		background: transparent;
		border: 0;
		padding: 0;
		margin: 0;
		cursor: default;
	}
	.modal-backdrop:focus-visible {
		outline: none;
	}
	@media (max-width: 520px) {
		.settings__confirm-actions {
			flex-direction: column-reverse;
		}
		.settings__confirm-actions :global(.btn) {
			width: 100%;
		}
	}
	/* Phone: one column inside the cards too (kept last so it wins over the
	 * two-column grids above). */
	@media (max-width: 760px) {
		.newsroom-form,
		.password-form {
			grid-template-columns: minmax(0, 1fr);
		}
		.settings__danger {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: 'title' 'copy' 'field' 'msg';
			row-gap: 4px;
		}
		.settings__danger__field {
			grid-template-columns: minmax(0, 1fr);
			margin-top: 10px;
		}
	}
</style>
