<script lang="ts">
	import '$lib/styles/auth.css';
	let { form } = $props<{
		form?: { error?: string; expired?: boolean };
	}>();
	let pwInput: HTMLInputElement | undefined;
	$effect(() => {
		pwInput?.focus();
	});
	let submitting = $state(false);
</script>

<svelte:window onpageshow={() => (submitting = false)} />

<svelte:head>
	<title>Set password · NewsCraft</title>
</svelte:head>

<div class="page page--centered auth">
	<form method="post" class="card" autocomplete="off" onsubmit={() => (submitting = true)}>
		<div class="card__eyebrow">NewsCraft · New password</div>
		<h1 class="card__title">Set your password.</h1>

		<div class="field">
			<label class="field__label" for="pw">Password</label>
			<input
				id="pw"
				class="field__input"
				type="password"
				name="password"
				autocomplete="new-password"
				minlength={8}
				bind:this={pwInput}
				required
			/>
		</div>

		<div class="field">
			<label class="field__label" for="confirm">Confirm password</label>
			<input
				id="confirm"
				class="field__input"
				type="password"
				name="confirm"
				autocomplete="new-password"
				minlength={8}
				required
			/>
		</div>

		<button type="submit" class="btn btn--primary auth__submit" aria-busy={submitting}>
			{#if submitting}<span class="auth__spinner" aria-hidden="true"></span>{/if}
			Save password
		</button>

		{#if form?.error}
			<div class="field__error" role="alert">{form.error}</div>
			{#if form.expired}<a class="auth-link" href="/forgot">Get a new link</a>{/if}
		{/if}
	</form>
</div>
