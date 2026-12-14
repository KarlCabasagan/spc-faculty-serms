<script lang="ts">
	import {
		AlertCircle,
		AlertTriangle,
		ChevronDown,
		ClipboardCheck,
		Clock,
		Download,
		FileSpreadsheet,
		FileText,
		GraduationCap,
		Lock,
		LockOpen,
		MapPin,
		Printer,
		RotateCcw,
		Search,
		X
	} from '@lucide/svelte';
	import {
		GRADE_PERIODS,
		MAX_REMARK_LENGTH,
		isPeriodLockedForStudent,
		isStudentRowLocked,
		isStudentWithdrawn,
		sanitizeGradeInput,
		sanitizeRemarkInput,
		validateGradeValue
	} from '#lib/grades';
	import {
		parseClipboardMatrix,
		planGradePaste,
		shouldInterceptCellPaste,
		type GradeCellPatch,
		type PasteSelectionTarget
	} from '#lib/grade-paste';
	import type {
		AssignedClass,
		GradePeriodKey,
		GradeSheetMode,
		GradeSheetScope,
		LockScope,
		RosterStudent
	} from '#lib/types';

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
		dirtyCount,
		onSearchChange,
		onCellChange,
		onRemarkChange,
		onBatchCellChange,
		onUndoPaste,
		onRevertCell,
		onRevertRemark,
		onPrintSheet,
		onExportExcel,
		onRequestLock
	}: {
		activeClass: AssignedClass;
		baselineStudents: RosterStudent[];
		draftStudents: RosterStudent[];
		searchQuery: string;
		loadingRoster?: boolean;
		canUndoPaste?: boolean;
		canShortcutUndo?: boolean;
		resetToken?: number;
		dirtyCount?: number;
		onSearchChange: (value: string) => void;
		onCellChange: (studentId: string, period: GradePeriodKey, value: string) => void;
		onRemarkChange?: (studentId: string, value: string) => void;
		onBatchCellChange: (patches: GradeCellPatch[], previousValues?: GradeCellPatch[]) => void;
		onUndoPaste: () => { restoredCount: number; restoredKeys: string[] } | null;
		onRevertCell: (studentId: string, period: GradePeriodKey) => void;
		onRevertRemark?: (studentId: string) => void;
		onPrintSheet?: (mode: GradeSheetMode, scope: GradeSheetScope) => void;
		onExportExcel?: () => void;
		onRequestLock?: (scope: LockScope) => void;
	} = $props();

	let tableEl = $state<HTMLTableElement | null>(null);
	let toolbarMenusEl = $state<HTMLDivElement | null>(null);
	let openMenu = $state<'print' | 'lock' | null>(null);
	let selectionTarget = $state<PasteSelectionTarget>(null);
	let pasteFeedback = $state<PasteFeedback | null>(null);
	let recentlyPastedKeys = $state<Set<string>>(new Set());
	let suppressNextFocusClear = false;
	let flashTimer: ReturnType<typeof setTimeout> | null = null;

	const baselineById = $derived(new Map(baselineStudents.map((s) => [s.id, s])));
	const isGraduateSchool = $derived(activeClass.deptCollege?.trim().toUpperCase() === 'GS');
	const graduatingCount = $derived(draftStudents.filter((s) => Boolean(s.graduating)).length);

	const filteredStudents = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return draftStudents;
		return draftStudents.filter(
			(s) =>
				s.name.toLowerCase().includes(q) ||
				s.id.toLowerCase().includes(q) ||
				s.program.toLowerCase().includes(q) ||
				s.year.toLowerCase().includes(q) ||
				(s.remark ?? '').toLowerCase().includes(q)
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

	const computedDirtyCount = $derived.by(() => {
		let count = 0;
		for (const student of draftStudents) {
			if (
				GRADE_PERIODS.some((p) => isCellDirty(student, p.key)) ||
				isRemarkDirty(student)
			) {
				count += 1;
			}
		}
		return count;
	});

	const effectiveDirtyCount = $derived(dirtyCount ?? computedDirtyCount);

	$effect(() => {
		const _resetKey = `${activeClass.code}::${activeClass.section}::${resetToken}`;
		void _resetKey;
		selectionTarget = null;
		pasteFeedback = null;
		recentlyPastedKeys = new Set();
		openMenu = null;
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

	function normalizedGrade(val: string | undefined): string {
		const trimmed = (val ?? '').trim();
		return trimmed.toUpperCase() === 'FA' ? 'FA' : trimmed;
	}

	function isCellInvalid(student: RosterStudent, period: GradePeriodKey): boolean {
		const raw = student[period];
		if (!raw || raw.trim() === '') return false;
		return !validateGradeValue(raw).ok;
	}

	function isCellDirty(student: RosterStudent, period: GradePeriodKey): boolean {
		const orig = baselineById.get(student.id);
		if (!orig) return false;
		return normalizedGrade(orig[period]) !== normalizedGrade(student[period]);
	}

	function isRemarkDirty(student: RosterStudent): boolean {
		const orig = baselineById.get(student.id);
		if (!orig) return false;
		return normalized(orig.remark) !== normalized(student.remark);
	}

	function isRowWithdrawn(student: RosterStudent): boolean {
		const orig = baselineById.get(student.id);
		return isStudentWithdrawn(student) || (orig ? isStudentWithdrawn(orig) : false);
	}

	function getColumnHeaderLock(period: GradePeriodKey): { locked: boolean; reason?: string } {
		if (activeClass.locked) {
			return { locked: true, reason: 'All grades in this section are locked.' };
		}
		if (isGraduateSchool && (period === 'prelim' || period === 'prefinal')) {
			return { locked: true, reason: 'Graduate School — Midterm & Final only' };
		}
		if (activeClass.periodLocks?.[period]) {
			return { locked: true, reason: 'Locked by Registrar' };
		}
		return { locked: false };
	}

	function focusCell(rowIdx: number, colIdx: number, step = 1) {
		if (!tableEl) return;
		let candidate = rowIdx;
		while (candidate >= 0 && candidate < filteredStudents.length) {
			const nextInput = tableEl.querySelector<HTMLInputElement>(
				`input[data-row-idx="${candidate}"][data-col-idx="${colIdx}"]`
			);
			if (nextInput && !nextInput.disabled) {
				nextInput.focus();
				nextInput.select();
				return;
			}
			if (step === 0) return;
			candidate += step;
		}
	}

	function focusRemarkCell(rowIdx: number, step = 1) {
		if (!tableEl) return;
		let candidate = rowIdx;
		while (candidate >= 0 && candidate < filteredStudents.length) {
			const nextInput = tableEl.querySelector<HTMLInputElement>(
				`input[data-remark-row-idx="${candidate}"]`
			);
			if (nextInput && !nextInput.disabled) {
				nextInput.focus();
				nextInput.select();
				return;
			}
			if (step === 0) return;
			candidate += step;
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
		if (filteredStudents.length === 0 || !nextTarget || activeClass.locked) return;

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
		focusCell(anchor.rowIdx, anchor.colIdx, 1);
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

	function handleRemarkInput(
		event: Event & { currentTarget: HTMLInputElement },
		studentId: string
	) {
		if (selectionTarget !== null) {
			selectionTarget = null;
		}
		const input = event.currentTarget;
		const sanitized = sanitizeRemarkInput(input.value);
		if (input.value !== sanitized) {
			input.value = sanitized;
		}
		onRemarkChange?.(studentId, sanitized);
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
			startCol,
			isCellLocked: (student, period) => isPeriodLockedForStudent(activeClass, student, period).locked
		});

		const showSummaryBanner =
			hadSelectionTarget ||
			matrix.length > 1 ||
			(matrix[0]?.length ?? 0) > 1 ||
			plan.skippedHeaderRow ||
			plan.skippedInvalid.length > 0 ||
			plan.skippedLockedCount > 0 ||
			plan.overflowRowCount > 0 ||
			plan.overflowColCount > 0 ||
			plan.appliedCount === 0;

		if (plan.appliedCount > 0) {
			const pastedCellKeys = plan.patches.map((p) => `${p.studentId}::${p.period}`);
			onBatchCellChange(
				plan.patches,
				plan.previousValues.length > 0 ? plan.previousValues : undefined
			);
			triggerPasteFlash(pastedCellKeys);
			selectionTarget = null;

			if (showSummaryBanner) {
				const parts = [
					`Pasted ${plan.appliedCount} ${plan.appliedCount === 1 ? 'cell' : 'cells'} (${plan.appliedRowCount} ${plan.appliedRowCount === 1 ? 'row' : 'rows'} × ${plan.appliedColCount} ${plan.appliedColCount === 1 ? 'col' : 'cols'})`
				];
				if (plan.skippedHeaderRow) parts.push('Skipped header row');
				if (plan.skippedLockedCount > 0) {
					parts.push(
						`${plan.skippedLockedCount} locked ${plan.skippedLockedCount === 1 ? 'cell' : 'cells'} skipped`
					);
				}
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
					plan.skippedLockedCount > 0 ||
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
		if (plan.skippedLockedCount > 0 && plan.skippedInvalid.length === 0) {
			pasteFeedback = {
				tone: 'dirty',
				message: `No cells pasted — ${plan.skippedLockedCount} target ${plan.skippedLockedCount === 1 ? 'cell is' : 'cells are'} locked.`
			};
		} else if (plan.skippedInvalid.length > 0) {
			const lockedSuffix =
				plan.skippedLockedCount > 0 ? ` and ${plan.skippedLockedCount} locked` : '';
			pasteFeedback = {
				tone: 'error',
				message: `No cells pasted — ${plan.skippedInvalid.length} unrecognizable ${plan.skippedInvalid.length === 1 ? 'value' : 'values'}${lockedSuffix} skipped (numeric grades up to 5 chars or FA only).`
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

	function handleWindowClick(event: MouseEvent) {
		if (openMenu === null) return;
		const target = event.target as Node | null;
		if (toolbarMenusEl && target && !toolbarMenusEl.contains(target)) {
			openMenu = null;
		}
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (openMenu !== null) {
				event.preventDefault();
				openMenu = null;
				return;
			}
			if (selectionTarget !== null) {
				if (!document.querySelector('[role="dialog"]')) {
					event.preventDefault();
					selectionTarget = null;
				}
				return;
			}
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
			focusCell(rowIdx + delta, colIdx, delta);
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

	function handleRemarkKeydown(
		event: KeyboardEvent & { currentTarget: HTMLInputElement },
		rowIdx: number,
		studentId: string
	) {
		if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const delta = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1;
			focusRemarkCell(rowIdx + delta, delta);
			return;
		}

		if (event.key === 'Escape') {
			event.preventDefault();
			const input = event.currentTarget;
			onRevertRemark?.(studentId);
			queueMicrotask(() => {
				input.select();
			});
		}
	}

	function triggerPrint(mode: GradeSheetMode, scope: GradeSheetScope) {
		openMenu = null;
		onPrintSheet?.(mode, scope);
	}

	function triggerExportExcel() {
		openMenu = null;
		onExportExcel?.();
	}

	function triggerLock(scope: LockScope) {
		openMenu = null;
		onRequestLock?.(scope);
	}
</script>

<svelte:window
	onpaste={handleWindowPaste}
	onkeydown={handleWindowKeydown}
	onclick={handleWindowClick}
/>

<section aria-label="Class grade ledger" class="rounded-xl border border-hairline bg-surface">
	<div
		class="flex flex-col gap-3 rounded-t-xl border-b border-hairline px-4 py-4 lg:flex-row lg:items-center lg:justify-between sm:px-5"
	>
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-2">
				<span
					class="rounded-md border border-crimson-border bg-crimson-tint px-2 py-0.5 font-mono text-xs font-semibold text-crimson tabular-nums"
				>
					{activeClass.displayCode || activeClass.code} · {activeClass.section}
				</span>
				<h2 class="truncate text-base font-bold tracking-[-0.01em] text-ink sm:text-lg">
					{activeClass.title}
				</h2>
			</div>

			<div class="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-ink-secondary">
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
				{#if isGraduateSchool}
					<span
						class="inline-flex items-center gap-1 rounded-full border border-border-strong bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
					>
						<GraduationCap class="h-3 w-3 text-crimson" strokeWidth={2} />
						<span>Graduate School — Midterm &amp; Final only</span>
					</span>
				{/if}
			</div>
		</div>

		<div class="flex w-full flex-col gap-2 sm:flex-row sm:items-center lg:w-auto">
			<div class="relative min-w-0 flex-1 sm:w-64 lg:w-64">
				<Search
					class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
					strokeWidth={1.85}
				/>
				<input
					type="search"
					value={searchQuery}
					oninput={(e) => onSearchChange(e.currentTarget.value)}
					placeholder="Search students..."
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

			<div bind:this={toolbarMenusEl} class="flex w-full shrink-0 items-center justify-between gap-2 sm:w-auto sm:justify-start">
				<div class="relative">
					<button
						type="button"
						onclick={() => (openMenu = openMenu === 'print' ? null : 'print')}
						aria-expanded={openMenu === 'print'}
						aria-haspopup="menu"
						aria-controls="print-export-menu"
						disabled={loadingRoster}
						class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
					>
						<Printer class="h-3.5 w-3.5 text-ink-secondary" strokeWidth={2} />
						<span>Print / Export</span>
						<ChevronDown
							class="h-3.5 w-3.5 text-ink-muted transition-transform duration-150 {openMenu ===
							'print'
								? 'rotate-180'
								: ''}"
							strokeWidth={2}
						/>
					</button>

					{#if openMenu === 'print'}
						<div
							id="print-export-menu"
							role="menu"
							aria-label="Print and export options"
							class="ledger-popover-print absolute left-0 z-30 mt-1.5 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-hairline bg-surface shadow-lg sm:right-0 sm:left-auto"
						>
							<div class="p-1.5">
								<p
									class="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-ink-muted uppercase"
								>
									Official Grade Sheet
								</p>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerPrint('raw', 'all')}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<FileText class="h-3.5 w-3.5 shrink-0 text-crimson" strokeWidth={2} />
									<span class="flex-1">Raw Score — Print All</span>
								</button>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerPrint('raw', 'graduating')}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<GraduationCap class="h-3.5 w-3.5 shrink-0 text-crimson" strokeWidth={2} />
									<span class="flex-1">Raw Score — Print Graduating</span>
									{#if graduatingCount > 0}
										<span
											class="rounded-full bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary tabular-nums"
										>
											{graduatingCount}
										</span>
									{/if}
								</button>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerPrint('cumulative', 'all')}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<FileSpreadsheet class="h-3.5 w-3.5 shrink-0 text-crimson" strokeWidth={2} />
									<span class="flex-1">Cumulative — Print All</span>
								</button>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerPrint('cumulative', 'graduating')}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<GraduationCap class="h-3.5 w-3.5 shrink-0 text-crimson" strokeWidth={2} />
									<span class="flex-1">Cumulative — Print Graduating</span>
									{#if graduatingCount > 0}
										<span
											class="rounded-full bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary tabular-nums"
										>
											{graduatingCount}
										</span>
									{/if}
								</button>

								<div class="my-1.5 border-t border-hairline"></div>

								<p
									class="px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-ink-muted uppercase"
								>
									Spreadsheet
								</p>
								<button
									type="button"
									role="menuitem"
									onclick={triggerExportExcel}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<Download class="h-3.5 w-3.5 shrink-0 text-ink-secondary" strokeWidth={2} />
									<span class="flex-1">Export to Excel (.xlsx)</span>
								</button>
							</div>

							{#if effectiveDirtyCount > 0}
								<div
									class="border-t border-dirty-border/40 bg-dirty-bg/55 px-3 py-2 text-[11px] leading-snug text-dirty-fg"
								>
									Print uses saved grades — save unsaved edits first.
								</div>
							{/if}
						</div>
					{/if}
				</div>

				{#if activeClass.locked}
					<span
						role="status"
						title="Locked — Registrar/Admin required to unlock"
						class="inline-flex items-center gap-1.5 rounded-lg border border-crimson-border bg-crimson-tint px-3 py-2 text-xs font-semibold text-crimson"
					>
						<Lock class="h-3.5 w-3.5" strokeWidth={2.1} />
						<span>Locked</span>
					</span>
				{:else}
					<div class="relative">
						<button
							type="button"
							onclick={() => (openMenu = openMenu === 'lock' ? null : 'lock')}
							aria-expanded={openMenu === 'lock'}
							aria-haspopup="menu"
							aria-controls="lock-grades-menu"
							disabled={loadingRoster}
							class="btn-press inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60 {activeClass.lockGraduating
								? 'border-dirty-border/70 bg-dirty-bg/70 text-dirty-fg hover:bg-dirty-bg'
								: 'border-border-strong bg-surface text-ink hover:border-ink-muted hover:bg-subtle'}"
						>
							{#if activeClass.lockGraduating}
								<Lock class="h-3.5 w-3.5" strokeWidth={2.1} />
								<span class="sm:hidden">Grad. Locked</span>
								<span class="hidden sm:inline">Graduating Locked</span>
							{:else}
								<LockOpen class="h-3.5 w-3.5 text-ink-secondary" strokeWidth={2} />
								<span>Lock Grades</span>
							{/if}
							<ChevronDown
								class="h-3.5 w-3.5 opacity-75 transition-transform duration-150 {openMenu ===
								'lock'
									? 'rotate-180'
									: ''}"
								strokeWidth={2}
							/>
						</button>

						{#if openMenu === 'lock'}
							<div
								id="lock-grades-menu"
								role="menu"
								aria-label="Lock section grades"
								class="ledger-popover-lock absolute right-0 z-30 mt-1.5 w-68 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-hairline bg-surface shadow-lg"
							>
								<div class="p-1.5">
									<button
										type="button"
										role="menuitem"
										disabled={Boolean(activeClass.lockGraduating)}
										onclick={() => triggerLock('graduating')}
										class="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-transparent"
									>
										<GraduationCap
											class="mt-0.5 h-4 w-4 shrink-0 text-crimson"
											strokeWidth={2}
										/>
										<div class="min-w-0 flex-1">
											<div class="flex items-center justify-between gap-2">
												<span class="text-xs font-semibold text-ink">
													Lock Graduating Students...
												</span>
												{#if activeClass.lockGraduating}
													<span
														class="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted"
													>
														Already locked
													</span>
												{/if}
											</div>
											<p class="mt-0.5 text-[11px] text-ink-muted">
												{#if activeClass.lockGraduating}
													Graduating student rows are read-only.
												{:else if graduatingCount > 0}
													{graduatingCount} graduating {graduatingCount === 1
														? 'student'
														: 'students'} in this section
												{:else}
													No graduating students currently marked
												{/if}
											</p>
										</div>
									</button>

									<button
										type="button"
										role="menuitem"
										onclick={() => triggerLock('all')}
										class="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-subtle"
									>
										<Lock class="mt-0.5 h-4 w-4 shrink-0 text-crimson" strokeWidth={2} />
										<div class="min-w-0 flex-1">
											<span class="block text-xs font-semibold text-ink">
												Lock All Grades...
											</span>
											<p class="mt-0.5 text-[11px] text-ink-muted tabular-nums">
												Locks all {draftStudents.length} {draftStudents.length === 1
													? 'student'
													: 'students'} for official printing
											</p>
										</div>
									</button>
								</div>

								<div
									class="border-t border-hairline bg-subtle/60 px-3 py-2 text-[11px] leading-snug text-ink-secondary"
								>
									Faculty can lock grades only. Unlocking requires the Registrar/Admin.
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>

	{#if activeClass.locked}
		<div
			role="status"
			class="flex items-center gap-2 border-b border-crimson-border/60 bg-crimson-tint/70 px-4 py-2 text-xs font-medium text-crimson sm:px-5"
		>
			<Lock class="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} />
			<span>
				All grades locked for this section — read-only. Contact the Office of the Registrar to unlock.
			</span>
		</div>
	{:else if activeClass.lockGraduating}
		<div
			role="status"
			class="flex items-center gap-2 border-b border-dirty-border/40 bg-dirty-bg/45 px-4 py-2 text-xs font-medium text-dirty-fg sm:px-5"
		>
			<Lock class="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} />
			<span>
				Graduating student grades are locked for this section — non-graduating rows remain editable.
			</span>
		</div>
	{/if}

	{#if invalidEntriesCount > 0}
		<div
			role="alert"
			class="flex items-center gap-2 border-b border-error-border bg-error-bg px-4 py-2.5 text-xs font-medium text-error-fg sm:px-5"
		>
			<AlertCircle class="h-4 w-4 shrink-0" strokeWidth={2} />
			<span>
				Invalid grade in {invalidEntriesCount} {invalidEntriesCount === 1 ? 'cell' : 'cells'} — enter
				a valid number (e.g., 1.25) or <code class="font-mono font-semibold">FA</code>, or press
				<kbd class="rounded border border-error-border bg-surface px-1 font-mono">Esc</kbd> to revert.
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

	<div class="ledger-scroll relative min-h-[260px] md:max-h-[calc(100dvh-18rem)] md:overflow-auto">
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
			<!-- Desktop & Tablet Ledger Table -->
			<div class="hidden md:block">
				<table bind:this={tableEl} class="w-full min-w-[880px] border-collapse text-left">
					<thead class="sticky top-0 z-10 border-b border-border-strong bg-subtle">
						<tr class="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
							<th scope="col" class="w-12 p-0 text-center">
								<button
									type="button"
									disabled={Boolean(activeClass.locked)}
									onclick={() => selectTarget({ type: 'grid' })}
									aria-pressed={selectionTarget?.type === 'grid'}
									aria-label="Select all visible grade cells for pasting"
									title={activeClass.locked
										? 'Section is locked'
										: 'Select all visible grade cells, then press Ctrl+V to paste'}
									class="flex h-full w-full items-center justify-center px-3 py-2.5 transition-colors enabled:hover:bg-crimson-tint/60 enabled:hover:text-crimson disabled:cursor-not-allowed disabled:opacity-60 {selectionTarget?.type ===
									'grid'
										? 'border-b-2 border-b-crimson bg-crimson-tint text-crimson'
										: ''}"
								>
									#
								</button>
							</th>
							<th scope="col" class="min-w-[230px] px-4 py-2.5">Student</th>
							{#each GRADE_PERIODS as period, colIdx (period.key)}
								{@const colSelected =
									selectionTarget?.type === 'column' && selectionTarget.colIdx === colIdx}
								{@const colLock = getColumnHeaderLock(period.key)}
								<th scope="col" class="w-24 p-0 text-center">
									<button
										type="button"
										disabled={colLock.locked}
										onclick={() => selectTarget({ type: 'column', colIdx })}
										aria-pressed={colSelected}
										aria-label={colLock.locked
											? `${period.label} column locked`
											: `Select full ${period.label} column for pasting`}
										title={colLock.locked
											? colLock.reason
											: `Select full ${period.label} column, then press Ctrl+V to paste`}
										class="flex h-full w-full items-center justify-center gap-1 px-2 py-2.5 uppercase transition-colors enabled:hover:bg-crimson-tint/60 enabled:hover:text-crimson disabled:cursor-not-allowed disabled:text-ink-muted {colSelected
											? 'border-b-2 border-b-crimson bg-crimson-tint font-bold text-crimson'
											: ''}"
									>
										<span>{period.label}</span>
										{#if colLock.locked && !activeClass.locked}
											<Lock class="h-3 w-3 shrink-0 text-ink-muted" strokeWidth={2.2} />
										{/if}
									</button>
								</th>
							{/each}
							<th scope="col" class="w-24 px-3 py-2.5 text-center">Grade</th>
							<th scope="col" class="min-w-[175px] px-3 py-2.5">Remarks</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-hairline bg-surface">
						{#each filteredStudents as student, rowIdx (student.id)}
							{@const rowLock = isStudentRowLocked(activeClass, student)}
							{@const withdrawn = isRowWithdrawn(student)}
							{@const remarkDirty = isRemarkDirty(student)}
							{@const rowHasDirty =
								remarkDirty || GRADE_PERIODS.some((p) => isCellDirty(student, p.key))}
							{@const rowSelected =
								selectionTarget?.type === 'row' && selectionTarget.studentId === student.id}
							<tr
								class={rowHasDirty
									? 'bg-dirty-bg/20'
									: rowLock.locked
										? 'bg-subtle/40'
										: 'hover:bg-subtle/40'}
							>
								<td class="px-2 py-2 text-center">
									<button
										type="button"
										disabled={rowLock.locked}
										onclick={() =>
											selectTarget({ type: 'row', rowIdx, studentId: student.id })
										}
										aria-pressed={rowSelected}
										aria-label={rowLock.locked
											? `Row ${rowIdx + 1} (${student.name}) locked`
											: `Select row ${rowIdx + 1} (${student.name}) grades for pasting`}
										title={rowLock.locked
											? rowLock.reason
											: `Select Row ${rowIdx + 1} grades, then press Ctrl+V to paste`}
										class="btn-press inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 font-mono text-xs tabular-nums transition-colors enabled:hover:bg-crimson-tint enabled:hover:text-crimson disabled:cursor-not-allowed disabled:opacity-65 {rowSelected
											? 'border border-crimson-border bg-crimson-tint font-semibold text-crimson'
											: 'text-ink-muted'}"
									>
										{rowIdx + 1}
									</button>
								</td>
								<td class="px-4 py-2.5">
									<div class="flex flex-wrap items-center gap-1.5">
										<p class="text-sm font-medium text-ink">{student.name}</p>
										{#if student.graduating}
											<span
												class="inline-flex items-center gap-0.5 rounded-full border border-crimson-border/70 bg-crimson-tint px-1.5 py-0.5 text-[10px] font-semibold text-crimson"
											>
												<GraduationCap class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Graduating</span>
											</span>
										{/if}
										{#if withdrawn}
											<span
												title="Student is marked Withdrawn — verify before editing"
												class="inline-flex items-center gap-0.5 rounded-full border border-dirty-border/70 bg-dirty-bg px-1.5 py-0.5 text-[10px] font-semibold text-dirty-fg"
											>
												<AlertTriangle class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Withdrawn</span>
											</span>
										{/if}
										{#if rowLock.locked && !activeClass.locked}
											<span
												title={rowLock.reason}
												class="inline-flex items-center gap-0.5 rounded-full border border-hairline bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
											>
												<Lock class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Locked</span>
											</span>
										{/if}
									</div>
									<p class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
										<span class="font-mono tabular-nums">{student.id}</span>
										{#if student.program}
											<span aria-hidden="true">·</span>
											<span class="font-medium text-ink-secondary">{student.program}</span>
										{/if}
										{#if student.year && student.year !== '—'}
											<span aria-hidden="true">·</span>
											<span>{student.year}</span>
										{/if}
									</p>
								</td>
								{#each GRADE_PERIODS as period, colIdx (period.key)}
									{@const cellLock = isPeriodLockedForStudent(activeClass, student, period.key)}
									{@const invalid = !cellLock.locked && isCellInvalid(student, period.key)}
									{@const dirty = !cellLock.locked && !invalid && isCellDirty(student, period.key)}
									{@const targeted = !cellLock.locked && isCellTargeted(student.id, colIdx)}
									{@const flashed = recentlyPastedKeys.has(`${student.id}::${period.key}`)}
									<td class="px-1.5 py-2 text-center {targeted ? 'bg-crimson-tint/45' : ''}">
										<input
											type="text"
											inputmode="text"
											autocapitalize="characters"
											spellcheck={false}
											maxlength={5}
											disabled={cellLock.locked}
											title={cellLock.locked ? cellLock.reason : undefined}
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
											class="h-9 w-20 rounded-md border px-2 text-center font-mono text-sm tabular-nums placeholder:text-border-strong focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {flashed
												? 'cell-paste-flash'
												: ''} {cellLock.locked
												? 'cursor-not-allowed border-hairline bg-subtle/85 text-ink-muted'
												: invalid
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
								<td class="px-3 py-2.5 text-center">
									{#if student.grade}
										<span
											class="inline-flex min-w-[3.25rem] items-center justify-center rounded-md border px-2 py-1 font-mono text-xs font-semibold tabular-nums {rowHasDirty
												? 'border-hairline bg-subtle text-ink-muted'
												: student.grade.trim().toUpperCase() === 'FA'
													? 'border-error-border bg-error-bg text-error-fg'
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
								<td class="px-3 py-2">
									<input
										type="text"
										maxlength={MAX_REMARK_LENGTH}
										disabled={rowLock.locked}
										title={rowLock.locked ? rowLock.reason : undefined}
										value={student.remark ?? ''}
										data-remark-row-idx={rowIdx}
										aria-label={`${student.name} remarks`}
										placeholder={rowLock.locked ? '—' : 'Add remark...'}
										onfocus={handleCellFocus}
										oninput={(e) => handleRemarkInput(e, student.id)}
										onkeydown={(e) => handleRemarkKeydown(e, rowIdx, student.id)}
										class="h-9 w-full min-w-[148px] rounded-md border px-2.5 text-xs placeholder:text-ink-muted/70 focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {rowLock.locked
											? 'cursor-not-allowed border-hairline bg-subtle/85 text-ink-muted'
											: remarkDirty
												? 'border-dirty-fg bg-dirty-bg font-medium text-dirty-fg'
												: 'border-border-strong bg-surface text-ink hover:border-ink-muted'}"
									/>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			<!-- Mobile Student Cards (<768px) -->
			<div class="divide-y divide-hairline md:hidden">
				{#each filteredStudents as student, rowIdx (student.id)}
					{@const rowLock = isStudentRowLocked(activeClass, student)}
					{@const withdrawn = isRowWithdrawn(student)}
					{@const remarkDirty = isRemarkDirty(student)}
					{@const rowHasDirty =
						remarkDirty || GRADE_PERIODS.some((p) => isCellDirty(student, p.key))}
					<div
						class="space-y-3 px-4 py-3.5 {rowHasDirty
							? 'bg-dirty-bg/20'
							: rowLock.locked
								? 'bg-subtle/40'
								: 'bg-surface'}"
					>
						<div class="flex items-start justify-between gap-2.5">
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="font-mono text-xs font-semibold text-ink-muted tabular-nums">
										#{rowIdx + 1}
									</span>
									<p class="truncate text-sm font-semibold text-ink">{student.name}</p>
								</div>
								<p class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
									<span class="font-mono tabular-nums">{student.id}</span>
									{#if student.program}
										<span aria-hidden="true">·</span>
										<span class="font-medium text-ink-secondary">{student.program}</span>
									{/if}
									{#if student.year && student.year !== '—'}
										<span aria-hidden="true">·</span>
										<span>{student.year}</span>
									{/if}
								</p>
								{#if student.graduating || withdrawn || rowLock.locked}
									<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
										{#if student.graduating}
											<span
												class="inline-flex items-center gap-0.5 rounded-full border border-crimson-border/70 bg-crimson-tint px-1.5 py-0.5 text-[10px] font-semibold text-crimson"
											>
												<GraduationCap class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Graduating</span>
											</span>
										{/if}
										{#if withdrawn}
											<span
												title="Student is marked Withdrawn — verify before editing"
												class="inline-flex items-center gap-0.5 rounded-full border border-dirty-border/70 bg-dirty-bg px-1.5 py-0.5 text-[10px] font-semibold text-dirty-fg"
											>
												<AlertTriangle class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Withdrawn</span>
											</span>
										{/if}
										{#if rowLock.locked}
											<span
												title={rowLock.reason}
												class="inline-flex items-center gap-0.5 rounded-full border border-hairline bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
											>
												<Lock class="h-2.5 w-2.5" strokeWidth={2.2} />
												<span>Locked</span>
											</span>
										{/if}
									</div>
								{/if}
							</div>

							<div class="shrink-0 text-right">
								<span class="block text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
									Grade
								</span>
								{#if student.grade}
									<span
										class="mt-0.5 inline-flex min-w-[3rem] items-center justify-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums {rowHasDirty
											? 'border-hairline bg-subtle text-ink-muted'
											: student.grade.trim().toUpperCase() === 'FA'
												? 'border-error-border bg-error-bg text-error-fg'
												: 'border-hairline bg-subtle text-ink'}"
									>
										{student.grade}
									</span>
								{:else}
									<span class="mt-0.5 inline-block font-mono text-xs text-ink-muted">—</span>
								{/if}
							</div>
						</div>

						<div class="grid grid-cols-2 gap-2">
							{#each GRADE_PERIODS as period (period.key)}
								{@const cellLock = isPeriodLockedForStudent(activeClass, student, period.key)}
								{@const invalid = !cellLock.locked && isCellInvalid(student, period.key)}
								{@const dirty = !cellLock.locked && !invalid && isCellDirty(student, period.key)}
								<label class="block">
									<span
										class="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary"
									>
										<span>{period.label}</span>
										{#if cellLock.locked}
											<Lock class="h-3 w-3 text-ink-muted" strokeWidth={2} />
										{/if}
									</span>
									<input
										type="text"
										inputmode="text"
										autocapitalize="characters"
										spellcheck={false}
										maxlength={5}
										disabled={cellLock.locked}
										title={cellLock.locked ? cellLock.reason : undefined}
										value={student[period.key] ?? ''}
										aria-label={`${student.name} ${period.label} grade`}
										aria-invalid={invalid ? 'true' : undefined}
										placeholder="—"
										oninput={(e) => handleInput(e, student.id, period.key)}
										onkeydown={(e) => {
											if (e.key === 'Escape') {
												e.preventDefault();
												onRevertCell(student.id, period.key);
											}
										}}
										class="h-9 w-full rounded-md border px-2.5 text-center font-mono text-sm tabular-nums placeholder:text-border-strong focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {cellLock.locked
											? 'cursor-not-allowed border-hairline bg-subtle/85 text-ink-muted'
											: invalid
												? 'border-error-fg bg-error-bg font-semibold text-error-fg'
												: dirty
													? 'border-dirty-fg bg-dirty-bg font-semibold text-dirty-fg'
													: 'border-border-strong bg-surface text-ink'}"
									/>
								</label>
							{/each}
						</div>

						<label class="block">
							<span
								class="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary"
							>
								<span>Remarks</span>
								{#if !rowLock.locked && (student.remark?.length ?? 0) > 0}
									<span class="font-mono text-[10px] text-ink-muted tabular-nums">
										{student.remark?.length ?? 0}/{MAX_REMARK_LENGTH}
									</span>
								{/if}
							</span>
							<input
								type="text"
								maxlength={MAX_REMARK_LENGTH}
								disabled={rowLock.locked}
								title={rowLock.locked ? rowLock.reason : undefined}
								value={student.remark ?? ''}
								aria-label={`${student.name} remarks`}
								placeholder={rowLock.locked ? '—' : 'Add remark...'}
								oninput={(e) => handleRemarkInput(e, student.id)}
								onkeydown={(e) => {
									if (e.key === 'Escape') {
										e.preventDefault();
										onRevertRemark?.(student.id);
									}
								}}
								class="h-9 w-full rounded-md border px-2.5 text-xs placeholder:text-ink-muted/70 focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {rowLock.locked
									? 'cursor-not-allowed border-hairline bg-subtle/85 text-ink-muted'
									: remarkDirty
										? 'border-dirty-fg bg-dirty-bg font-medium text-dirty-fg'
										: 'border-border-strong bg-surface text-ink'}"
							/>
						</label>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<div
		class="flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-hairline bg-subtle/40 px-4 py-2 text-[11px] text-ink-muted sm:px-5"
	>
		<span class="hidden md:inline">
			Grades: numeric or <kbd class="rounded border border-hairline bg-surface px-1 font-mono">FA</kbd> ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Enter</kbd> /
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">↑↓</kbd> move rows ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Esc</kbd> revert cell ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Ctrl+V</kbd> paste from Excel
		</span>
		<span class="md:hidden">
			Enter numeric grades or <kbd class="rounded border border-hairline bg-surface px-1 font-mono">FA</kbd>
		</span>
		<span class="font-mono tabular-nums">
			Showing {filteredStudents.length} of {draftStudents.length} students
		</span>
	</div>
</section>

<style>
	@keyframes ledger-popover-in {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}

	.ledger-popover-print {
		transform-origin: top left;
		animation: ledger-popover-in 160ms var(--ease-crisp) forwards;
	}

	@media (min-width: 640px) {
		.ledger-popover-print {
			transform-origin: top right;
		}
	}

	.ledger-popover-lock {
		transform-origin: top right;
		animation: ledger-popover-in 160ms var(--ease-crisp) forwards;
	}
</style>
