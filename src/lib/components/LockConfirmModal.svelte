<script lang="ts">
	import { AlertCircle, AlertTriangle, LoaderCircle, Lock, Save, X } from '@lucide/svelte';
	import type { AssignedClass, LockScope, TermInfo } from '#lib/types';

	let {
		open,
		scope,
		activeClass,
		term,
		totalStudents,
		graduatingStudents,
		dirtyCount = 0,
		invalidCellCount = 0,
		locking = false,
		errorMessage = null,
		onCancel,
		onReviewSaveFirst,
		onConfirm
	}: {
		open: boolean;
		scope: LockScope | null;
		activeClass: AssignedClass;
		term: TermInfo;
		totalStudents: number;
		graduatingStudents: number;
		dirtyCount?: number;
		invalidCellCount?: number;
		locking?: boolean;
		errorMessage?: string | null;
		onCancel: () => void;
		onReviewSaveFirst: () => void;
		onConfirm: () => void;
	} = $props();

	const isGraduatingScope = $derived(scope === 'graduating');
	const title = $derived(isGraduatingScope ? 'Lock Graduating Grades' : 'Lock All Grades');

	function handleKeydown(event: KeyboardEvent) {
		if (!open || locking) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onCancel();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && scope}
	<div
		class="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget && !locking) onCancel();
		}}
	>
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="lock-modal-title"
			class="modal-panel-enter w-full max-w-lg overflow-hidden rounded-xl border border-hairline bg-surface shadow-xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
				<div class="flex items-start gap-3">
					<div
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-crimson-border bg-crimson-tint text-crimson"
						aria-hidden="true"
					>
						<Lock class="h-4.5 w-4.5" strokeWidth={2} />
					</div>
					<div class="min-w-0">
						<h2 id="lock-modal-title" class="text-base font-bold tracking-[-0.01em] text-ink">
							{title}
						</h2>
						<p class="mt-0.5 text-xs text-ink-secondary">
							<span class="font-mono font-semibold text-crimson">
								{activeClass.displayCode || activeClass.code} · {activeClass.section}
							</span>
							<span class="mx-1.5 text-ink-muted">—</span>
							<span>{activeClass.title}</span>
						</p>
						<p class="mt-0.5 text-[11px] text-ink-muted">{term.label}</p>
					</div>
				</div>
				<button
					type="button"
					onclick={onCancel}
					disabled={locking}
					aria-label="Close dialog"
					class="btn-press rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink disabled:opacity-50"
				>
					<X class="h-4 w-4" strokeWidth={2} />
				</button>
			</div>

			<div class="space-y-3.5 px-5 py-4">
				<div class="rounded-lg border border-hairline bg-subtle/60 px-3.5 py-2.5 text-xs text-ink-secondary">
					{#if isGraduatingScope}
						{#if graduatingStudents > 0}
							Affects
							<strong class="font-semibold text-ink tabular-nums">{graduatingStudents}</strong>
							graduating {graduatingStudents === 1 ? 'student' : 'students'} (out of
							<span class="font-mono tabular-nums">{totalStudents}</span> enrolled). Non-graduating
							rows will stay editable until you lock the entire section.
						{:else}
							No students are currently tagged as graduating in this section (out of
							<span class="font-mono tabular-nums">{totalStudents}</span> enrolled). Locking still
							marks the graduating report as finalized.
						{/if}
					{:else}
						Affects all
						<strong class="font-semibold text-ink tabular-nums">{totalStudents}</strong>
						enrolled {totalStudents === 1 ? 'student' : 'students'} in this section.
					{/if}
				</div>

				<div
					class="flex items-start gap-2.5 rounded-lg border border-crimson-border bg-crimson-tint px-3.5 py-3 text-xs leading-relaxed text-crimson-hover"
				>
					<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-crimson" strokeWidth={2} />
					<div class="space-y-1">
						<p>
							<strong class="font-semibold text-crimson">Faculty can lock grades only.</strong>
							Once locked, affected grades and remarks become read-only and can only be unlocked by
							the Office of the Registrar / Admin.
						</p>
						<p>
							Locking removes the <strong class="font-semibold">DRAFT COPY</strong> watermark from
							printed {isGraduatingScope ? 'graduating' : 'official'} grade sheets.
						</p>
					</div>
				</div>

				{#if invalidCellCount > 0}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-lg border border-error-border bg-error-bg px-3.5 py-3 text-xs leading-relaxed text-error-fg"
					>
						<AlertCircle class="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
						<p>
							You have
							<strong class="font-semibold tabular-nums">{invalidCellCount}</strong>
							invalid grade {invalidCellCount === 1 ? 'entry' : 'entries'}. Complete or revert
							invalid cells before saving or locking this section.
						</p>
					</div>
				{:else if dirtyCount > 0}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-lg border border-dirty-border/70 bg-dirty-bg px-3.5 py-3 text-xs leading-relaxed text-dirty-fg"
					>
						<AlertCircle class="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
						<p>
							You have
							<strong class="font-semibold tabular-nums">{dirtyCount}</strong>
							unsaved student {dirtyCount === 1 ? 'row' : 'rows'}. Save or discard your edits first
							so locked records match your latest grades.
						</p>
					</div>
				{/if}

				{#if errorMessage}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-lg border border-error-border bg-error-bg px-3.5 py-2.5 text-sm text-error-fg"
					>
						<AlertCircle class="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
						<p class="leading-snug">{errorMessage}</p>
					</div>
				{/if}
			</div>

			<div
				class="flex flex-wrap items-center justify-end gap-2.5 border-t border-hairline bg-subtle/50 px-5 py-3.5"
			>
				<button
					type="button"
					onclick={onCancel}
					disabled={locking}
					class="btn-press rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
				>
					Cancel
				</button>

				{#if invalidCellCount > 0}
					<button
						type="button"
						onclick={onCancel}
						class="btn-press inline-flex items-center gap-2 rounded-lg bg-crimson px-4 py-2 text-sm font-semibold text-white hover:bg-crimson-hover"
					>
						<span>Return to Fix Invalid Grades</span>
					</button>
				{:else if dirtyCount > 0}
					<button
						type="button"
						onclick={onReviewSaveFirst}
						class="btn-press inline-flex items-center gap-2 rounded-lg bg-crimson px-4 py-2 text-sm font-semibold text-white hover:bg-crimson-hover"
					>
						<Save class="h-4 w-4" strokeWidth={2} />
						<span>Review &amp; Save Changes First</span>
					</button>
				{:else}
					<button
						type="button"
						onclick={onConfirm}
						disabled={locking}
						class="btn-press inline-flex items-center gap-2 rounded-lg bg-crimson px-4 py-2 text-sm font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-65"
					>
						{#if locking}
							<LoaderCircle class="h-4 w-4 animate-spin" strokeWidth={2} />
							<span>Locking...</span>
						{:else}
							<Lock class="h-4 w-4" strokeWidth={2} />
							<span>{title}</span>
						{/if}
					</button>
				{/if}
			</div>
		</div>
	</div>
{/if}
