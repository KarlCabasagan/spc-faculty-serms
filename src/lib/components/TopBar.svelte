<script lang="ts">
	import { Database, FlaskConical, GraduationCap, LogOut } from '@lucide/svelte';
	import type { FacultyUser, TermInfo } from '#lib/types';

	let {
		faculty,
		term,
		mode,
		signingOut = false,
		onSignOut
	}: {
		faculty: FacultyUser;
		term: TermInfo;
		mode: 'live' | 'demo';
		signingOut?: boolean;
		onSignOut: () => void;
	} = $props();
</script>

<header class="border-t-[3px] border-t-crimson border-b border-hairline bg-surface">
	<div
		class="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-6"
	>
		<div class="flex min-w-0 flex-wrap items-center gap-3">
			<div
				class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-crimson-border bg-crimson-tint text-crimson"
				aria-hidden="true"
			>
				<GraduationCap class="h-5 w-5" strokeWidth={1.9} />
			</div>
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2.5">
					<h1 class="text-base font-bold tracking-[-0.02em] text-ink sm:text-lg">
						Faculty Gradebook
					</h1>
					<span
						class="inline-flex items-center rounded-full border border-hairline bg-subtle px-2.5 py-0.5 text-xs font-medium text-ink-secondary tabular-nums"
					>
						{term.label}
					</span>
				</div>
				<p class="truncate text-xs text-ink-muted">St. Peter's College · Iligan City</p>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-3 sm:gap-4">
			{#if mode === 'live'}
				<span
					class="inline-flex items-center gap-1.5 rounded-full border border-saved-border bg-saved-bg px-2.5 py-1 text-xs font-medium text-saved-fg"
				>
					<Database class="h-3.5 w-3.5" strokeWidth={2} />
					<span>Live SERMS</span>
				</span>
			{:else}
				<span
					class="inline-flex items-center gap-1.5 rounded-full border border-crimson-border bg-crimson-tint px-2.5 py-1 text-xs font-medium text-crimson"
				>
					<FlaskConical class="h-3.5 w-3.5" strokeWidth={2} />
					<span>Demo Mode</span>
				</span>
			{/if}

			<div class="min-w-0 text-left sm:text-right">
				<p class="truncate text-sm font-semibold text-ink">{faculty.name}</p>
				<p class="truncate text-xs text-ink-secondary">{faculty.department}</p>
			</div>

			<button
				type="button"
				onclick={onSignOut}
				disabled={signingOut}
				class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
			>
				<LogOut class="h-3.5 w-3.5 text-ink-secondary" strokeWidth={2} />
				<span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
			</button>
		</div>
	</div>
</header>
