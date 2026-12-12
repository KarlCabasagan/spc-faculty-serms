<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import {
		AlertCircle,
		Eye,
		EyeOff,
		FlaskConical,
		GraduationCap,
		LoaderCircle,
		Lock,
		User
	} from '@lucide/svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let showPassword = $state(false);
	let submittingLive = $state(false);
	let submittingDemo = $state(false);

	let usernameValue = $state('');
	let syncedFormUsername = $state<string | undefined>(undefined);

	$effect(() => {
		if (form?.username !== undefined && form.username !== syncedFormUsername) {
			usernameValue = form.username;
			syncedFormUsername = form.username;
		}
	});

	const isSubmitting = $derived(submittingLive || submittingDemo);

	const handleLiveSubmit: SubmitFunction = () => {
		submittingLive = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				submittingLive = false;
			}
		};
	};

	const handleDemoSubmit: SubmitFunction = () => {
		submittingDemo = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				submittingDemo = false;
			}
		};
	};
</script>

<svelte:head>
	<title>Sign In · Faculty Grade Portal</title>
</svelte:head>

<div class="flex min-h-dvh flex-col justify-center bg-canvas px-4 py-10 sm:px-6">
	<main class="mx-auto w-full max-w-[440px]">
		<div class="overflow-hidden rounded-xl border border-hairline bg-surface">
			<div class="h-[3px] w-full bg-crimson" aria-hidden="true"></div>

			<div class="px-6 pt-7 pb-7 sm:px-8">
				<header class="border-b border-hairline pb-5">
					<div class="flex items-start gap-3.5">
						<div
							class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-crimson-border bg-crimson-tint text-crimson"
							aria-hidden="true"
						>
							<GraduationCap class="h-5 w-5" strokeWidth={1.9} />
						</div>
						<div class="min-w-0">
							<h1 class="text-xl font-bold tracking-[-0.02em] text-ink">Faculty Grade Portal</h1>
							<p class="mt-0.5 text-sm text-ink-secondary">
								St. Peter's College · Iligan City
							</p>
						</div>
					</div>

					<div class="mt-4 flex flex-wrap items-center gap-2">
						{#if data.serverOnline}
							<span
								role="status"
								class="inline-flex items-center gap-2 rounded-full border border-saved-border bg-saved-bg px-2.5 py-1 text-xs font-medium text-saved-fg"
							>
								<span class="h-2 w-2 shrink-0 rounded-full bg-saved-fg" aria-hidden="true"></span>
								<span>Campus Server Online</span>
							</span>
						{:else}
							<span
								role="status"
								class="inline-flex items-center gap-2 rounded-full border border-error-border bg-error-bg px-2.5 py-1 text-xs font-medium text-error-fg"
							>
								<span class="h-2 w-2 shrink-0 rounded-full bg-error-fg" aria-hidden="true"></span>
								<span>Campus Server Offline</span>
							</span>
						{/if}
					</div>

					{#if !data.serverOnline}
						<p class="mt-2 text-xs leading-relaxed text-ink-muted">
							Campus database is currently unreachable. Connect to campus Wi-Fi or use Demo Workspace below.
						</p>
					{/if}
				</header>

				{#if form?.error}
					<div
						role="alert"
						class="mt-5 flex items-start gap-2.5 rounded-lg border border-error-border bg-error-bg px-3.5 py-3 text-sm text-error-fg"
					>
						<AlertCircle class="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
						<p class="leading-snug">{form.error}</p>
					</div>
				{/if}

				<form
					method="POST"
					action="?/live"
					use:enhance={handleLiveSubmit}
					class="mt-5 space-y-4"
				>
					<div>
						<label for="username" class="block text-sm font-medium text-ink">
							SERMS Username
						</label>
						<div class="relative mt-1.5">
							<User
								class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
								strokeWidth={1.85}
							/>
							<input
								id="username"
								name="username"
								type="text"
								bind:value={usernameValue}
								autocomplete="username"
								autocapitalize="none"
								spellcheck="false"
								required
								disabled={isSubmitting}
								placeholder="e.g. jabellanosa"
								class="w-full rounded-lg border border-border-strong bg-surface py-2.5 pr-3.5 pl-9.5 text-sm text-ink placeholder:text-ink-muted focus:border-crimson focus:outline-none focus-visible:ring-2 focus-visible:ring-crimson/20 disabled:cursor-not-allowed disabled:bg-subtle"
							/>
						</div>
					</div>

					<div>
						<label for="password" class="block text-sm font-medium text-ink">
							Password
						</label>
						<div class="relative mt-1.5">
							<Lock
								class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
								strokeWidth={1.85}
							/>
							<input
								id="password"
								name="password"
								type={showPassword ? 'text' : 'password'}
								autocomplete="current-password"
								required
								disabled={isSubmitting}
								placeholder="Enter your password"
								class="w-full rounded-lg border border-border-strong bg-surface py-2.5 pr-11 pl-9.5 text-sm text-ink placeholder:text-ink-muted focus:border-crimson focus:outline-none focus-visible:ring-2 focus-visible:ring-crimson/20 disabled:cursor-not-allowed disabled:bg-subtle"
							/>
							<button
								type="button"
								onclick={() => (showPassword = !showPassword)}
								disabled={isSubmitting}
								aria-label={showPassword ? 'Hide password' : 'Show password'}
								aria-pressed={showPassword}
								class="btn-press absolute top-1/2 right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-secondary hover:bg-subtle hover:text-ink disabled:opacity-50"
							>
								{#if showPassword}
									<EyeOff class="h-4 w-4" strokeWidth={1.85} />
								{:else}
									<Eye class="h-4 w-4" strokeWidth={1.85} />
								{/if}
							</button>
						</div>
					</div>

					<button
						type="submit"
						disabled={isSubmitting}
						class="btn-press mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-crimson px-4 py-2.5 text-sm font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-70"
					>
						{#if submittingLive}
							<LoaderCircle class="h-4 w-4 animate-spin" strokeWidth={2} />
							<span>Signing In...</span>
						{:else}
							<span>Sign In</span>
						{/if}
					</button>
				</form>

				<div class="my-5 flex items-center gap-3" aria-hidden="true">
					<div class="h-px flex-1 bg-hairline"></div>
					<span class="text-xs font-medium text-ink-muted">Off-campus preview</span>
					<div class="h-px flex-1 bg-hairline"></div>
				</div>

				<form method="POST" action="?/demo" use:enhance={handleDemoSubmit}>
					<button
						type="submit"
						disabled={isSubmitting}
						class="btn-press flex w-full items-center justify-center gap-2 rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-70"
					>
						{#if submittingDemo}
							<LoaderCircle class="h-4 w-4 animate-spin text-crimson" strokeWidth={2} />
							<span>Opening Demo Workspace...</span>
						{:else}
							<FlaskConical class="h-4 w-4 text-crimson" strokeWidth={1.9} />
							<span>Open Demo Workspace</span>
						{/if}
					</button>
					<p class="mt-2.5 text-center text-xs leading-relaxed text-ink-muted">
						Demo mode loads isolated sample sections and never connects to live campus records.
					</p>
				</form>
			</div>
		</div>

		<p class="mt-4 text-center text-xs text-ink-muted">
			Authorized faculty accounts only · Scoped to assigned term sections
		</p>
	</main>
</div>
