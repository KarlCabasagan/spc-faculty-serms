<script lang="ts">
	import { AlertTriangle, X } from '@lucide/svelte';

	let {
		open,
		title,
		description,
		dirtyCount,
		confirmLabel = 'Discard & Continue',
		onStay,
		onDiscard
	}: {
		open: boolean;
		title: string;
		description: string;
		dirtyCount: number;
		confirmLabel?: string;
		onStay: () => void;
		onDiscard: () => void;
	} = $props();

	function handleKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onStay();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) onStay();
		}}
	>
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="unsaved-modal-title"
			class="modal-panel-enter w-full max-w-md overflow-hidden rounded-xl border border-hairline bg-surface shadow-xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
				<div class="flex items-start gap-3">
					<div
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-dirty-border/40 bg-dirty-bg text-dirty-fg"
						aria-hidden="true"
					>
						<AlertTriangle class="h-4.5 w-4.5" strokeWidth={2} />
					</div>
					<div>
						<h2 id="unsaved-modal-title" class="text-base font-bold text-ink">{title}</h2>
						<p class="mt-0.5 text-xs text-ink-secondary tabular-nums">
							{dirtyCount} unsaved {dirtyCount === 1 ? 'change' : 'changes'} pending
						</p>
					</div>
				</div>
				<button
					type="button"
					onclick={onStay}
					aria-label="Close dialog"
					class="btn-press rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
				>
					<X class="h-4 w-4" strokeWidth={2} />
				</button>
			</div>

			<div class="px-5 py-4">
				<p class="text-sm leading-relaxed text-ink-secondary">{description}</p>
			</div>

			<div class="flex flex-wrap items-center justify-end gap-2.5 border-t border-hairline bg-subtle/50 px-5 py-3.5">
				<button
					type="button"
					onclick={onStay}
					class="btn-press rounded-lg border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink hover:bg-subtle"
				>
					Stay &amp; Keep Editing
				</button>
				<button
					type="button"
					onclick={onDiscard}
					class="btn-press rounded-lg bg-crimson px-3.5 py-2 text-sm font-semibold text-white hover:bg-crimson-hover"
				>
					{confirmLabel}
				</button>
			</div>
		</div>
	</div>
{/if}
