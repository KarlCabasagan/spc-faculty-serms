<script lang="ts">
	import { AlertCircle, Clock, MapPin, Search, X } from '@lucide/svelte';
	import { GRADE_PERIODS, sanitizeGradeInput, validateGradeValue } from '#lib/grades';
	import type { AssignedClass, GradePeriodKey, RosterStudent } from '#lib/types';

	let {
		activeClass,
		baselineStudents,
		draftStudents,
		searchQuery,
		loadingRoster = false,
		onSearchChange,
		onCellChange,
		onRevertCell
	}: {
		activeClass: AssignedClass;
		baselineStudents: RosterStudent[];
		draftStudents: RosterStudent[];
		searchQuery: string;
		loadingRoster?: boolean;
		onSearchChange: (value: string) => void;
		onCellChange: (studentId: string, period: GradePeriodKey, value: string) => void;
		onRevertCell: (studentId: string, period: GradePeriodKey) => void;
	} = $props();

	let tableEl = $state<HTMLTableElement | null>(null);

	const baselineById = $derived(new Map(baselineStudents.map((s) => [s.id, s])));

	const filteredStudents = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return draftStudents;
		return draftStudents.filter(
			(s) =>
				s.name.toLowerCase().includes(q) ||
				s.id.toLowerCase().includes(q) ||
				s.program.toLowerCase().includes(q) ||
				s.year.toLowerCase().includes(q)
		);
	});

	const invalidEntriesCount = $derived.by(() => {
		let count = 0;
		for (const student of draftStudents) {
			for (const period of GRADE_PERIODS) {
				const raw = student[period.key];
				if (raw !== undefined && raw.trim() !== '' && !validateGradeValue(raw).ok) {
					count += 1;
				}
			}
		}
		return count;
	});

	function normalized(val: string | undefined): string {
		return (val ?? '').trim();
	}

	function isCellInvalid(student: RosterStudent, period: GradePeriodKey): boolean {
		const raw = student[period];
		if (!raw || raw.trim() === '') return false;
		return !validateGradeValue(raw).ok;
	}

	function isCellDirty(student: RosterStudent, period: GradePeriodKey): boolean {
		const orig = baselineById.get(student.id);
		if (!orig) return false;
		return normalized(orig[period]) !== normalized(student[period]);
	}

	function focusCell(rowIdx: number, colIdx: number) {
		if (!tableEl) return;
		const nextInput = tableEl.querySelector<HTMLInputElement>(
			`input[data-row-idx="${rowIdx}"][data-col-idx="${colIdx}"]`
		);
		if (nextInput) {
			nextInput.focus();
			nextInput.select();
		}
	}

	function handleInput(
		event: Event & { currentTarget: HTMLInputElement },
		studentId: string,
		period: GradePeriodKey
	) {
		const input = event.currentTarget;
		const sanitized = sanitizeGradeInput(input.value);
		if (input.value !== sanitized) {
			input.value = sanitized;
		}
		onCellChange(studentId, period, sanitized);
	}

	function handleKeydown(
		event: KeyboardEvent & { currentTarget: HTMLInputElement },
		rowIdx: number,
		colIdx: number,
		studentId: string,
		period: GradePeriodKey
	) {
		if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const delta = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1;
			const targetRow = rowIdx + delta;
			if (targetRow >= 0 && targetRow < filteredStudents.length) {
				focusCell(targetRow, colIdx);
			}
			return;
		}

		if (event.key === 'Escape') {
			event.preventDefault();
			const input = event.currentTarget;
			onRevertCell(studentId, period);
			queueMicrotask(() => {
				input.select();
			});
		}
	}
</script>

<section
	aria-label="Class grade ledger"
	class="overflow-hidden rounded-xl border border-hairline bg-surface"
