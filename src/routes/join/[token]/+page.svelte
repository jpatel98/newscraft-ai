<script lang="ts">
	import '$lib/styles/auth.css';
	let { data, form } = $props<{
		data: {
			invite: { stationName: string; invitedBy: string; role: 'admin' | 'member'; status: 'valid' | 'expired' | 'used' | 'revoked' } | null;
			current: { name: string; isPersonal: boolean; memberCount: number } | null;
			limited: boolean;
		};
		form?: { error?: string };
	}>();
	let submitting = $state(false);
	const problem = $derived(
		data.limited
			? 'Too many tries. Wait a few minutes, then open the link again.'
			: !data.invite
				? 'This invite link is not valid. Check you copied all of it, or ask for a new one.'
				: data.invite.status === 'expired'
					? 'This invite link has expired. Ask for a new one.'
					: data.invite.status === 'used'
						? 'This invite link has already been used. Ask for a new one.'
						: data.invite.status === 'revoked'
							? 'This invite link was cancelled. Ask for a new one.'
							: ''
	);
</script>

<svelte:window onpageshow={() => (submitting = false)} />

<svelte:head>
	<title>Join a station · NewsCraft</title>
</svelte:head>

<div class="page page--centered auth">
	<form method="post" class="card" onsubmit={() => (submitting = true)}>
		<div class="card__eyebrow">NewsCraft · Station invite</div>
		{#if problem}
			<h1 class="card__title">Can't use this link.</h1>
			<p class="card__copy" role="alert">{problem}</p>
			<a class="auth-link" href="/">Go to your chats</a>
		{:else if data.invite}
			<h1 class="card__title">Join {data.invite.stationName}?</h1>
			<p class="card__copy">
				{data.invite.invitedBy || 'Someone'} invited you as {data.invite.role === 'admin' ? 'an admin' : 'a member'}.
				You'll share the station's newsroom profile and see who else is in it.
				Your chats, Story ledgers, transcripts and folders stay private to you.
			</p>
			{#if data.current && !data.current.isPersonal}
				<p class="card__copy">You're in {data.current.name} now. Leave it in Settings before joining another station.</p>
			{/if}
			<button type="submit" class="btn btn--primary auth__submit" aria-busy={submitting}>
				{#if submitting}<span class="auth__spinner" aria-hidden="true"></span>{/if}
				Join {data.invite.stationName}
			</button>
			<a class="auth-link" href="/">Not now</a>
		{/if}
		{#if form?.error}
			<div class="field__error" role="alert" aria-live="assertive">{form.error}</div>
		{/if}
	</form>
</div>
