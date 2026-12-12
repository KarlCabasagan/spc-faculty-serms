<script lang="ts">
	import {
		AlertCircle,
		AlertTriangle,
		ClipboardCheck,
		Clock,
		MapPin,
		RotateCcw,
		Search,
		X
	} from '@lucide/svelte';
	import { GRADE_PERIODS, sanitizeGradeInput, validateGradeValue } from '#lib/grades';
	import {
		parseClipboardMatrix,
		planGradePaste,
		shouldInterceptCellPaste,
		type GradeCellPatch,
		type PasteSelectionTarget
	} from '#lib/grade-paste';
	import type { AssignedClass, GradePeriodKey, RosterStudent } from '#lib/types';

	interface PasteFeedback {
		tone: 'saved' | 'dirty' | 'error';
		message: string;
	}

	let {
		activeClass,
		baselineStudents,
		draftStudents,
		searchQuery,
		loadingRoster = false,
		canUndoPaste = false,
		canShortcutUndo = false,
		resetToken = 0,
		onSearchChange,
		onCellChange,
		onBatchCellChange,
		onUndoPaste,
		onRevertCell
	}: {
		activeClass: AssignedClass;
		baselineStudents: RosterStudent[];
		draftStudents: RosterStudent[];
		searchQuery: string;
		loadingRoster?: boolean;
		canUndoPaste?: boolean;
		canShortcutUndo?: boolean;
		resetToken?: number;
		onSearchChange: (value: string) => void;
		onCellChange: (studentId: string, period: GradePeriodKey, value: string) => void;
		onBatchCellChange: (
			patches: GradeCellPatch[],
			undoEntry?: {
				previousValues: GradeCellPatch[];
				appliedCount: number;
				pastedCellKeys: string[];
			}
		) => void;
		onUndoPaste: () => { restoredCount: number; restoredKeys: string[] } | null;
		onRevertCell: (studentId: string, period: GradePeriodKey) => void;
	} = $props();

	let tableEl = $state<HTMLTableElement | null>(null);
	let selectionTarget = $state<PasteSelectionTarget>(null);
	let pasteFeedback = $state<PasteFeedback | null>(null);
	let recentlyPastedKeys = $state<Set<string>>(new Set());
	let suppressNextFocusClear = false;
	let flashTimer: ReturnType<typeof setTimeout> | null = null;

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

	$effect(() => {
		const _resetKey = `${activeClass.code}::${activeClass.section}::${resetToken}`;
		void _resetKey;
		selectionTarget = null;
		pasteFeedback = null;
		recentlyPastedKeys = new Set();
	});

	$effect(() => {
		const _query = searchQuery;
		void _query;
		selectionTarget = null;
	});

	$effect(() => {
		return () => {
			if (flashTimer) {
				clearTimeout(flashTimer);
				flashTimer = null;
			}
		};
	});

	const activeTargetHint = $derived.by(() => {
		const target = selectionTarget;
		if (!target) return null;
		if (target.type === 'grid') {
			return `Target: Full grade grid (${filteredStudents.length} × ${GRADE_PERIODS.length}) — press Ctrl+V to paste`;
		}
		if (target.type === 'column') {
			const label = GRADE_PERIODS[target.colIdx]?.label ?? 'Column';
			return `Target: ${label} column (all ${filteredStudents.length} ${filteredStudents.length === 1 ? 'row' : 'rows'}) — press Ctrl+V to paste`;
		}
		const rowIdx = filteredStudents.findIndex((s) => s.id === target.studentId);
		const student = rowIdx >= 0 ? filteredStudents[rowIdx] : null;
		const displayRow = rowIdx >= 0 ? rowIdx + 1 : target.rowIdx + 1;
		return `Target: Row ${displayRow}${student ? ` (${student.name})` : ''} — press Ctrl+V to paste`;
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

	function triggerPasteFlash(keys: string[]) {
		if (flashTimer) {
			clearTimeout(flashTimer);
		}
		recentlyPastedKeys = new Set(keys);
		flashTimer = setTimeout(() => {
			recentlyPastedKeys = new Set();
			flashTimer = null;
		}, 1100);
	}

	function getTargetAnchor(target: PasteSelectionTarget): { rowIdx: number; colIdx: number } | null {
		if (!target || filteredStudents.length === 0) return null;
		if (target.type === 'grid') return { rowIdx: 0, colIdx: 0 };
		if (target.type === 'column') return { rowIdx: 0, colIdx: target.colIdx };
		const foundIdx = filteredStudents.findIndex((s) => s.id === target.studentId);
		if (foundIdx === -1) return null;
		return { rowIdx: foundIdx, colIdx: 0 };
	}

	function isCellTargeted(studentId: string, colIdx: number): boolean {
		if (!selectionTarget) return false;
		if (selectionTarget.type === 'grid') return true;
		if (selectionTarget.type === 'column') return selectionTarget.colIdx === colIdx;
		return selectionTarget.studentId === studentId;
	}

	function selectTarget(nextTarget: PasteSelectionTarget) {
		if (filteredStudents.length === 0 || !nextTarget) return;

		const isSame =
			(nextTarget.type === 'grid' && selectionTarget?.type === 'grid') ||
			(nextTarget.type === 'column' &&
				selectionTarget?.type === 'column' &&
				nextTarget.colIdx === selectionTarget.colIdx) ||
			(nextTarget.type === 'row' &&
				selectionTarget?.type === 'row' &&
				nextTarget.studentId === selectionTarget.studentId);

		if (isSame) {
			selectionTarget = null;
			return;
		}

		selectionTarget = nextTarget;
		const anchor = getTargetAnchor(nextTarget);
		if (!anchor) return;

		suppressNextFocusClear = true;
		focusCell(anchor.rowIdx, anchor.colIdx);
		queueMicrotask(() => {
			suppressNextFocusClear = false;
		});
	}

	function handleCellFocus() {
		if (suppressNextFocusClear) {
			suppressNextFocusClear = false;
			return;
		}
		if (selectionTarget !== null) {
			selectionTarget = null;
		}
	}

	function handleInput(
		event: Event & { currentTarget: HTMLInputElement },
		studentId: string,
		period: GradePeriodKey
	) {
		if (selectionTarget !== null) {
			selectionTarget = null;
		}
		const input = event.currentTarget;
		const sanitized = sanitizeGradeInput(input.value);
		if (input.value !== sanitized) {
			input.value = sanitized;
		}
		onCellChange(studentId, period, sanitized);
	}

	function applyPasteAtAnchor(
		plainText: string,
		htmlText: string,
		startRow: number,
		startCol: number,
		hadSelectionTarget: boolean
	) {
		const matrix = parseClipboardMatrix(plainText, htmlText);
		const plan = planGradePaste({
			matrix,
			visibleStudents: filteredStudents,
			startRow,
			startCol
		});

		const showSummaryBanner =
			hadSelectionTarget ||
			matrix.length > 1 ||
			(matrix[0]?.length ?? 0) > 1 ||
			plan.skippedHeaderRow ||
			plan.skippedInvalid.length > 0 ||
			plan.overflowRowCount > 0 ||
			plan.overflowColCount > 0 ||
			plan.appliedCount === 0;

		if (plan.appliedCount > 0) {
			const pastedCellKeys = plan.patches.map((p) => `${p.studentId}::${p.period}`);
			onBatchCellChange(
				plan.patches,
				plan.previousValues.length > 0
					? {
							previousValues: plan.previousValues,
							appliedCount: plan.appliedCount,
							pastedCellKeys
						}
					: undefined
			);
			triggerPasteFlash(pastedCellKeys);
			selectionTarget = null;

			if (showSummaryBanner) {
				const parts = [
					`Pasted ${plan.appliedCount} ${plan.appliedCount === 1 ? 'cell' : 'cells'} (${plan.appliedRowCount} ${plan.appliedRowCount === 1 ? 'row' : 'rows'} × ${plan.appliedColCount} ${plan.appliedColCount === 1 ? 'col' : 'cols'})`
				];
				if (plan.skippedHeaderRow) parts.push('Skipped header row');
				if (plan.skippedInvalid.length > 0) {
					parts.push(`${plan.skippedInvalid.length} invalid skipped`);
				}
				if (plan.overflowRowCount > 0) {
					parts.push(
						`${plan.overflowRowCount} overflow ${plan.overflowRowCount === 1 ? 'row' : 'rows'} ignored`
					);
				}
				if (plan.overflowColCount > 0) {
					parts.push(
						`${plan.overflowColCount} overflow ${plan.overflowColCount === 1 ? 'col' : 'cols'} ignored`
					);
				}
				if (searchQuery.trim() !== '') {
					parts.push('Filtered view');
				}

				const hasWarnings =
					plan.skippedInvalid.length > 0 ||
					plan.overflowRowCount > 0 ||
					plan.overflowColCount > 0;
				pasteFeedback = {
					tone: hasWarnings ? 'dirty' : 'saved',
					message: parts.join(' · ')
				};
			} else {
				pasteFeedback = null;
			}
			return;
		}

		selectionTarget = null;
		if (plan.skippedInvalid.length > 0) {
			pasteFeedback = {
				tone: 'error',
				message: `No cells pasted — ${plan.skippedInvalid.length} unrecognizable ${plan.skippedInvalid.length === 1 ? 'value' : 'values'} skipped (numeric grades up to 5 chars only).`
			};
		} else if (plan.overflowRowCount > 0 || plan.overflowColCount > 0) {
			pasteFeedback = {
				tone: 'error',
				message: `No cells pasted — selection fell outside the ${filteredStudents.length} visible rows × ${GRADE_PERIODS.length} grade columns.`
			};
		} else {
			pasteFeedback = {
				tone: 'error',
				message: 'Clipboard was empty — nothing pasted.'
			};
		}
	}

	function handleCellPaste(
		event: ClipboardEvent & { currentTarget: HTMLInputElement },
		rowIdx: number,
		colIdx: number
	) {
		const plainText = event.clipboardData?.getData('text/plain') ?? '';
		const htmlText = event.clipboardData?.getData('text/html') ?? '';
		const input = event.currentTarget;
		const hasSelectionTarget = selectionTarget !== null;

		if (
			!shouldInterceptCellPaste({
				plainText,
				htmlText,
				hasSelectionTarget,
				inputValue: input.value,
				selectionStart: input.selectionStart,
				selectionEnd: input.selectionEnd
			})
		) {
			return;
		}

		event.preventDefault();
		const targetAnchor = getTargetAnchor(selectionTarget);
		const startRow = targetAnchor ? targetAnchor.rowIdx : rowIdx;
		const startCol = targetAnchor ? targetAnchor.colIdx : colIdx;
		applyPasteAtAnchor(plainText, htmlText, startRow, startCol, hasSelectionTarget);
	}

	function handleWindowPaste(event: ClipboardEvent) {
		if (selectionTarget === null || loadingRoster || filteredStudents.length === 0) return;
		const target = event.target;
		if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
		if (document.querySelector('[role="dialog"]')) return;

		const anchor = getTargetAnchor(selectionTarget);
		if (!anchor) return;

		event.preventDefault();
		const plainText = event.clipboardData?.getData('text/plain') ?? '';
		const htmlText = event.clipboardData?.getData('text/html') ?? '';
		applyPasteAtAnchor(plainText, htmlText, anchor.rowIdx, anchor.colIdx, true);
	}

	function handleUndo() {
		const result = onUndoPaste();
		if (!result) return;
		selectionTarget = null;
		triggerPasteFlash(result.restoredKeys);
		pasteFeedback = {
			tone: 'saved',
			message: `Undid paste — restored ${result.restoredCount} ${result.restoredCount === 1 ? 'cell' : 'cells'}.`
		};
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && selectionTarget !== null) {
			if (!document.querySelector('[role="dialog"]')) {
				event.preventDefault();
				selectionTarget = null;
			}
			return;
		}

		const isUndoKey =
			(event.ctrlKey || event.metaKey) &&
			!event.shiftKey &&
			!event.altKey &&
			event.key.toLowerCase() === 'z';
		if (!isUndoKey || !canUndoPaste || !canShortcutUndo) return;

		const activeEl = document.activeElement;
		if (activeEl instanceof HTMLInputElement && activeEl.type === 'search') return;
		if (document.querySelector('[role="dialog"]')) return;

		event.preventDefault();
		handleUndo();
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
			if (selectionTarget !== null) {
				selectionTarget = null;
				return;
			}
			const input = event.currentTarget;
			onRevertCell(studentId, period);
			queueMicrotask(() => {
				input.select();
			});
		}
	}
