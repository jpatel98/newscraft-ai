<script lang="ts">
	import '$lib/styles/auth.css';
	let { data, form } = $props<{
		data: Record<string, never>;
		form?: { error?: string; message?: string; name?: string; email?: string };
	}>();
	let nameInput: HTMLInputElement | undefined;
	$effect(() => {
		nameInput?.focus();
	});
	let submitting = $state(false);
</script>

<svelte:window onpageshow={() => (submitting = false)} />

<svelte:head>
	<title>Create account · NewsCraft</title>
</svelte:head>

<div class="page page--centered auth">
	<form method="post" class="card" autocomplete="on" onsubmit={() => (submitting = true)}>
		<div class="card__eyebrow">NewsCraft · Create account</div>
		<h1 class="card__title">Create your account.</h1>
		<p class="card__copy" id="signup-note">
			Find story options, develop reporting angles, and draft copy with sources to review.
		</p>

		<div class="field">
			<label class="field__label" for="name">Full name</label>
			<input
				id="name"
				class="field__input"
				type="text"
				name="name"
				autocomplete="name"
				maxlength={80}
				defaultValue={form?.name ?? ''}
				bind:this={nameInput}
				required
			/>
		</div>

		<div class="field">
			<label class="field__label" for="email">Email</label>
			<input
				id="email"
				class="field__input"
				type="email"
				name="email"
				autocomplete="email"
				defaultValue={form?.email ?? ''}
				required
			/>
		</div>

		<div class="field">
			<label class="field__label" for="pw">Password</label>
			<input
				id="pw"
				class="field__input"
				type="password"
				name="password"
				autocomplete="new-password"
				minlength={8}
				aria-describedby="signup-note"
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
			Create account
		</button>

		<a class="auth-link" href="/login">Already have an account? Sign in</a>

		{#if form?.error}
			<div class="field__error" role="alert" aria-live="assertive">{form.error}</div>
		{/if}
		{#if form?.message}<p role="status">{form.message}</p>{/if}
	</form>
</div>