>
	<div
		class="flex flex-col gap-3 border-b border-hairline px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
	>
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-2">
				<span
					class="rounded-md border border-crimson-border bg-crimson-tint px-2 py-0.5 font-mono text-xs font-semibold text-crimson tabular-nums"
				>
					{activeClass.code} · {activeClass.section}
				</span>
				<h2 class="truncate text-base font-bold tracking-[-0.01em] text-ink sm:text-lg">
					{activeClass.title}
				</h2>
			</div>

			<div class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-secondary">
				<span class="font-mono tabular-nums">{activeClass.units} units</span>
				{#if activeClass.schedule}
					<span class="inline-flex items-center gap-1">
						<Clock class="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.85} />
						<span>{activeClass.schedule}</span>
					</span>
				{/if}
				{#if activeClass.room}
					<span class="inline-flex items-center gap-1 font-mono tabular-nums">
						<MapPin class="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.85} />
						<span>{activeClass.room}</span>
					</span>
				{/if}
				<span class="font-mono text-ink-muted tabular-nums">
					{activeClass.gradedComplete}/{activeClass.enrolled} graded
				</span>
			</div>
		</div>

		<div class="relative w-full sm:w-72">
			<Search
				class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
				strokeWidth={1.85}
			/>
			<input
				type="search"
				value={searchQuery}
				oninput={(e) => onSearchChange(e.currentTarget.value)}
				placeholder="Search students in this section..."
				aria-label="Search students in this section"
				class="w-full rounded-lg border border-border-strong bg-surface py-2 pr-8 pl-9 text-sm text-ink placeholder:text-ink-muted focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20"
			/>
			{#if searchQuery}
				<button
					type="button"
					onclick={() => onSearchChange('')}
					aria-label="Clear student filter"
					class="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-ink-muted hover:bg-subtle hover:text-ink"
				>
					<X class="h-3.5 w-3.5" strokeWidth={2} />
				</button>
			{/if}
		</div>
	</div>

	{#if invalidEntriesCount > 0}
		<div
			role="alert"
			class="flex items-center gap-2 border-b border-error-border bg-error-bg px-4 py-2.5 text-xs font-medium text-error-fg sm:px-5"
		>
			<AlertCircle class="h-4 w-4 shrink-0" strokeWidth={2} />
			<span>
				{invalidEntriesCount} incomplete or invalid grade {invalidEntriesCount === 1 ? 'cell' : 'cells'}
				(e.g. trailing dot). Complete the number or press <kbd class="rounded border border-error-border bg-surface px-1 font-mono">Esc</kbd> to revert before saving.
			</span>
		</div>
	{/if}

	<div class="ledger-scroll relative max-h-[calc(100dvh-18rem)] min-h-[260px] overflow-auto">
		{#if loadingRoster}
			<div class="flex items-center justify-center py-16 text-sm text-ink-secondary">
				Loading section roster...
			</div>
		{:else if draftStudents.length === 0}
			<div class="flex flex-col items-center justify-center px-4 py-14 text-center">
				<p class="text-sm font-medium text-ink">No enrolled students found in this section.</p>
				<p class="mt-1 text-xs text-ink-muted">
					Select another assigned section above to record grades.
				</p>
			</div>
		{:else if filteredStudents.length === 0}
			<div class="flex flex-col items-center justify-center px-4 py-14 text-center">
				<p class="text-sm font-medium text-ink">No students match "{searchQuery}".</p>
				<button
					type="button"
					onclick={() => onSearchChange('')}
					class="btn-press mt-2.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-subtle"
				>
					Clear filter
				</button>
			</div>
		{:else}
			<table bind:this={tableEl} class="w-full min-w-[780px] border-collapse text-left">
				<thead class="sticky top-0 z-10 border-b border-border-strong bg-subtle">
					<tr class="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
						<th scope="col" class="w-12 px-4 py-2.5 text-center">#</th>
						<th scope="col" class="min-w-[220px] px-4 py-2.5">Student</th>
						<th scope="col" class="min-w-[140px] px-4 py-2.5">Program / Year</th>
						{#each GRADE_PERIODS as period (period.key)}
							<th scope="col" class="w-28 px-2.5 py-2.5 text-center">{period.label}</th>
						{/each}
						<th scope="col" class="w-28 px-4 py-2.5 text-center">Grade</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-hairline bg-surface">
					{#each filteredStudents as student, rowIdx (student.id)}
						{@const rowHasDirty = GRADE_PERIODS.some((p) => isCellDirty(student, p.key))}
						<tr class={rowHasDirty ? 'bg-dirty-bg/20' : 'hover:bg-subtle/40'}>
							<td class="px-4 py-2.5 text-center font-mono text-xs text-ink-muted tabular-nums">
								{rowIdx + 1}
							</td>
							<td class="px-4 py-2.5">
								<p class="text-sm font-medium text-ink">{student.name}</p>
								<p class="font-mono text-xs text-ink-muted tabular-nums">{student.id}</p>
							</td>
							<td class="px-4 py-2.5 text-xs text-ink-secondary">
								<span class="font-medium text-ink">{student.program || '—'}</span>
								{#if student.year && student.year !== '—'}
									<span class="mx-1 text-ink-muted">·</span>
									<span>{student.year}</span>
								{/if}
							</td>
							{#each GRADE_PERIODS as period, colIdx (period.key)}
								{@const invalid = isCellInvalid(student, period.key)}
								{@const dirty = !invalid && isCellDirty(student, period.key)}
								<td class="px-2 py-2 text-center">
									<input
										type="text"
										inputmode="decimal"
										maxlength={5}
										value={student[period.key] ?? ''}
										data-row-idx={rowIdx}
										data-col-idx={colIdx}
										aria-label={`${student.name} ${period.label} grade`}
										aria-invalid={invalid ? 'true' : undefined}
										placeholder="—"
										oninput={(e) => handleInput(e, student.id, period.key)}
										onkeydown={(e) =>
											handleKeydown(e, rowIdx, colIdx, student.id, period.key)
										}
										class="h-9 w-22 rounded-md border px-2 text-center font-mono text-sm tabular-nums placeholder:text-border-strong focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {invalid
											? 'border-error-fg bg-error-bg font-semibold text-error-fg'
											: dirty
												? 'border-dirty-fg bg-dirty-bg font-semibold text-dirty-fg'
												: 'border-border-strong bg-surface text-ink hover:border-ink-muted'}"
									/>
								</td>
							{/each}
							<td class="px-4 py-2.5 text-center">
								{#if student.grade}
									<span
										class="inline-flex min-w-[3.5rem] items-center justify-center rounded-md border px-2 py-1 font-mono text-xs font-semibold tabular-nums {rowHasDirty
											? 'border-hairline bg-subtle text-ink-muted'
											: 'border-hairline bg-subtle text-ink'}"
										title={rowHasDirty
											? 'Current saved grade (recalculates on save)'
											: 'Computed course grade'}
									>
										{student.grade}
									</span>
								{:else}
									<span class="font-mono text-xs text-ink-muted">—</span>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</div>

	<div
		class="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-subtle/40 px-4 py-2 text-[11px] text-ink-muted sm:px-5"
	>
		<span>
			Keyboard: <kbd class="rounded border border-hairline bg-surface px-1 font-mono">Enter</kbd> /
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">↑↓</kbd> move rows ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Tab</kbd> next period ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Esc</kbd> revert cell
		</span>
		<span class="font-mono tabular-nums">
			Showing {filteredStudents.length} of {draftStudents.length} students
		</span>
	</div>
</section>
