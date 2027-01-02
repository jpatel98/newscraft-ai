<script lang="ts">
	import {
		ArrowRight,
		ArrowUpRight,
		BadgeCheck,
		GitCompareArrows,
		MessageSquare,
		Newspaper,
		Radio,
		ShieldCheck
	} from 'lucide-svelte';
	import Composer from '$lib/components/Composer.svelte';
	import { formatRelativeTime } from '$lib/utils/time';
	import { displayConversationTitle } from '$lib/utils/conversation-title-display';

	let { data } = $props();

	const recentThreads = $derived((data.conversations ?? []).slice(0, 3));

	// Date kicker is formatted on the client only so SSR and hydration never
	// disagree about the viewer's local day; a non-breaking space holds its line.
	let todayLabel = $state('\u00a0');
	let todayIso = $state<string | undefined>(undefined);
	$effect(() => {
		const now = new Date();
		todayLabel = now.toLocaleDateString(undefined, {
			weekday: 'long',
			month: 'long',
			day: 'numeric',
			year: 'numeric'
		});
		todayIso = [
			now.getFullYear(),
			String(now.getMonth() + 1).padStart(2, '0'),
			String(now.getDate()).padStart(2, '0')
		].join('-');
	});
</script>

<svelte:head>
	<title>{data.isMarketingHost ? 'NewsCraft AI' : 'New chat · NewsCraft'}</title>
	{#if data.isMarketingHost}
		<meta name="description" content="NewsCraft helps journalists find story options, develop reporting angles, and draft briefs, intros, and OC/VO copy with sources to review." />
	{/if}
</svelte:head>

{#if data.isMarketingHost}
	<main class="landing" aria-labelledby="landing-title">
		<nav class="landing__nav" aria-label="NewsCraft">
			<a class="landing__brand" href="/" aria-label="NewsCraft AI home">
				<img src="/brand/logo-mark.svg" alt="" />
				<span>NewsCraft AI</span>
			</a>
			<a class="landing__nav-link" href="https://agent.newscraftai.com/login">Sign in</a>
		</nav>

		<section class="landing__hero">
			<div class="landing__copy">
				<p class="landing__eyebrow">AI research and production assistant</p>
				<h1 id="landing-title">Find the story. Work the angle. Prepare the show.</h1>
				<p>
					NewsCraft helps journalists find relevant developments, weigh story options, and turn
					research into briefs, intros, and scripts. Explore the sources and refine the draft in
					one conversation. You make the editorial call.
				</p>
				<div class="landing__actions">
					<a class="landing__primary" href="https://agent.newscraftai.com/login">
						Open agent
						<ArrowRight size="17" strokeWidth={1.8} aria-hidden="true" />
					</a>
					<a class="landing__secondary" href="mailto:jigar@newscraftai.com">Contact</a>
				</div>
			</div>

			<div class="landing__visual" aria-label="Illustrative NewsCraft producer workflow">
				<div class="landing__panel">
					<div class="landing__panel-head">
						<span></span>
						<span></span>
						<span></span>
					</div>
					<div class="landing__prompt">What could we cover for the late show? We need fresh angles and people to interview.</div>
					<div class="landing__step">
						<Radio size="16" strokeWidth={1.8} />
						<span>Research developments and review sources</span>
					</div>
					<div class="landing__step">
						<GitCompareArrows size="16" strokeWidth={1.8} />
						<span>Weigh angles against what you have already covered</span>
					</div>
					<div class="landing__answer">
						<strong>From story option to first draft</strong>
						<p>Choose an angle, explore potential voices, then ask for an intro. Confirm sources and interview availability before committing.</p>
					</div>
				</div>
			</div>
		</section>

		<section class="landing__features" aria-label="NewsCraft capabilities">
			<div style:--i={0}>
				<BadgeCheck size="18" strokeWidth={1.8} />
				<h2>Find relevant developments</h2>
				<p>Ask for news across your market and beat, compare coverage, and inspect the sources behind research answers.</p>
			</div>
			<div style:--i={1}>
				<Newspaper size="18" strokeWidth={1.8} />
				<h2>Develop a reportable angle</h2>
				<p>Share your show, deadline, and existing coverage. Explore story options, possible voices, and follow-up questions.</p>
			</div>
			<div style:--i={2}>
				<ShieldCheck size="18" strokeWidth={1.8} />
				<h2>Prepare copy for review</h2>
				<p>Draft a producer brief, intro, OC/VO, or interview questions. Refine it in the chat, then copy or export as Markdown.</p>
			</div>
		</section>
	</main>
{:else}
	<main class="chat-start" aria-labelledby="chat-start-title">
		<section class="chat-start__desk">
			<header class="chat-start__hero">
				<h1 id="chat-start-title">What are you working on?</h1>
				<p class="chat-start__kicker">
					<time class="chat-start__kicker-date" datetime={todayIso}>{todayLabel}</time>
				</p>
			</header>

			<section class="chat-start__composer" aria-label="Start a new chat">
				<Composer
					placeholder="Ask about a story, source, or newsroom task..."
					draftKey="new"
				/>
			</section>

			{#if recentThreads.length > 0}
				<section class="chat-start__recent" aria-labelledby="recent-work-title">
					<div class="chat-start__section-head">
						<h2 id="recent-work-title">Recent work</h2>
						<span>{recentThreads.length} chat{recentThreads.length === 1 ? '' : 's'}</span>
					</div>
					<div class="chat-start__recent-list">
						{#each recentThreads as thread, i (thread.id)}
							<a href={`/c/${thread.id}`} style:--i={i}>
								<span class="chat-start__recent-icon" aria-hidden="true">
									<MessageSquare size="16" strokeWidth={1.8} />
								</span>
								<span class="chat-start__recent-body">
									<strong>{displayConversationTitle(thread.title)}</strong>
									<small>{formatRelativeTime(thread.updatedAt)}</small>
								</span>
								<ArrowUpRight size="16" strokeWidth={2} aria-hidden="true" />
							</a>
						{/each}
					</div>
				</section>
			{/if}
		</section>
	</main>
{/if}

<style>
	/* ================= Marketing landing ================= */
	.landing {
		min-height: 100dvh;
		color: var(--fg-1);
		background: var(--bg-surface);
	}

	.landing__nav {
		width: min(1120px, calc(100% - 32px));
		margin: 0 auto;
		padding: 18px 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.landing__brand,
	.landing__nav-link,
	.landing__primary,
	.landing__secondary {
		color: inherit;
		text-decoration: none;
		border-bottom: 0;
	}

	.landing__brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-weight: var(--fw-semibold);
		font-size: 15px;
	}

	.landing__brand img {
		width: 30px;
		height: 30px;
		border-radius: var(--radius-md);
	}

	.landing__nav-link {
		min-height: 36px;
		display: inline-flex;
		align-items: center;
		padding: 0 14px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-default);
		font-size: 14px;
		font-weight: var(--fw-medium);
		color: var(--fg-1);
	}

	.landing__hero {
		width: min(1120px, calc(100% - 32px));
		min-height: min(680px, calc(100dvh - 76px));
		margin: 0 auto;
		display: grid;
		grid-template-columns: minmax(0, 0.95fr) minmax(320px, 1.05fr);
		gap: 56px;
		align-items: center;
	}

	.landing__copy {
		display: grid;
		gap: 20px;
	}

	.landing__eyebrow {
		justify-self: start;
		margin: 0;
		padding: 4px 10px;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--accent-fg);
		font-size: 13px;
		font-weight: var(--fw-medium);
	}

	.landing h1 {
		margin: 0;
		max-width: 680px;
		font-family: var(--font-display);
		font-size: clamp(40px, 5.6vw, 60px);
		line-height: 1.05;
		letter-spacing: -0.025em;
		font-weight: var(--fw-bold);
		text-wrap: balance;
	}

	.landing__copy > p:not(.landing__eyebrow) {
		margin: 0;
		max-width: 600px;
		color: var(--fg-2);
		font-size: 18px;
		line-height: 1.6;
	}

	.landing__actions {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
		margin-top: 4px;
	}

	.landing__primary,
	.landing__secondary {
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		border-radius: var(--radius-md);
		padding: 0 18px;
		font-size: 15px;
		font-weight: var(--fw-semibold);
	}

	.landing__primary {
		background: var(--accent);
		color: var(--fg-on-accent);
		border: 1px solid var(--accent);
		box-shadow: var(--shadow-print-sm);
	}

	.landing__secondary {
		border: 1px solid var(--border-default);
		color: var(--fg-1);
		background: var(--bg-surface);
	}

	.landing__visual {
		min-height: 430px;
		display: grid;
		place-items: center;
	}

	.landing__panel {
		width: min(520px, 100%);
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-lg);
		background: var(--bg-surface);
		box-shadow: var(--shadow-3);
		padding: 18px;
		display: grid;
		gap: 14px;
	}

	.landing__panel-head {
		display: flex;
		gap: 6px;
	}

	.landing__panel-head span {
		width: 10px;
		height: 10px;
		border-radius: var(--radius-pill);
		background: var(--border-default);
	}

	.landing__prompt,
	.landing__answer {
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		padding: 14px 16px;
		font-size: 15px;
		line-height: 1.5;
	}

	.landing__prompt {
		font-weight: var(--fw-medium);
	}

	.landing__answer {
		background: var(--bg-surface);
	}

	.landing__step {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 4px;
		color: var(--fg-2);
		font-size: 14px;
	}

	.landing__step :global(svg) {
		color: var(--accent);
	}

	.landing__answer p {
		margin: 6px 0 0;
		color: var(--fg-2);
		line-height: 1.5;
		font-size: 14px;
	}

	.landing__features {
		width: min(1120px, calc(100% - 32px));
		margin: -12px auto 0;
		padding-bottom: 48px;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px;
	}

	.landing__features > div {
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-lg);
		background: var(--bg-surface);
		padding: 20px;
		display: grid;
		align-content: start;
		gap: 8px;
	}

	.landing__features :global(svg) {
		width: 34px;
		height: 34px;
		padding: 8px;
		border-radius: var(--radius-md);
		background: var(--accent-soft);
		color: var(--accent);
	}

	.landing__features h2 {
		margin: 4px 0 0;
		font-family: var(--font-display);
		font-weight: var(--fw-semibold);
		letter-spacing: -0.01em;
		font-size: 16px;
	}

	.landing__features p {
		margin: 0;
		color: var(--fg-2);
		line-height: 1.55;
		font-size: 14px;
	}

	/* ================= Signed-in start screen ================= */
	.chat-start {
		width: 100%;
		min-height: 100dvh;
		display: grid;
		justify-items: center;
		padding: 96px clamp(24px, 5vw, 72px)
			calc(env(safe-area-inset-bottom, 0px) + 40px);
		background: var(--bg-surface);
	}

	.chat-start__desk {
		width: min(760px, 100%);
		display: grid;
		gap: 24px;
		align-content: start;
		color: var(--fg-1);
	}

	.chat-start__hero {
		display: grid;
		gap: 6px;
		text-align: left;
	}

	.chat-start h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 30px;
		line-height: 1.2;
		letter-spacing: -0.02em;
		font-weight: var(--fw-semibold);
		color: var(--fg-1);
		text-wrap: balance;
	}

	.chat-start__kicker {
		margin: 0;
		font-size: 14px;
		line-height: 1.4;
		color: var(--fg-3);
	}

	.chat-start__kicker-date {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* ---- Composer: Slack-style rounded box ---- */
	.chat-start__composer {
		width: 100%;
	}

	.chat-start__composer :global(.composer) {
		min-height: 64px;
		align-items: center;
		border: 1px solid var(--border-default);
		border-radius: var(--radius-lg);
		background: var(--bg-surface);
		box-shadow: var(--shadow-print-sm);
		transition:
			box-shadow var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std);
	}

	@media (hover: hover) {
		.chat-start__composer :global(.composer:hover) {
			border-color: var(--border-strong);
		}
	}

	.chat-start__composer :global(.composer:focus-within) {
		border-color: var(--accent);
		box-shadow: var(--shadow-focus);
	}

	/* ---- Recent work: clean rounded rows ---- */
	.chat-start__recent {
		min-width: 0;
		margin-top: 12px;
	}

	.chat-start__section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding: 0 4px 8px;
	}

	.chat-start__section-head h2 {
		margin: 0;
		font-family: var(--font-body);
		font-size: 15px;
		line-height: 1.3;
		font-weight: var(--fw-semibold);
		color: var(--fg-1);
	}

	.chat-start__section-head span {
		font-size: 13px;
		color: var(--fg-3);
	}

	.chat-start__recent-list {
		display: grid;
		gap: 2px;
	}

	.chat-start__recent-list a {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr) 16px;
		align-items: center;
		gap: 12px;
		min-height: 52px;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius-md);
		color: var(--fg-2);
		text-decoration: none;
	}

	.chat-start__recent-icon {
		width: 32px;
		height: 32px;
		display: grid;
		place-items: center;
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--fg-3);
	}

	.chat-start__recent-body {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		min-width: 0;
	}

	.chat-start__recent-list strong {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		min-width: 0;
		font-family: var(--font-body);
		font-size: 15px;
		line-height: 1.4;
		font-weight: var(--fw-medium);
		color: var(--fg-1);
	}

	.chat-start__recent-list small {
		flex: none;
		font-size: 13px;
		color: var(--fg-3);
		white-space: nowrap;
	}

	.chat-start__recent-list a > :global(svg:last-child) {
		color: var(--fg-4);
		opacity: 0;
	}

	/* ---- Motion + interaction ----
	 * Entrance: hero, composer, then each recent thread rises in with a
	 * 40ms stagger. Everything ends at transform: none so nothing inside the
	 * composer gets a new containing block once the animation settles. */
	.chat-start__hero,
	.chat-start__composer,
	.chat-start__section-head,
	.chat-start__recent-list a {
		animation: nc-rise var(--dur-slow) var(--ease-emphasized) both;
	}

	.chat-start__composer {
		animation-delay: 40ms;
	}

	.chat-start__section-head {
		animation-delay: 100ms;
	}

	.chat-start__recent-list a {
		animation-delay: calc(140ms + var(--i, 0) * 40ms);
		position: relative;
		-webkit-tap-highlight-color: transparent;
		transition:
			background-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	.chat-start__recent-icon,
	.chat-start__recent-list a > :global(svg) {
		transition:
			color var(--dur-fast) var(--ease-std),
			background-color var(--dur-fast) var(--ease-std),
			opacity var(--dur-fast) var(--ease-std),
			transform var(--dur-base) var(--ease-out);
	}

	.chat-start__recent-list a:active {
		background: var(--bg-sunken);
		transform: scale(0.995);
	}

	.chat-start__recent-list a:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
		background: var(--bg-raised);
	}

	.chat-start__recent-list a:focus-visible > :global(svg:last-child) {
		opacity: 1;
	}

	@media (hover: hover) {
		.chat-start__recent-list a:hover {
			background: var(--bg-raised);
		}

		.chat-start__recent-list a:hover .chat-start__recent-icon {
			background: var(--accent-soft);
			color: var(--accent);
		}

		.chat-start__recent-list a:hover > :global(svg:last-child) {
			opacity: 1;
			color: var(--fg-3);
			transform: translate(1px, -1px);
		}
	}

	/* Marketing landing: copy, then panel, then the three features. */
	.landing__copy > *,
	.landing__panel,
	.landing__features > div {
		animation: nc-rise var(--dur-slow) var(--ease-emphasized) both;
	}

	.landing__copy > :nth-child(2) {
		animation-delay: 40ms;
	}

	.landing__copy > :nth-child(3) {
		animation-delay: 80ms;
	}

	.landing__copy > :nth-child(4) {
		animation-delay: 120ms;
	}

	.landing__panel {
		animation-name: nc-pop;
		animation-delay: 120ms;
	}

	.landing__features > div {
		animation-delay: calc(200ms + var(--i, 0) * 40ms);
	}

	.landing__primary,
	.landing__secondary,
	.landing__nav-link {
		-webkit-tap-highlight-color: transparent;
		transition:
			background-color var(--dur-fast) var(--ease-std),
			border-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			box-shadow var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	.landing__primary :global(svg) {
		transition: transform var(--dur-base) var(--ease-out);
	}

	.landing__primary:active,
	.landing__secondary:active {
		transform: scale(0.98);
	}

	.landing__primary:focus-visible,
	.landing__secondary:focus-visible,
	.landing__nav-link:focus-visible,
	.landing__brand:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
		border-radius: var(--radius-sm);
	}

	@media (hover: hover) {
		.landing__primary:hover {
			color: var(--fg-on-accent);
			background: var(--accent-hover);
			border-color: var(--accent-hover);
		}

		.landing__primary:hover :global(svg) {
			transform: translateX(3px);
		}

		.landing__secondary:hover,
		.landing__nav-link:hover {
			color: var(--fg-1);
			background: var(--bg-raised);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.chat-start__hero,
		.chat-start__composer,
		.chat-start__section-head,
		.chat-start__recent-list a,
		.landing__copy > *,
		.landing__panel,
		.landing__features > div {
			animation: none;
		}
	}

	@media (max-width: 760px) {
		.landing__nav,
		.landing__hero,
		.landing__features {
			width: min(100% - 28px, 1120px);
		}

		.landing__nav-link {
			min-height: 44px;
		}

		.landing__hero {
			grid-template-columns: 1fr;
			gap: 28px;
			padding: 26px 0 0;
		}

		.landing h1 {
			font-size: 36px;
			line-height: 1.1;
		}

		.landing__copy > p:not(.landing__eyebrow) {
			font-size: 16px;
		}

		.landing__visual {
			min-height: auto;
		}

		.landing__features {
			margin-top: 28px;
			grid-template-columns: 1fr;
		}

		.chat-start {
			padding: calc(env(safe-area-inset-top, 0px) + 64px) 16px
				calc(env(safe-area-inset-bottom, 0px) + 24px);
		}

		.chat-start h1 {
			font-size: 24px;
			line-height: 1.25;
		}

		.chat-start__kicker {
			font-size: 13px;
		}

		.chat-start__desk {
			gap: 18px;
		}

		.chat-start__composer :global(.composer) {
			min-height: 56px;
		}

		.chat-start__composer :global(.composer__icon-btn),
		.chat-start__composer :global(.composer__send) {
			width: 44px;
			height: 44px;
			min-width: 44px;
			min-height: 44px;
		}

		.chat-start__composer :global(.composer__textarea) {
			min-height: 36px;
			padding-block: 8px;
			font-size: 16px;
		}

		.chat-start__recent {
			margin-top: 4px;
		}

		.chat-start__recent-list a {
			grid-template-columns: 32px minmax(0, 1fr) 16px;
			gap: 10px;
			min-height: 56px;
			padding: 8px;
			margin-inline: -8px;
		}

		.chat-start__recent-list a:nth-child(n + 3) {
			display: none;
		}

		.chat-start__recent .chat-start__section-head span {
			display: none;
		}

		.chat-start__recent-body {
			display: grid;
			gap: 0;
		}

		.chat-start__recent-list strong {
			font-size: 15px;
		}

		.chat-start__recent-list small {
			font-size: 12px;
		}
	}

	@media (max-width: 520px) {
		.chat-start {
			padding-inline: 12px;
		}

		.chat-start__section-head span {
			display: none;
		}
	}
</style>
