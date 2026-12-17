<script lang="ts">
	import {
		AlertCircle,
		AlertTriangle,
		Check,
		ChevronDown,
		ClipboardCheck,
		Clock,
		Download,
		Eraser,
		FileDown,
		FileSpreadsheet,
		FileText,
		GraduationCap,
		LoaderCircle,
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
		normalizePastedGradeCell,
		parseClipboardMatrix,
		planGradePaste,
		shouldInterceptCellPaste,
		type GradeCellPatch
	} from '#lib/grade-paste';
	import {
		cellKey,
		createEmptySelection,
		describeSelection,
		extendSelectionByDelta,
		getColumnSelectionState,
		getRowSelectionState,
		getSelectionTopLeftAnchor,
		hasSelection,
		isCellSelected,
		isFullGridSelected,
		planBulkCellUpdate,
		selectCellRect,
		selectColumnAction,
		selectGridAll,
		selectRowAction,
		toggleSingleCell,
		type CellCoord,
		type GridSelectionState
	} from '#lib/grade-selection';
	import type {
		AssignedClass,
		GradePeriodKey,
		GradeSheetMode,
		GradeSheetScope,
		LockScope,
		RosterStudent
	} from '#lib/types';

	type BatchActionKind = 'paste' | 'bulk-edit' | 'bulk-clear';

	interface PasteFeedback {
		tone: 'saved' | 'dirty' | 'error';
		message: string;
	}

	type DragSession =
		| {
				kind: 'cell';
				start: CellCoord;
				additive: boolean;
				baseCells: Set<string>;
				moved: boolean;
		  }
		| {
				kind: 'row';
				startRow: number;
				additive: boolean;
				baseCells: Set<string>;
				moved: boolean;
		  }
		| {
				kind: 'column';
				startCol: number;
				additive: boolean;
				baseCells: Set<string>;
				moved: boolean;
		  };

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
		onExportPdf,
		onExportExcel,
		exportingFormat = null,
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
		exportingFormat?: 'pdf' | 'xlsx' | null;
		onSearchChange: (value: string) => void;
		onCellChange: (studentId: string, period: GradePeriodKey, value: string) => void;
		onRemarkChange?: (studentId: string, value: string) => void;
		onBatchCellChange: (
			patches: GradeCellPatch[],
			previousValues?: GradeCellPatch[],
			action?: BatchActionKind
		) => void;
		onUndoPaste: () => {
			restoredCount: number;
			restoredKeys: string[];
			action?: BatchActionKind;
		} | null;
		onRevertCell: (studentId: string, period: GradePeriodKey) => void;
		onRevertRemark?: (studentId: string) => void;
		onPrintSheet?: (mode: GradeSheetMode, scope: GradeSheetScope) => void;
		onExportPdf?: (mode?: GradeSheetMode, scope?: GradeSheetScope) => void;
		onExportExcel?: (mode?: GradeSheetMode, scope?: GradeSheetScope) => void;
		onRequestLock?: (scope: LockScope) => void;
	} = $props();

	let tableEl = $state<HTMLTableElement | null>(null);
	let gridRegionEl = $state<HTMLDivElement | null>(null);
	let bulkInputEl = $state<HTMLInputElement | null>(null);
	let toolbarMenusEl = $state<HTMLDivElement | null>(null);
	let openMenu = $state<'print' | 'lock' | null>(null);
	let selection = $state<GridSelectionState>(createEmptySelection());
	let activeCell = $state<CellCoord | null>(null);
	let bulkValue = $state('');
	let bulkError = $state<string | null>(null);
	let isDraggingSelection = $state(false);
	let pasteFeedback = $state<PasteFeedback | null>(null);
	let recentlyPastedKeys = $state<Set<string>>(new Set());
	let dragSession: DragSession | null = null;
	let suppressNextHeaderClick = false;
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
		selection = createEmptySelection();
		activeCell = null;
		bulkValue = '';
		bulkError = null;
		dragSession = null;
		isDraggingSelection = false;
		pasteFeedback = null;
		recentlyPastedKeys = new Set();
		openMenu = null;
	});

	$effect(() => {
		const _query = searchQuery;
		void _query;
		selection = createEmptySelection();
		activeCell = null;
		bulkValue = '';
		bulkError = null;
	});

	$effect(() => {
		return () => {
			if (flashTimer) {
				clearTimeout(flashTimer);
				flashTimer = null;
			}
		};
	});

	function isCellLockedAt(rowIdx: number, colIdx: number): boolean {
		const student = filteredStudents[rowIdx];
		const period = GRADE_PERIODS[colIdx]?.key;
		if (!student || !period) return true;
		return isPeriodLockedForStudent(activeClass, student, period).locked;
	}

	const hasActiveSelection = $derived(hasSelection(selection));
	const selectionSummary = $derived(
		describeSelection(selection, filteredStudents, isCellLockedAt)
	);
	const gridSelected = $derived(
		isFullGridSelected(selection, filteredStudents.length, GRADE_PERIODS.length, isCellLockedAt)
	);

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

	function focusCell(rowIdx: number, colIdx: number, step = 1): boolean {
		if (!tableEl) return false;
		let candidate = rowIdx;
		while (candidate >= 0 && candidate < filteredStudents.length) {
			const nextInput = tableEl.querySelector<HTMLInputElement>(
				`input[data-row-idx="${candidate}"][data-col-idx="${colIdx}"]`
			);
			if (nextInput && !nextInput.disabled) {
				nextInput.focus();
				nextInput.select();
				return true;
			}
			if (step === 0) return false;
			candidate += step;
		}
		return false;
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

	function clearSelection() {
		selection = createEmptySelection();
		bulkValue = '';
		bulkError = null;
	}

	function scrollCellIntoView(rowIdx: number, colIdx: number) {
		const input = tableEl?.querySelector<HTMLInputElement>(
			`input[data-row-idx="${rowIdx}"][data-col-idx="${colIdx}"]`
		);
		input?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	function focusHorizontalCell(rowIdx: number, colIdx: number, step: 1 | -1): boolean {
		if (!tableEl) return false;
		let candidate = colIdx;
		while (candidate >= 0 && candidate < GRADE_PERIODS.length) {
			const nextInput = tableEl.querySelector<HTMLInputElement>(
				`input[data-row-idx="${rowIdx}"][data-col-idx="${candidate}"]`
			);
			if (nextInput && !nextInput.disabled) {
				nextInput.focus();
				nextInput.select();
				return true;
			}
			candidate += step;
		}
		return false;
	}

	function getFocusedGradeCell(): CellCoord | null {
		const activeEl = document.activeElement;
		if (!(activeEl instanceof HTMLInputElement)) return null;
		const r = activeEl.dataset.rowIdx;
		const c = activeEl.dataset.colIdx;
		if (r === undefined || c === undefined) return null;
		const rowIdx = Number.parseInt(r, 10);
		const colIdx = Number.parseInt(c, 10);
		if (!Number.isInteger(rowIdx) || !Number.isInteger(colIdx)) return null;
		return { rowIdx, colIdx };
	}

	function handleCellMousedown(event: MouseEvent, rowIdx: number, colIdx: number) {
		if (event.button !== 0 || activeClass.locked || isCellLockedAt(rowIdx, colIdx)) return;

		if (event.shiftKey) {
			event.preventDefault();
			const anchor = selection.anchor ?? activeCell ?? { rowIdx, colIdx };
			const base = event.ctrlKey || event.metaKey ? selection.cells : undefined;
			selection = selectCellRect(
				anchor,
				{ rowIdx, colIdx },
				filteredStudents.length,
				GRADE_PERIODS.length,
				isCellLockedAt,
				base
			);
			bulkError = null;
			gridRegionEl?.focus({ preventScroll: true });
			return;
		}

		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			const seedCell = getFocusedGradeCell();
			const baseCells = new Set<string>(selection.cells);
			if (
				selection.cells.size === 0 &&
				seedCell &&
				(seedCell.rowIdx !== rowIdx || seedCell.colIdx !== colIdx) &&
				!isCellLockedAt(seedCell.rowIdx, seedCell.colIdx)
			) {
				baseCells.add(cellKey(seedCell.rowIdx, seedCell.colIdx));
			}
			selection = toggleSingleCell(selection, { rowIdx, colIdx }, isCellLockedAt, seedCell);
			dragSession = {
				kind: 'cell',
				start: { rowIdx, colIdx },
				additive: true,
				baseCells,
				moved: false
			};
			bulkError = null;
			gridRegionEl?.focus({ preventScroll: true });
			return;
		}

		dragSession = {
			kind: 'cell',
			start: { rowIdx, colIdx },
			additive: false,
			baseCells: new Set<string>(),
			moved: false
		};
	}

	function handleCellMouseenter(rowIdx: number, colIdx: number) {
		if (!dragSession || dragSession.kind !== 'cell') return;
		if (
			!dragSession.moved &&
			(rowIdx !== dragSession.start.rowIdx || colIdx !== dragSession.start.colIdx)
		) {
			dragSession.moved = true;
			isDraggingSelection = true;
			window.getSelection()?.removeAllRanges();
			gridRegionEl?.focus({ preventScroll: true });
		}
		if (!dragSession.moved) return;

		if (
			!dragSession.additive &&
			rowIdx === dragSession.start.rowIdx &&
			colIdx === dragSession.start.colIdx
		) {
			selection = createEmptySelection();
			return;
		}

		selection = selectCellRect(
			dragSession.start,
			{ rowIdx, colIdx },
			filteredStudents.length,
			GRADE_PERIODS.length,
			isCellLockedAt,
			dragSession.additive ? dragSession.baseCells : undefined
		);
		bulkError = null;
	}

	function handleColumnHeaderMousedown(event: MouseEvent, colIdx: number, locked: boolean) {
		if (event.button !== 0 || locked || filteredStudents.length === 0) return;
		if (event.shiftKey || event.ctrlKey || event.metaKey) {
			event.preventDefault();
		}
		dragSession = {
			kind: 'column',
			startCol: colIdx,
			additive: event.ctrlKey || event.metaKey,
			baseCells: new Set<string>(selection.cells),
			moved: false
		};
	}

	function handleColumnHeaderMouseenter(colIdx: number) {
		if (!dragSession || dragSession.kind !== 'column') return;
		if (!dragSession.moved && colIdx !== dragSession.startCol) {
			dragSession.moved = true;
			isDraggingSelection = true;
			window.getSelection()?.removeAllRanges();
			gridRegionEl?.focus({ preventScroll: true });
		}
		if (!dragSession.moved) return;

		selection = selectCellRect(
			{ rowIdx: 0, colIdx: dragSession.startCol },
			{ rowIdx: filteredStudents.length - 1, colIdx },
			filteredStudents.length,
			GRADE_PERIODS.length,
			isCellLockedAt,
			dragSession.additive ? dragSession.baseCells : undefined
		);
		selection = {
			...selection,
			headerAnchor: { type: 'column', colIdx: dragSession.startCol }
		};
		bulkError = null;
	}

	function handleColumnHeaderClick(event: MouseEvent, colIdx: number, locked: boolean) {
		if (suppressNextHeaderClick) {
			suppressNextHeaderClick = false;
			return;
		}
		if (locked || filteredStudents.length === 0) return;
		const mode = event.shiftKey
			? 'range'
			: event.ctrlKey || event.metaKey
				? 'toggle'
				: 'replace';
		selection = selectColumnAction(
			selection,
			colIdx,
			filteredStudents.length,
			GRADE_PERIODS.length,
			mode,
			isCellLockedAt
		);
		bulkError = null;
		if (hasSelection(selection)) {
			gridRegionEl?.focus({ preventScroll: true });
		}
	}

	function handleRowHeaderMousedown(event: MouseEvent, rowIdx: number, locked: boolean) {
		if (event.button !== 0 || locked || filteredStudents.length === 0) return;
		if (event.shiftKey || event.ctrlKey || event.metaKey) {
			event.preventDefault();
		}
		dragSession = {
			kind: 'row',
			startRow: rowIdx,
			additive: event.ctrlKey || event.metaKey,
			baseCells: new Set<string>(selection.cells),
			moved: false
		};
	}

	function handleRowHeaderMouseenter(rowIdx: number) {
		if (!dragSession || dragSession.kind !== 'row') return;
		if (!dragSession.moved && rowIdx !== dragSession.startRow) {
			dragSession.moved = true;
			isDraggingSelection = true;
			window.getSelection()?.removeAllRanges();
			gridRegionEl?.focus({ preventScroll: true });
		}
		if (!dragSession.moved) return;

		selection = selectCellRect(
			{ rowIdx: dragSession.startRow, colIdx: 0 },
			{ rowIdx, colIdx: GRADE_PERIODS.length - 1 },
			filteredStudents.length,
			GRADE_PERIODS.length,
			isCellLockedAt,
			dragSession.additive ? dragSession.baseCells : undefined
		);
		selection = {
			...selection,
			headerAnchor: { type: 'row', rowIdx: dragSession.startRow }
		};
		bulkError = null;
	}

	function handleRowHeaderClick(event: MouseEvent, rowIdx: number, locked: boolean) {
		if (suppressNextHeaderClick) {
			suppressNextHeaderClick = false;
			return;
		}
		if (locked || filteredStudents.length === 0) return;
		const mode = event.shiftKey
			? 'range'
			: event.ctrlKey || event.metaKey
				? 'toggle'
				: 'replace';
		selection = selectRowAction(
			selection,
			rowIdx,
			filteredStudents.length,
			GRADE_PERIODS.length,
			mode,
			isCellLockedAt
		);
		bulkError = null;
		if (hasSelection(selection)) {
			gridRegionEl?.focus({ preventScroll: true });
		}
	}

	function handleCornerClick() {
		if (filteredStudents.length === 0 || activeClass.locked) return;
		selection = selectGridAll(
			selection,
			filteredStudents.length,
			GRADE_PERIODS.length,
			isCellLockedAt
		);
		bulkError = null;
		if (hasSelection(selection)) {
			gridRegionEl?.focus({ preventScroll: true });
		}
	}

	function handleCellFocus(rowIdx?: number, colIdx?: number) {
		if (rowIdx !== undefined && colIdx !== undefined) {
			activeCell = { rowIdx, colIdx };
		}
		if (hasSelection(selection)) {
			clearSelection();
		}
	}

	function handleBulkInput(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const sanitized = sanitizeGradeInput(input.value);
		if (input.value !== sanitized) {
			input.value = sanitized;
		}
		bulkValue = sanitized;
		bulkError = null;
	}

	function applyBulkValue(rawValue: string, action: BatchActionKind = 'bulk-edit') {
		if (!hasSelection(selection) || filteredStudents.length === 0) return;
		const validation = validateGradeValue(rawValue);
		if (!validation.ok || validation.value === null) {
			bulkError = !validation.ok
				? validation.error
				: 'Enter a numeric grade (e.g. 1.50) or FA.';
			bulkInputEl?.focus();
			return;
		}

		const plan = planBulkCellUpdate({
			state: selection,
			visibleStudents: filteredStudents,
			nextValue: validation.value,
			isCellLocked: (student, period) =>
				isPeriodLockedForStudent(activeClass, student, period).locked
		});

		bulkError = null;
		if (plan.targetCount === 0) {
			pasteFeedback = {
				tone: 'dirty',
				message: 'No editable cells in current selection.'
			};
			return;
		}

		if (plan.changedCount === 0) {
			pasteFeedback = {
				tone: 'dirty',
				message: `Selected ${plan.targetCount === 1 ? 'cell already has' : 'cells already have'} ${validation.value}.`
			};
			gridRegionEl?.focus({ preventScroll: true });
			return;
		}

		const touchedKeys = plan.patches.map((p) => `${p.studentId}::${p.period}`);
		onBatchCellChange(plan.patches, plan.previousValues, action);
		triggerPasteFlash(touchedKeys);
		bulkValue = '';

		const suffix = searchQuery.trim() !== '' ? ' · Filtered view' : '';
		pasteFeedback = {
			tone: 'saved',
			message:
				action === 'paste'
					? `Pasted ${validation.value} into ${plan.changedCount} selected ${plan.changedCount === 1 ? 'cell' : 'cells'}${suffix}.`
					: `Updated ${plan.changedCount} ${plan.changedCount === 1 ? 'cell' : 'cells'} to ${validation.value}${suffix}.`
		};
		gridRegionEl?.focus({ preventScroll: true });
	}

	function clearSelectedCells(action: BatchActionKind = 'bulk-clear') {
		if (!hasSelection(selection) || filteredStudents.length === 0) return;
		const plan = planBulkCellUpdate({
			state: selection,
			visibleStudents: filteredStudents,
			nextValue: undefined,
			isCellLocked: (student, period) =>
				isPeriodLockedForStudent(activeClass, student, period).locked
		});

		bulkError = null;
		if (plan.targetCount === 0) {
			pasteFeedback = {
				tone: 'dirty',
				message: 'No editable cells in current selection.'
			};
			return;
		}

		if (plan.changedCount === 0) {
			pasteFeedback = {
				tone: 'dirty',
				message: `Selected ${plan.targetCount === 1 ? 'cell is' : 'cells are'} already empty.`
			};
			gridRegionEl?.focus({ preventScroll: true });
			return;
		}

		const touchedKeys = plan.patches.map((p) => `${p.studentId}::${p.period}`);
		onBatchCellChange(plan.patches, plan.previousValues, action);
		triggerPasteFlash(touchedKeys);

		const suffix = searchQuery.trim() !== '' ? ' · Filtered view' : '';
		pasteFeedback = {
			tone: 'saved',
			message: `Cleared ${plan.changedCount} ${plan.changedCount === 1 ? 'cell' : 'cells'}${suffix}.`
		};
		gridRegionEl?.focus({ preventScroll: true });
	}

	function handleBulkInputKeydown(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (event.key === 'Enter') {
			event.preventDefault();
			applyBulkValue(bulkValue, 'bulk-edit');
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			clearSelection();
			gridRegionEl?.focus({ preventScroll: true });
		}
	}

	function handleInput(
		event: Event & { currentTarget: HTMLInputElement },
		studentId: string,
		period: GradePeriodKey
	) {
		if (hasSelection(selection)) {
			clearSelection();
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
		if (hasSelection(selection)) {
			clearSelection();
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
				plan.previousValues.length > 0 ? plan.previousValues : undefined,
				'paste'
			);
			triggerPasteFlash(pastedCellKeys);
			clearSelection();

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

		clearSelection();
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
		const hasSelectionTarget = hasSelection(selection);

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
		const targetAnchor = getSelectionTopLeftAnchor(selection);
		const startRow = targetAnchor ? targetAnchor.rowIdx : rowIdx;
		const startCol = targetAnchor ? targetAnchor.colIdx : colIdx;
		applyPasteAtAnchor(plainText, htmlText, startRow, startCol, hasSelectionTarget);
	}

	function handleWindowPaste(event: ClipboardEvent) {
		if (!hasSelection(selection) || loadingRoster || filteredStudents.length === 0) return;
		const target = event.target;
		if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
		if (document.querySelector('[role="dialog"]')) return;

		event.preventDefault();
		const plainText = event.clipboardData?.getData('text/plain') ?? '';
		const htmlText = event.clipboardData?.getData('text/html') ?? '';
		const matrix = parseClipboardMatrix(plainText, htmlText);

		if (matrix.length === 0) {
			pasteFeedback = {
				tone: 'error',
				message: 'Clipboard was empty — nothing pasted.'
			};
			return;
		}

		if (matrix.length === 1 && matrix[0]?.length === 1) {
			const normalized = normalizePastedGradeCell(matrix[0][0]);
			if (normalized.kind === 'valid') {
				applyBulkValue(normalized.value, 'paste');
			} else if (normalized.kind === 'empty') {
				clearSelectedCells('paste');
			} else {
				pasteFeedback = {
					tone: 'error',
					message: `No cells pasted — unrecognizable value "${normalized.raw}" (numeric grades up to 5 chars or FA only).`
				};
			}
			return;
		}

		const anchor = getSelectionTopLeftAnchor(selection);
		if (!anchor) return;
		applyPasteAtAnchor(plainText, htmlText, anchor.rowIdx, anchor.colIdx, true);
	}

	function handleUndo() {
		const result = onUndoPaste();
		if (!result) return;
		triggerPasteFlash(result.restoredKeys);
		const label =
			result.action === 'bulk-clear'
				? 'Undid clear'
				: result.action === 'bulk-edit'
					? 'Undid bulk edit'
					: 'Undid paste';
		pasteFeedback = {
			tone: 'saved',
			message: `${label} — restored ${result.restoredCount} ${result.restoredCount === 1 ? 'cell' : 'cells'}.`
		};
	}

	function handleWindowClick(event: MouseEvent) {
		if (openMenu === null) return;
		const target = event.target as Node | null;
		if (toolbarMenusEl && target && !toolbarMenusEl.contains(target)) {
			openMenu = null;
		}
	}

	function handleWindowMouseup() {
		if (!dragSession) return;
		const session = dragSession;
		dragSession = null;
		isDraggingSelection = false;

		if (session.moved && (session.kind === 'row' || session.kind === 'column')) {
			suppressNextHeaderClick = true;
			queueMicrotask(() => {
				suppressNextHeaderClick = false;
			});
		} else if (
			session.kind === 'cell' &&
			!session.moved &&
			!session.additive &&
			hasSelection(selection)
		) {
			clearSelection();
		}
	}

	function handleWindowBlur() {
		if (!dragSession) return;
		dragSession = null;
		isDraggingSelection = false;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (openMenu !== null) {
				event.preventDefault();
				openMenu = null;
				return;
			}
			if (hasSelection(selection)) {
				if (!document.querySelector('[role="dialog"]')) {
					event.preventDefault();
					clearSelection();
					gridRegionEl?.focus({ preventScroll: true });
				}
				return;
			}
		}

		if (document.querySelector('[role="dialog"]')) return;

		const activeEl = document.activeElement;
		const isUndoKey =
			(event.ctrlKey || event.metaKey) &&
			!event.shiftKey &&
			!event.altKey &&
			event.key.toLowerCase() === 'z';
		if (isUndoKey && canUndoPaste && canShortcutUndo) {
			if (
				activeEl instanceof HTMLInputElement &&
				(activeEl.type === 'search' ||
					activeEl.dataset.remarkRowIdx !== undefined ||
					(activeEl === bulkInputEl && bulkValue.length > 0))
			) {
				return;
			}
			event.preventDefault();
			handleUndo();
			return;
		}

		if (!hasSelection(selection) || loadingRoster || filteredStudents.length === 0) return;

		const isEditingTextInput =
			activeEl instanceof HTMLInputElement ||
			activeEl instanceof HTMLTextAreaElement ||
			activeEl instanceof HTMLSelectElement;
		if (isEditingTextInput) return;

		if (
			(event.key === 'Delete' || event.key === 'Backspace') &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			event.preventDefault();
			clearSelectedCells('bulk-clear');
			return;
		}

		const arrowDelta: Record<string, [number, number]> = {
			ArrowUp: [-1, 0],
			ArrowDown: [1, 0],
			ArrowLeft: [0, -1],
			ArrowRight: [0, 1]
		};
		const delta = arrowDelta[event.key];
		if (delta && !event.ctrlKey && !event.metaKey && !event.altKey) {
			event.preventDefault();
			const [dRow, dCol] = delta;
			if (event.shiftKey) {
				const startCoord = selection.anchor ?? activeCell ?? { rowIdx: 0, colIdx: 0 };
				const res = extendSelectionByDelta(
					selection,
					startCoord,
					dRow,
					dCol,
					filteredStudents.length,
					GRADE_PERIODS.length,
					isCellLockedAt
				);
				if (res.collapsedToSingle) {
					clearSelection();
					focusCell(res.focus.rowIdx, res.focus.colIdx, 0);
				} else {
					selection = res.state;
					bulkError = null;
					scrollCellIntoView(res.focus.rowIdx, res.focus.colIdx);
				}
				return;
			}

			const base = selection.focus ?? selection.anchor ?? { rowIdx: 0, colIdx: 0 };
			clearSelection();
			if (dRow !== 0) {
				const moved = tableEl?.querySelector<HTMLInputElement>(
					`input[data-row-idx="${base.rowIdx + dRow}"][data-col-idx="${base.colIdx}"]`
				);
				if (moved && !moved.disabled) {
					moved.focus();
					moved.select();
				} else {
					focusCell(base.rowIdx + dRow, base.colIdx, dRow) ||
						focusCell(base.rowIdx, base.colIdx, 0);
				}
			} else {
				const moved = focusHorizontalCell(
					base.rowIdx,
					base.colIdx + dCol,
					dCol > 0 ? 1 : -1
				);
				if (!moved) {
					focusCell(base.rowIdx, base.colIdx, 0);
				}
			}
			return;
		}

		if (
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			/^[0-9.fF]$/.test(event.key)
		) {
			bulkValue = '';
			bulkError = null;
			if (bulkInputEl) {
				bulkInputEl.value = '';
				bulkInputEl.focus();
			} else {
				event.preventDefault();
				bulkValue = sanitizeGradeInput(event.key);
			}
		}
	}

	function handleKeydown(
		event: KeyboardEvent & { currentTarget: HTMLInputElement },
		rowIdx: number,
		colIdx: number,
		studentId: string,
		period: GradePeriodKey
	) {
		if (
			event.shiftKey &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			(event.key === 'ArrowUp' ||
				event.key === 'ArrowDown' ||
				event.key === 'ArrowLeft' ||
				event.key === 'ArrowRight')
		) {
			event.preventDefault();
			event.stopPropagation();
			const dRow = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
			const dCol = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
			const res = extendSelectionByDelta(
				selection,
				{ rowIdx, colIdx },
				dRow,
				dCol,
				filteredStudents.length,
				GRADE_PERIODS.length,
				isCellLockedAt
			);
			if (res.collapsedToSingle) {
				clearSelection();
			} else {
				selection = res.state;
				bulkError = null;
				gridRegionEl?.focus({ preventScroll: true });
				scrollCellIntoView(res.focus.rowIdx, res.focus.colIdx);
			}
			return;
		}

		if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const delta = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1;
			focusCell(rowIdx + delta, colIdx, delta);
			return;
		}

		if (event.key === 'Escape') {
			event.preventDefault();
			if (hasSelection(selection)) {
				event.stopPropagation();
				clearSelection();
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

	function triggerExportPdf(mode: GradeSheetMode = 'cumulative', scope: GradeSheetScope = 'all') {
		openMenu = null;
		onExportPdf?.(mode, scope);
	}

	function triggerExportExcel(mode: GradeSheetMode = 'cumulative', scope: GradeSheetScope = 'all') {
		openMenu = null;
		onExportExcel?.(mode, scope);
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
	onmouseup={handleWindowMouseup}
	onblur={handleWindowBlur}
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
						disabled={loadingRoster || exportingFormat !== null}
						class="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink hover:border-ink-muted hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
					>
						{#if exportingFormat !== null}
							<LoaderCircle class="h-3.5 w-3.5 animate-spin text-crimson" strokeWidth={2} />
							<span>Exporting {exportingFormat.toUpperCase()}...</span>
						{:else}
							<Printer class="h-3.5 w-3.5 text-ink-secondary" strokeWidth={2} />
							<span>Print / Export</span>
							<ChevronDown
								class="h-3.5 w-3.5 text-ink-muted transition-transform duration-150 {openMenu ===
								'print'
									? 'rotate-180'
									: ''}"
								strokeWidth={2}
							/>
						{/if}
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
									Report of Grades
								</p>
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

								<div class="my-1.5 border-t border-hairline"></div>

								<p
									class="px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-ink-muted uppercase"
								>
									Direct Export (Same Template)
								</p>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerExportPdf('cumulative', 'all')}
									class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle"
								>
									<FileDown class="h-3.5 w-3.5 shrink-0 text-crimson" strokeWidth={2} />
									<span class="flex-1">Download PDF (.pdf)</span>
								</button>
								<button
									type="button"
									role="menuitem"
									onclick={() => triggerExportExcel('cumulative', 'all')}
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
									Print &amp; exports use saved grades — save unsaved edits first.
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

	{#if hasActiveSelection && selectionSummary && !isDraggingSelection}
		<div
			role="region"
			aria-label="Bulk selection actions"
			class="flex flex-wrap items-center justify-between gap-2.5 border-b border-crimson-border/70 bg-crimson-tint px-4 py-2 text-xs text-crimson sm:px-5"
		>
			<div class="flex flex-wrap items-center gap-2">
				<span class="font-semibold tabular-nums">{selectionSummary}</span>
				{#if searchQuery.trim() !== ''}
					<span
						class="rounded-full border border-crimson-border bg-surface px-2 py-0.5 text-[10px] font-semibold text-crimson"
					>
						Filtered view
					</span>
				{/if}
				{#if bulkError}
					<span class="font-medium text-error-fg" role="alert">{bulkError}</span>
				{/if}
			</div>

			<div class="flex flex-wrap items-center gap-1.5">
				<form
					class="flex items-center gap-1.5"
					onsubmit={(e) => {
						e.preventDefault();
						applyBulkValue(bulkValue, 'bulk-edit');
					}}
				>
					<input
						bind:this={bulkInputEl}
						type="text"
						inputmode="text"
						autocapitalize="characters"
						spellcheck={false}
						maxlength={5}
						value={bulkValue}
						oninput={handleBulkInput}
						onkeydown={handleBulkInputKeydown}
						placeholder="1.50 / FA"
						aria-label="Grade value to apply to selected cells"
						class="h-7 w-24 rounded-md border bg-surface px-2 text-center font-mono text-xs text-ink tabular-nums placeholder:text-ink-muted/75 focus:border-crimson focus:outline-none focus:ring-2 focus:ring-crimson/20 {bulkError
							? 'border-error-fg bg-error-bg text-error-fg'
							: 'border-crimson-border'}"
					/>
					<button
						type="submit"
						disabled={bulkValue.trim() === ''}
						class="btn-press inline-flex h-7 items-center gap-1 rounded-md bg-crimson px-2.5 text-[11px] font-semibold text-white hover:bg-crimson-hover disabled:cursor-not-allowed disabled:opacity-55"
					>
						<Check class="h-3 w-3" strokeWidth={2.2} />
						<span>Apply</span>
					</button>
				</form>

				<button
					type="button"
					onclick={() => applyBulkValue('FA', 'bulk-edit')}
					title="Set all selected cells to FA"
					class="btn-press inline-flex h-7 items-center rounded-md border border-crimson-border bg-surface px-2 font-mono text-[11px] font-semibold text-crimson hover:bg-subtle"
				>
					FA
				</button>

				<button
					type="button"
					onclick={() => clearSelectedCells('bulk-clear')}
					title="Clear all selected cells (Delete / Backspace)"
					class="btn-press inline-flex h-7 items-center gap-1 rounded-md border border-crimson-border bg-surface px-2.5 text-[11px] font-semibold text-crimson hover:border-error-border hover:bg-error-bg hover:text-error-fg"
				>
					<Eraser class="h-3 w-3" strokeWidth={2} />
					<span>Clear cells</span>
				</button>

				<button
					type="button"
					onclick={clearSelection}
					class="btn-press inline-flex h-7 items-center rounded-md border border-crimson-border/80 bg-surface/85 px-2 text-[11px] font-medium text-crimson hover:bg-surface"
				>
					Deselect (Esc)
				</button>
			</div>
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
			<div bind:this={gridRegionEl} tabindex="-1" class="hidden outline-none md:block">
				<table
					bind:this={tableEl}
					class="w-full min-w-[880px] border-collapse text-left {isDraggingSelection
						? 'select-none'
						: ''}"
				>
					<thead class="sticky top-0 z-10 border-b border-border-strong bg-subtle">
						<tr class="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
							<th scope="col" class="w-12 p-0 text-center">
								<button
									type="button"
									disabled={Boolean(activeClass.locked)}
									onclick={handleCornerClick}
									aria-pressed={gridSelected}
									aria-label="Select all visible editable grade cells"
									title={activeClass.locked
										? 'Section is locked'
										: 'Select all visible grade cells to edit, clear, or paste'}
									class="flex h-full w-full select-none items-center justify-center px-3 py-2.5 transition-colors enabled:hover:bg-crimson-tint/60 enabled:hover:text-crimson disabled:cursor-not-allowed disabled:opacity-60 {gridSelected
										? 'border-b-2 border-b-crimson bg-crimson-tint text-crimson'
										: ''}"
								>
									#
								</button>
							</th>
							<th scope="col" class="min-w-[230px] px-4 py-2.5">Student</th>
							{#each GRADE_PERIODS as period, colIdx (period.key)}
								{@const colState = getColumnSelectionState(
									selection,
									colIdx,
									filteredStudents.length,
									isCellLockedAt
								)}
								{@const colLock = getColumnHeaderLock(period.key)}
								<th
									scope="col"
									class="w-24 p-0 text-center"
									onmouseenter={() => handleColumnHeaderMouseenter(colIdx)}
								>
									<button
										type="button"
										disabled={colLock.locked}
										onmousedown={(e) => handleColumnHeaderMousedown(e, colIdx, colLock.locked)}
										onclick={(e) => handleColumnHeaderClick(e, colIdx, colLock.locked)}
										aria-pressed={colState === 'all'}
										aria-label={colLock.locked
											? `${period.label} column locked`
											: `Select ${period.label} column (drag or Shift+Click for range, Ctrl+Click to toggle)`}
										title={colLock.locked
											? colLock.reason
											: `Select ${period.label} column — drag or Shift+Click for range, Ctrl+Click to toggle`}
										class="flex h-full w-full select-none items-center justify-center gap-1 px-2 py-2.5 uppercase transition-colors enabled:hover:bg-crimson-tint/60 enabled:hover:text-crimson disabled:cursor-not-allowed disabled:text-ink-muted {colState ===
										'all'
											? 'border-b-2 border-b-crimson bg-crimson-tint font-bold text-crimson'
											: colState === 'partial'
												? 'bg-crimson-tint/45 text-crimson'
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
							{@const rowState = getRowSelectionState(
								selection,
								rowIdx,
								GRADE_PERIODS.length,
								isCellLockedAt
							)}
							<tr
								class={rowHasDirty
									? 'bg-dirty-bg/20'
									: rowLock.locked
										? 'bg-subtle/40'
										: 'hover:bg-subtle/40'}
							>
								<td
									class="px-2 py-2 text-center"
									onmouseenter={() => handleRowHeaderMouseenter(rowIdx)}
								>
									<button
										type="button"
										disabled={rowLock.locked}
										onmousedown={(e) => handleRowHeaderMousedown(e, rowIdx, rowLock.locked)}
										onclick={(e) => handleRowHeaderClick(e, rowIdx, rowLock.locked)}
										aria-pressed={rowState === 'all'}
										aria-label={rowLock.locked
											? `Row ${rowIdx + 1} (${student.name}) locked`
											: `Select row ${rowIdx + 1} (${student.name}) grades (drag or Shift+Click for range, Ctrl+Click to toggle)`}
										title={rowLock.locked
											? rowLock.reason
											: `Select Row ${rowIdx + 1} grades — drag or Shift+Click for range, Ctrl+Click to toggle`}
										class="btn-press inline-flex h-7 min-w-7 select-none items-center justify-center rounded px-1.5 font-mono text-xs tabular-nums transition-colors enabled:hover:bg-crimson-tint enabled:hover:text-crimson disabled:cursor-not-allowed disabled:opacity-65 {rowState ===
										'all'
											? 'border border-crimson-border bg-crimson-tint font-semibold text-crimson'
											: rowState === 'partial'
												? 'bg-crimson-tint/55 font-medium text-crimson'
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
									{@const selected = !cellLock.locked && isCellSelected(selection, rowIdx, colIdx)}
									{@const isSelectionFocus =
										selected &&
										selection.focus?.rowIdx === rowIdx &&
										selection.focus?.colIdx === colIdx}
									{@const flashed = recentlyPastedKeys.has(`${student.id}::${period.key}`)}
									<td
										class="px-1.5 py-2 text-center {selected ? 'bg-crimson-tint/70' : ''}"
										onmousedown={(e) => handleCellMousedown(e, rowIdx, colIdx)}
										onmouseenter={() => handleCellMouseenter(rowIdx, colIdx)}
									>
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
											onfocus={() => handleCellFocus(rowIdx, colIdx)}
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
														: 'border-border-strong bg-surface text-ink hover:border-ink-muted'} {selected &&
											!invalid
												? isSelectionFocus
													? 'border-crimson ring-2 ring-crimson/45'
													: 'border-crimson/70 ring-1 ring-crimson/35'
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
										onfocus={() => handleCellFocus()}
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
			Drag / <kbd class="rounded border border-hairline bg-surface px-1 font-mono">Shift</kbd> /
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Ctrl</kbd>+Click select ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Del</kbd> clear ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Esc</kbd> revert/deselect ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Ctrl+V</kbd> paste ·
			<kbd class="rounded border border-hairline bg-surface px-1 font-mono">Ctrl+Z</kbd> undo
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
