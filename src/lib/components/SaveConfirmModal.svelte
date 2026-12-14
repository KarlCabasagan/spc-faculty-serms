<script lang="ts">
	import {
		AlertCircle,
		ArrowRight,
		Check,
		Database,
		FlaskConical,
		LoaderCircle,
		X
	} from '@lucide/svelte';
	import type { AssignedClass, DirtyStudentRow, TermInfo } from '#lib/types';

	let {
		open,
		activeClass,
		term,
		mode,
		dirtyRows,
		saving = false,
		errorMessage = null,
		onCancel,
		onConfirm
	}: {
		open: boolean;
		activeClass: AssignedClass;
		term: TermInfo;
		mode: 'live' | 'demo';
		dirtyRows: DirtyStudentRow[];
		saving?: boolean;
		errorMessage?: string | null;
		onCancel: () => void;
		onConfirm: () => void;
	} = $props();

	const totalCellChanges = $derived(
		dirtyRows.reduce((sum, row) => sum + row.changes.length, 0)
	);

	function handleKeydown(event: KeyboardEvent) {
		if (!open || saving) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onCancel();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget && !saving) onCancel();
		}}
	>
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="save-modal-title"
			class="modal-panel-enter flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-hairline bg-surface shadow-xl"
		>
			<div class="flex items-start justify-between gap-4 border-b border-hairline px-5 py-4">
				<div class="min-w-0">
					<h2 id="save-modal-title" class="text-base font-bold tracking-[-0.01em] text-ink">
						Review Changes Before Saving
					</h2>
					<p class="mt-0.5 text-xs text-ink-secondary">
						<span class="font-mono font-semibold text-crimson">
							{activeClass.code} · {activeClass.section}
						</span>
						<span class="mx-1.5 text-ink-muted">—</span>
						<span>{term.label}</span>
					</p>
				</div>
				<button
					type="button"
					onclick={onCancel}
					disabled={saving}
					aria-label="Close modal"
					class="btn-press rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink disabled:opacity-50"
				>
					<X class="h-4 w-4" strokeWidth={2} />
				</button>
			</div>

			<div class="space-y-4 overflow-y-auto px-5 py-4">
				{#if mode === 'live'}
					<div
						class="flex items-start gap-2.5 rounded-lg border border-crimson-border bg-crimson-tint px-3.5 py-2.5 text-xs leading-relaxed text-crimson-hover"
					>
						<Database class="mt-0.5 h-4 w-4 shrink-0 text-crimson" strokeWidth={2} />
						<p>
							Commits <strong class="font-semibold tabular-nums">{totalCellChanges}</strong>
							{totalCellChanges === 1 ? 'change' : 'changes'} across
							<strong class="font-semibold tabular-nums">{dirtyRows.length}</strong>
							{dirtyRows.length === 1 ? 'student' : 'students'} directly to
							<code class="font-mono font-semibold">srgb.registration</code> in a single atomic transaction.
							Final course grades recalculate automatically.
						</p>
					</div>
				{:else}
					<div
						class="flex items-start gap-2.5 rounded-lg border border-hairline bg-subtle px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary"
					>
						<FlaskConical class="mt-0.5 h-4 w-4 shrink-0 text-crimson" strokeWidth={2} />
						<p>
							Demo workspace: saves
							<strong class="font-semibold text-ink tabular-nums">{totalCellChanges}</strong>
							{totalCellChanges === 1 ? 'change' : 'changes'} across
							<strong class="font-semibold text-ink tabular-nums">{dirtyRows.length}</strong>
							{dirtyRows.length === 1 ? 'student' : 'students'} in your isolated demo session only.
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

				<div class="ledger-scroll max-h-[42vh] overflow-auto rounded-lg border border-hairline">
					<table class="w-full border-collapse text-left text-sm">
						<thead class="sticky top-0 z-10 border-b border-border-strong bg-subtle text-xs font-semibold text-ink-secondary">
							<tr>
								<th scope="col" class="px-3.5 py-2.5">Student</th>
								<th scope="col" class="px-3.5 py-2.5">Field</th>
								<th scope="col" class="px-3.5 py-2.5 text-right">Before → After</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-hairline bg-surface">
							{#each dirtyRows as row (row.studid)}
								{#each row.changes as change, idx (`${row.studid}-${change.period}`)}
									{@const isRemark = change.period === 'remark'}
									<tr class="hover:bg-subtle/40">
										{#if idx === 0}
											<td
												rowspan={row.changes.length}
												class="px-3.5 py-2.5 align-top"
											>
												<p class="font-medium text-ink">{row.studentName}</p>
												<p class="font-mono text-xs text-ink-muted tabular-nums">
													{row.studid}
												</p>
											</td>
										{/if}
										<td class="whitespace-nowrap px-3.5 py-2.5 align-top text-xs font-medium text-ink-secondary">
											{change.label}
										</td>
										<td
											class="px-3.5 py-2.5 align-top text-right text-xs {isRemark
												? 'font-sans'
												: 'font-mono tabular-nums'}"
										>
											<span class="inline-flex flex-wrap items-center justify-end gap-1.5">
												<span
													class="max-w-[180px] break-words rounded bg-subtle px-1.5 py-0.5 text-left text-ink-secondary"
												>
													{change.before ?? '—'}
												</span>
												<ArrowRight class="h-3 w-3 shrink-0 text-ink-muted" strokeWidth={2} />
												<span
													class="max-w-[180px] break-words rounded border border-dirty-border/40 bg-dirty-bg px-1.5 py-0.5 text-left font-semibold text-dirty-fg"
												>
													{change.after ?? '—'}
												</span>
											</span>
										</td>
									</tr>
								{/each}
							{/each}
						</tbody>
					</table>
				</div>
			</div>

			<div
				class="flex flex-wrap items-center justify-end gap-2.5 border-t border-hairline bg-subtle/50 px-5 py-3.5"
			>
				<button
					type="button"
					onclick={onCancel}
					disabled={saving}
					class="btn-press rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={onConfirm}
					disabled={saving || dirtyRows.length === 0}
					class="btn-press inline-flex items-center gap-2 rounded-lg bg-crimson px-4 py-2 text-sm font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-65"
				>
					{#if saving}
						<LoaderCircle class="h-4 w-4 animate-spin" strokeWidth={2} />
						<span>Saving Changes...</span>
					{:else}
						<Check class="h-4 w-4" strokeWidth={2.2} />
						<span>Confirm &amp; Save Changes</span>
					{/if}
				</button>
			</div>
		</div>
	</div>
{/if}