</script>

<svelte:window onpaste={handleWindowPaste} onkeydown={handleWindowKeydown} />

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

	{#if activeTargetHint}
		<div
			role="status"
			class="flex flex-wrap items-center justify-between gap-2 border-b border-crimson-border/70 bg-crimson-tint px-4 py-2 text-xs font-medium text-crimson-hover sm:px-5"
		>
			<span class="tabular-nums">{activeTargetHint}</span>
			<button
				type="button"
				onclick={() => (selectionTarget = null)}
				class="btn-press rounded border border-crimson-border bg-surface px-2 py-0.5 text-[11px] font-semibold text-crimson hover:bg-crimson-tint"
			>
				Clear (Esc)
			</button>
		</div>
	{/if}

	{#if pasteFeedback}
		<div
			role="status"
			aria-live="polite"
			class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs font-medium sm:px-5 {pasteFeedback.tone ===
			'saved'
				? 'border-saved-border bg-saved-bg text-saved-fg'
				: pasteFeedback.tone === 'dirty'
					? 'border-dirty-border/60 bg-dirty-bg/75 text-dirty-fg'
					: 'border-error-border bg-error-bg text-error-fg'}"
		>
			<div class="flex min-w-0 items-center gap-2">
				{#if pasteFeedback.tone === 'saved'}
					<ClipboardCheck class="h-4 w-4 shrink-0" strokeWidth={2} />
				{:else if pasteFeedback.tone === 'dirty'}
					<AlertTriangle class="h-4 w-4 shrink-0" strokeWidth={2} />
				{:else}
					<AlertCircle class="h-4 w-4 shrink-0" strokeWidth={2} />
				{/if}
				<span class="tabular-nums">{pasteFeedback.message}</span>
			</div>
			<div class="flex items-center gap-1.5">
				{#if canUndoPaste}
					<button
						type="button"
						onclick={handleUndo}
						class="btn-press inline-flex items-center gap-1 rounded border border-current/25 bg-surface px-2 py-0.5 text-[11px] font-semibold hover:bg-subtle"
					>
						<RotateCcw class="h-3 w-3" strokeWidth={2} />
						<span>Undo</span>
					</button>
				{/if}
				<button
					type="button"
					onclick={() => (pasteFeedback = null)}
					aria-label="Dismiss paste notice"
					class="rounded p-1 hover:bg-surface/60"
				>
					<X class="h-3.5 w-3.5" strokeWidth={2} />
				</button>
			</div>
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
						<th scope="col" class="w-12 p-0 text-center">
							<button
								type="button"
								onclick={() => selectTarget({ type: 'grid' })}
								aria-pressed={selectionTarget?.type === 'grid'}
								aria-label="Select all visible grade cells for pasting"
								title="Select all visible grade cells, then press Ctrl+V to paste"
								class="flex h-full w-full items-center justify-center px-3 py-2.5 transition-colors hover:bg-crimson-tint/60 hover:text-crimson {selectionTarget?.type ===
								'grid'
									? 'border-b-2 border-b-crimson bg-crimson-tint text-crimson'
									: ''}"
							>
								#
							</button>
						</th>
						<th scope="col" class="min-w-[220px] px-4 py-2.5">Student</th>
						<th scope="col" class="min-w-[140px] px-4 py-2.5">Program / Year</th>
						{#each GRADE_PERIODS as period, colIdx (period.key)}
							{@const colSelected =
								selectionTarget?.type === 'column' && selectionTarget.colIdx === colIdx}
							<th scope="col" class="w-28 p-0 text-center">
								<button
									type="button"
									onclick={() => selectTarget({ type: 'column', colIdx })}
									aria-pressed={colSelected}
									aria-label={`Select full ${period.label} column for pasting`}
									title={`Select full ${period.label} column, then press Ctrl+V to paste`}
									class="flex h-full w-full items-center justify-center px-2.5 py-2.5 uppercase transition-colors hover:bg-crimson-tint/60 hover:text-crimson {colSelected
										? 'border-b-2 border-b-crimson bg-crimson-tint font-bold text-crimson'
										: ''}"
								>
									{period.label}
								</button>
							</th>
						{/each}
						<th scope="col" class="w-28 px-4 py-2.5 text-center">Grade</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-hairline bg-surface">
					{#each filteredStudents as student, rowIdx (student.id)}
						{@const rowHasDirty = GRADE_PERIODS.some((p) => isCellDirty(student, p.key))}
						{@const rowSelected =
							selectionTarget?.type === 'row' && selectionTarget.studentId === student.id}
						<tr class={rowHasDirty ? 'bg-dirty-bg/20' : 'hover:bg-subtle/40'}>
							<td class="px-2 py-2 text-center">
								<button
									type="button"
									onclick={() =>
										selectTarget({ type: 'row', rowIdx, studentId: student.id })
									}
									aria-pressed={rowSelected}
									aria-label={`Select row ${rowIdx + 1} (${student.name}) grades for pasting`}
									title={`Select Row ${rowIdx + 1} grades, then press Ctrl+V to paste`}
									class="btn-press inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 font-mono text-xs tabular-nums transition-colors hover:bg-crimson-tint hover:text-crimson {rowSelected
										? 'border border-crimson-border bg-crimson-tint font-semibold text-crimson'
										: 'text-ink-muted'}"
								>
									{rowIdx + 1}
								</button>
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
								{@const targeted = isCellTargeted(student.id, colIdx)}
								{@const flashed = recentlyPastedKeys.has(`${student.id}::${period.key}`)}
								<td class="px-2 py-2 text-center {targeted ? 'bg-crimson-tint/45' : ''}">
									<input
										type="text"
										inputmode="decimal"
										value={student[period.key] ?? ''}
										data-row-idx={rowIdx}
										data-col-idx={colIdx}
										aria-label={`${student.name} ${period.label} grade`}
										aria-invalid={invalid ? 'true' : undefined}
										placeholder="—"
										onfocus={handleCellFocus}
										oninput={(e) => handleInput(e, student.id, period.key)}
										onpaste={(e) => handleCellPaste(e, rowIdx, colIdx)}
										onkeydown={(e) =>
											handleKeydown(e, rowIdx, colIdx, student.id, period.key)
										}
										class="h-9 w-22 rounded-md border px-2 text-center font-mono text-sm tabular-nums placeholder:text-border-strong focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {flashed
											? 'cell-paste-flash'
											: ''} {invalid
											? 'border-error-fg bg-error-bg font-semibold text-error-fg'
											: dirty
												? 'border-dirty-fg bg-dirty-bg font-semibold text-dirty-fg'
												: 'border-border-strong bg-surface text-ink hover:border-ink-muted'} {targeted &&
										!invalid
											? 'ring-1 ring-crimson/35'
											: ''}"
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
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Esc</kbd> revert cell ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Ctrl+V</kbd> paste from Excel · Click
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">#</kbd> or column to target
		</span>
		<span class="font-mono tabular-nums">
			Showing {filteredStudents.length} of {draftStudents.length} students
		</span>
	</div>
</section>
