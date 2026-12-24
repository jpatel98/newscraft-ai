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

	let { data } = $props();

	const recentThreads = $derived((data.conversations ?? []).slice(0, 3));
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
				<p>Draft a producer brief, intro, OC/VO, or interview questions. Refine in the thread, then copy or export as Markdown.</p>
			</div>
		</section>
	</main>
{:else}
	<main class="chat-start" aria-labelledby="chat-start-title">
		<section class="chat-start__desk">
			<header class="chat-start__hero">
				<h1 id="chat-start-title">What are you working on?</h1>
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
						<span>{recentThreads.length} thread{recentThreads.length === 1 ? '' : 's'}</span>
					</div>
					<div class="chat-start__recent-list">
						{#each recentThreads as thread, i (thread.id)}
							<a href={`/c/${thread.id}`} style:--i={i}>
								<MessageSquare size="15" strokeWidth={1.7} aria-hidden="true" />
								<span>
									<strong>{thread.title}</strong>
									<small>{formatRelativeTime(thread.updatedAt)}</small>
								</span>
								<ArrowUpRight size="14" strokeWidth={1.7} aria-hidden="true" />
							</a>
						{/each}
					</div>
				</section>
			{/if}
		</section>
	</main>
{/if}

<style>
	.landing {
		min-height: 100dvh;
		color: var(--fg-1);
		background: var(--bg-canvas);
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
	}

	.landing__brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-weight: var(--fw-semibold);
	}

	.landing__brand img {
		width: 30px;
		height: 30px;
		border-radius: 7px;
	}

	.landing__nav-link {
		font-size: var(--fs-body-sm);
		color: var(--fg-2);
	}

	.landing__hero {
		width: min(1120px, calc(100% - 32px));
		min-height: min(700px, calc(100dvh - 76px));
		margin: 0 auto;
		display: grid;
		grid-template-columns: minmax(0, 0.95fr) minmax(320px, 1.05fr);
		gap: 48px;
		align-items: center;
	}

	.landing__copy {
		display: grid;
		gap: 18px;
	}

	.landing__eyebrow {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--accent-fg);
	}

	.landing h1 {
		margin: 0;
		max-width: 720px;
		font-family: var(--font-display);
		font-size: clamp(44px, 7vw, 76px);
		line-height: 0.98;
		letter-spacing: 0;
	}

	.landing__copy > p:not(.landing__eyebrow) {
		margin: 0;
		max-width: 620px;
		color: var(--fg-2);
		font-size: 18px;
		line-height: 1.55;
	}

	.landing__actions {
		display: flex;
		gap: 12px;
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
		border-radius: var(--radius-2);
		padding: 0 16px;
		font-weight: var(--fw-semibold);
	}

	.landing__primary {
		background: var(--fg-1);
		color: var(--bg-canvas);
	}

	.landing__secondary {
		border: 1px solid var(--border-soft);
		color: var(--fg-2);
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
		border-radius: var(--radius-3);
		background: var(--bg-surface);
		box-shadow: var(--shadow-2);
		padding: 16px;
		display: grid;
		gap: 14px;
	}

	.landing__panel-head {
		display: flex;
		gap: 6px;
	}

	.landing__panel-head span {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--border-default);
	}

	.landing__prompt,
	.landing__answer {
		border: 1px solid var(--border-soft);
		border-radius: var(--radius-2);
		background: var(--bg-raised);
		padding: 14px;
	}

	.landing__prompt {
		font-weight: var(--fw-semibold);
	}

	.landing__step {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--fg-2);
		font-size: var(--fs-body-sm);
	}

	.landing__step :global(svg) {
		color: var(--accent-fg);
	}

	.landing__answer p {
		margin: 8px 0 0;
		color: var(--fg-2);
		line-height: 1.5;
	}

	.landing__features {
		width: min(1120px, calc(100% - 32px));
		margin: -18px auto 0;
		padding-bottom: 36px;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 18px;
	}

	.landing__features > div {
		border-top: 1px solid var(--border-soft);
		padding-top: 18px;
		display: grid;
		gap: 8px;
	}

	.landing__features :global(svg) {
		color: var(--accent-fg);
	}

	.landing__features h2 {
		margin: 0;
		font-size: 15px;
	}

	.landing__features p {
		margin: 0;
		color: var(--fg-2);
		line-height: 1.5;
		font-size: var(--fs-body-sm);
	}

	.chat-start {
		width: 100%;
		min-height: 100dvh;
		display: grid;
		justify-items: center;
		padding: 78px clamp(24px, 5vw, 72px)
			calc(env(safe-area-inset-bottom, 0px) + 36px);
		background: var(--bg-page);
	}

	.chat-start__desk {
		width: min(840px, 100%);
		display: grid;
		gap: 18px;
		align-content: start;
		color: var(--fg-1);
	}

	.chat-start__hero {
		text-align: center;
	}

	.chat-start h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 32px;
		line-height: 1.12;
		letter-spacing: 0;
		font-weight: 650;
	}

	.chat-start__composer {
		width: 100%;
	}

	.chat-start__composer :global(.composer) {
		min-height: 58px;
		align-items: center;
		border-color: var(--border-strong);
		box-shadow: 0 10px 32px rgb(14 14 13 / 8%);
	}

	.chat-start__recent {
		min-width: 0;
	}

	.chat-start__section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 8px;
	}

	.chat-start__section-head h2 {
		margin: 0;
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0;
		color: var(--fg-3);
	}

	.chat-start__section-head span {
		font-family: var(--font-mono);
		font-size: 9.5px;
		color: var(--fg-3);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.chat-start__recent-list strong {
		font-size: 12.5px;
		line-height: 1.35;
		font-weight: 650;
		letter-spacing: 0;
		overflow-wrap: anywhere;
	}

	.chat-start__recent-list {
		display: grid;
	}

	.chat-start__recent-list a {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) 14px;
		align-items: start;
		gap: 8px;
		min-height: 54px;
		padding: 10px 2px;
		border-bottom: 1px solid var(--border-soft);
		color: var(--fg-2);
		text-decoration: none;
	}

	.chat-start__recent-list a > span {
		display: grid;
		gap: 3px;
		min-width: 0;
	}

	.chat-start__recent-list strong {
		display: -webkit-box;
		overflow: hidden;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		color: var(--fg-1);
	}

	.chat-start__recent-list small {
		font-family: var(--font-mono);
		font-size: 9.5px;
		color: var(--fg-3);
		letter-spacing: 0;
	}

	.chat-start__recent-list a > :global(svg:last-child) {
		color: var(--fg-4);
	}

	/* ---- Motion + interaction polish ----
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
		margin-inline: -8px;
		padding-inline: 10px;
		border-radius: var(--radius-1);
		-webkit-tap-highlight-color: transparent;
		transition:
			background-color var(--dur-fast) var(--ease-std),
			color var(--dur-fast) var(--ease-std),
			transform var(--dur-instant) var(--ease-out);
	}

	.chat-start__recent-list strong,
	.chat-start__recent-list a > :global(svg) {
		transition:
			color var(--dur-fast) var(--ease-std),
			transform var(--dur-base) var(--ease-out);
	}

	.chat-start__recent-list a:active {
		background: var(--bg-sunken);
		transform: scale(0.99);
	}

	.chat-start__recent-list a:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
		background: var(--bg-raised);
	}

	.chat-start__recent-list a:focus-visible strong,
	.chat-start__recent-list a:focus-visible > :global(svg:last-child) {
		color: var(--accent-fg);
	}

	@media (hover: hover) {
		.chat-start__recent-list a:hover {
			background: var(--bg-raised);
		}

		.chat-start__recent-list a:hover strong,
		.chat-start__recent-list a:hover > :global(svg:last-child) {
			color: var(--accent-fg);
		}

		.chat-start__recent-list a:hover > :global(svg:last-child) {
			transform: translate(2px, -2px);
		}

		.chat-start__recent-list a:hover > :global(svg:first-child) {
			color: var(--fg-1);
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
		transform: translateY(1px) scale(0.99);
	}

	.landing__primary:focus-visible,
	.landing__secondary:focus-visible,
	.landing__nav-link:focus-visible,
	.landing__brand:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
		border-radius: var(--radius-2);
	}

	@media (hover: hover) {
		.landing__primary:hover {
			background: color-mix(in srgb, var(--fg-1) 86%, var(--bg-page));
			box-shadow: var(--shadow-2);
		}

		.landing__primary:hover :global(svg) {
			transform: translateX(3px);
		}

		.landing__secondary:hover {
			border-color: var(--border-strong);
			color: var(--fg-1);
			background: var(--bg-raised);
		}

		.landing__nav-link:hover {
			color: var(--fg-1);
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

		.landing__hero {
			grid-template-columns: 1fr;
			gap: 28px;
			padding: 26px 0 0;
		}

		.landing h1 {
			font-size: 42px;
			line-height: 1.02;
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
			padding: calc(env(safe-area-inset-top, 0px) + 66px) 16px
				calc(env(safe-area-inset-bottom, 0px) + 24px);
			background: var(--bg-page);
		}

		.chat-start h1 {
			font-size: 26px;
			line-height: 1.12;
		}

		.chat-start__desk {
			gap: 14px;
		}

		.chat-start__composer {
			width: 100%;
		}

		.chat-start__composer :global(.composer) {
			min-height: 52px;
			box-shadow: 0 3px 12px rgb(14 14 13 / 5%);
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

		.chat-start__section-head {
			margin-bottom: 7px;
			padding-bottom: 6px;
		}

		.chat-start__recent-list a {
			min-height: 48px;
			padding-block: 8px;
			margin-inline: -6px;
			padding-inline: 6px;
		}

		.chat-start__recent-list a:nth-child(n + 3) {
			display: none;
		}

		.chat-start__recent .chat-start__section-head span {
			display: none;
		}

		.chat-start__recent-list strong {
			display: block;
			overflow: hidden;
			white-space: nowrap;
			text-overflow: ellipsis;
			font-size: 11.5px;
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
