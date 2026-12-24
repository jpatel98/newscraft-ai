<script lang="ts">
	import '$lib/styles/auth.css';
	let { data, form } = $props<{
		data: { available: boolean };
		form?: { error?: string; email?: string; sent?: boolean };
	}>();
	let submitting = $state(false);
</script>

<svelte:window onpageshow={() => (submitting = false)} />

<svelte:head>
	<title>Reset password · NewsCraft</title>
</svelte:head>

<div class="page page--centered auth">
	<form method="post" class="card" autocomplete="on" onsubmit={() => (submitting = true)}>
		<div class="card__eyebrow">NewsCraft · Reset password</div>
		<h1 class="card__title">Reset your password.</h1>

		{#if form?.sent}
			<p class="card__copy" role="status">
				If there is an account for {form.email}, we have sent it a link to choose a new password. The
				link expires in 1 hour. Check your spam folder if it does not arrive.
			</p>
		{:else if !data.available}
			<p class="card__copy" role="status">
				Password reset by email is not set up yet. Contact the person who runs your NewsCraft.
			</p>
		{:else}
			<p class="card__copy">Enter the email you signed up with. We will send you a reset link.</p>
			<div class="field">
				<label class="field__label" for="email">Email</label>
				<input
					id="email"
					class="field__input"
					type="email"
					name="email"
					autocomplete="username"
					defaultValue={form?.email ?? ''}
					required
				/>
			</div>
			<button type="submit" class="btn btn--primary auth__submit" aria-busy={submitting}>
				{#if submitting}<span class="auth__spinner" aria-hidden="true"></span>{/if}
				Send reset link
			</button>
		{/if}

		<a class="auth-link" href="/login">Back to sign in</a>

		{#if form?.error}
			<div class="field__error" role="alert" aria-live="assertive">{form.error}</div>
		{/if}
	</form>
</div>
