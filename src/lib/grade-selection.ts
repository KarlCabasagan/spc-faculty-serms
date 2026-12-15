import { GRADE_PERIODS } from './grades';
import type { GradeCellPatch } from './grade-paste';
import type { GradePeriodKey, RosterStudent } from './types';

export interface CellCoord {
	rowIdx: number;
	colIdx: number;
}

export type HeaderAnchor =
	| { type: 'row'; rowIdx: number }
	| { type: 'column'; colIdx: number }
	| null;

export interface GridSelectionState {
	cells: ReadonlySet<string>;
	anchor: CellCoord | null;
	focus: CellCoord | null;
	headerAnchor: HeaderAnchor;
}

export type CellLockPredicate = (rowIdx: number, colIdx: number) => boolean;

export interface BulkCellUpdatePlan {
	patches: GradeCellPatch[];
	previousValues: GradeCellPatch[];
	targetCount: number;
	changedCount: number;
	unchangedCount: number;
}

const EMPTY_SELECTION: GridSelectionState = {
	cells: new Set<string>(),
	anchor: null,
	focus: null,
	headerAnchor: null
};

export function cellKey(rowIdx: number, colIdx: number): string {
	return `${rowIdx}:${colIdx}`;
}

export function parseCellKey(key: string): CellCoord | null {
	const sep = key.indexOf(':');
	if (sep <= 0) return null;
	const rowStr = key.slice(0, sep);
	const colStr = key.slice(sep + 1);
	if (!/^\d+$/.test(rowStr) || !/^\d+$/.test(colStr)) return null;
	const rowIdx = Number.parseInt(rowStr, 10);
	const colIdx = Number.parseInt(colStr, 10);
	if (!Number.isInteger(rowIdx) || !Number.isInteger(colIdx) || rowIdx < 0 || colIdx < 0) {
		return null;
	}
	return { rowIdx, colIdx };
}

export function createEmptySelection(): GridSelectionState {
	return {
		cells: new Set<string>(),
		anchor: null,
		focus: null,
		headerAnchor: null
	};
}

export function hasSelection(state: GridSelectionState): boolean {
	return state.cells.size > 0;
}

export function isCellSelected(state: GridSelectionState, rowIdx: number, colIdx: number): boolean {
	return state.cells.has(cellKey(rowIdx, colIdx));
}

function clampIndex(value: number, maxExclusive: number): number {
	if (maxExclusive <= 0) return 0;
	return Math.max(0, Math.min(maxExclusive - 1, value));
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	if (a.size !== b.size) return false;
	for (const item of a) {
		if (!b.has(item)) return false;
	}
	return true;
}

function pluralCell(count: number): string {
	return count === 1 ? 'cell' : 'cells';
}

export function collectRectCells(
	a: CellCoord,
	b: CellCoord,
	rowCount: number,
	colCount: number,
	isLocked?: CellLockPredicate
): Set<string> {
	const result = new Set<string>();
	if (rowCount <= 0 || colCount <= 0) return result;

	const minRow = clampIndex(Math.min(a.rowIdx, b.rowIdx), rowCount);
	const maxRow = clampIndex(Math.max(a.rowIdx, b.rowIdx), rowCount);
	const minCol = clampIndex(Math.min(a.colIdx, b.colIdx), colCount);
	const maxCol = clampIndex(Math.max(a.colIdx, b.colIdx), colCount);

	for (let r = minRow; r <= maxRow; r += 1) {
		for (let c = minCol; c <= maxCol; c += 1) {
			if (isLocked?.(r, c)) continue;
			result.add(cellKey(r, c));
		}
	}
	return result;
}

export function selectCellRect(
	a: CellCoord,
	b: CellCoord,
	rowCount: number,
	colCount: number,
	isLocked?: CellLockPredicate,
	baseCells?: ReadonlySet<string>
): GridSelectionState {
	const nextCells = new Set<string>(baseCells);
	for (const key of collectRectCells(a, b, rowCount, colCount, isLocked)) {
		nextCells.add(key);
	}
	if (nextCells.size === 0) {
		return createEmptySelection();
	}
	return {
		cells: nextCells,
		anchor: {
			rowIdx: clampIndex(a.rowIdx, rowCount),
			colIdx: clampIndex(a.colIdx, colCount)
		},
		focus: {
			rowIdx: clampIndex(b.rowIdx, rowCount),
			colIdx: clampIndex(b.colIdx, colCount)
		},
		headerAnchor: null
	};
}

export function toggleSingleCell(
	state: GridSelectionState,
	coord: CellCoord,
	isLocked?: CellLockPredicate,
	seedCell?: CellCoord | null
): GridSelectionState {
	if (isLocked?.(coord.rowIdx, coord.colIdx)) return state;

	const key = cellKey(coord.rowIdx, coord.colIdx);
	const nextCells = new Set<string>(state.cells);

	if (
		state.cells.size === 0 &&
		seedCell &&
		(seedCell.rowIdx !== coord.rowIdx || seedCell.colIdx !== coord.colIdx) &&
		!isLocked?.(seedCell.rowIdx, seedCell.colIdx)
	) {
		nextCells.add(cellKey(seedCell.rowIdx, seedCell.colIdx));
	}

	if (nextCells.has(key)) {
		nextCells.delete(key);
	} else {
		nextCells.add(key);
	}

	if (nextCells.size === 0) {
		return EMPTY_SELECTION;
	}

	return {
		cells: nextCells,
		anchor: { ...coord },
		focus: { ...coord },
		headerAnchor: null
	};
}

export function selectGridAll(
	state: GridSelectionState,
	rowCount: number,
	colCount: number,
	isLocked?: CellLockPredicate
): GridSelectionState {
	if (rowCount <= 0 || colCount <= 0) return createEmptySelection();
	const allCells = collectRectCells(
		{ rowIdx: 0, colIdx: 0 },
		{ rowIdx: rowCount - 1, colIdx: colCount - 1 },
		rowCount,
		colCount,
		isLocked
	);
	if (allCells.size === 0 || setsEqual(state.cells, allCells)) {
		return createEmptySelection();
	}
	return {
		cells: allCells,
		anchor: { rowIdx: 0, colIdx: 0 },
		focus: { rowIdx: rowCount - 1, colIdx: colCount - 1 },
		headerAnchor: null
	};
}

function selectAxisAction(
	state: GridSelectionState,
	axis: 'row' | 'column',
	index: number,
	rowCount: number,
	colCount: number,
	mode: 'replace' | 'range' | 'toggle',
	isLocked?: CellLockPredicate
): GridSelectionState {
	if (rowCount <= 0 || colCount <= 0) return createEmptySelection();

	const axisRect = (fromIdx: number, toIdx: number): Set<string> =>
		axis === 'column'
			? collectRectCells(
					{ rowIdx: 0, colIdx: fromIdx },
					{ rowIdx: rowCount - 1, colIdx: toIdx },
					rowCount,
					colCount,
					isLocked
				)
			: collectRectCells(
					{ rowIdx: fromIdx, colIdx: 0 },
					{ rowIdx: toIdx, colIdx: colCount - 1 },
					rowCount,
					colCount,
					isLocked
				);

	const axisStart = (idx: number): CellCoord =>
		axis === 'column' ? { rowIdx: 0, colIdx: idx } : { rowIdx: idx, colIdx: 0 };
	const axisEnd = (idx: number): CellCoord =>
		axis === 'column' ? { rowIdx: rowCount - 1, colIdx: idx } : { rowIdx: idx, colIdx: colCount - 1 };

	if (mode === 'replace') {
		const targetCells = axisRect(index, index);
		if (targetCells.size === 0 || setsEqual(state.cells, targetCells)) {
			return createEmptySelection();
		}
		return {
			cells: targetCells,
			anchor: axisStart(index),
			focus: axisEnd(index),
			headerAnchor: axis === 'column' ? { type: 'column', colIdx: index } : { type: 'row', rowIdx: index }
		};
	}

	if (mode === 'range') {
		const anchorIdx =
			axis === 'column'
				? state.headerAnchor?.type === 'column'
					? state.headerAnchor.colIdx
					: (state.anchor?.colIdx ?? index)
				: state.headerAnchor?.type === 'row'
					? state.headerAnchor.rowIdx
					: (state.anchor?.rowIdx ?? index);
		const targetCells = axisRect(anchorIdx, index);
		if (targetCells.size === 0) return createEmptySelection();
		return {
			cells: targetCells,
			anchor: axisStart(anchorIdx),
			focus: axisEnd(index),
			headerAnchor:
				axis === 'column' ? { type: 'column', colIdx: anchorIdx } : { type: 'row', rowIdx: anchorIdx }
		};
	}

	// mode === 'toggle'
	const axisCells = axisRect(index, index);
	if (axisCells.size === 0) return state;

	const allPresent = [...axisCells].every((key) => state.cells.has(key));
	const nextCells = new Set<string>(state.cells);
	if (allPresent) {
		for (const key of axisCells) {
			nextCells.delete(key);
		}
		if (nextCells.size === 0) return createEmptySelection();
		return {
			cells: nextCells,
			anchor: state.anchor,
			focus: state.focus,
			headerAnchor:
				axis === 'column' ? { type: 'column', colIdx: index } : { type: 'row', rowIdx: index }
		};
	}

	for (const key of axisCells) {
		nextCells.add(key);
	}
	return {
		cells: nextCells,
		anchor: axisStart(index),
		focus: axisEnd(index),
		headerAnchor:
			axis === 'column' ? { type: 'column', colIdx: index } : { type: 'row', rowIdx: index }
	};
}

export function selectColumnAction(
	state: GridSelectionState,
	colIdx: number,
	rowCount: number,
	colCount: number,
	mode: 'replace' | 'range' | 'toggle',
	isLocked?: CellLockPredicate
): GridSelectionState {
	return selectAxisAction(state, 'column', colIdx, rowCount, colCount, mode, isLocked);
}

export function selectRowAction(
	state: GridSelectionState,
	rowIdx: number,
	rowCount: number,
	colCount: number,
	mode: 'replace' | 'range' | 'toggle',
	isLocked?: CellLockPredicate
): GridSelectionState {
	return selectAxisAction(state, 'row', rowIdx, rowCount, colCount, mode, isLocked);
}

export function extendSelectionByDelta(
	state: GridSelectionState,
	startCoord: CellCoord,
	dRow: number,
	dCol: number,
	rowCount: number,
	colCount: number,
	isLocked?: CellLockPredicate
): { state: GridSelectionState; focus: CellCoord; collapsedToSingle: boolean } {
	const anchor = state.cells.size > 0 && state.anchor ? state.anchor : startCoord;
	const currentFocus = state.cells.size > 0 && state.focus ? state.focus : startCoord;

	const nextFocus: CellCoord = {
		rowIdx: clampIndex(currentFocus.rowIdx + dRow, rowCount),
		colIdx: clampIndex(currentFocus.colIdx + dCol, colCount)
	};

	if (nextFocus.rowIdx === anchor.rowIdx && nextFocus.colIdx === anchor.colIdx) {
		return {
			state: createEmptySelection(),
			focus: nextFocus,
			collapsedToSingle: true
		};
	}

	return {
		state: selectCellRect(anchor, nextFocus, rowCount, colCount, isLocked),
		focus: nextFocus,
		collapsedToSingle: false
	};
}

export function getSelectionTopLeftAnchor(state: GridSelectionState): CellCoord | null {
	if (state.cells.size === 0) return null;
	let minRow = Number.POSITIVE_INFINITY;
	let minCol = Number.POSITIVE_INFINITY;

	for (const key of state.cells) {
		const coord = parseCellKey(key);
		if (!coord) continue;
		if (coord.rowIdx < minRow) minRow = coord.rowIdx;
		if (coord.colIdx < minCol) minCol = coord.colIdx;
	}

	if (!Number.isFinite(minRow) || !Number.isFinite(minCol)) return null;
	return { rowIdx: minRow, colIdx: minCol };
}

function getAxisSelectionState(
	state: GridSelectionState,
	axis: 'row' | 'column',
	index: number,
	otherCount: number,
	isLocked?: CellLockPredicate
): 'none' | 'partial' | 'all' {
	if (state.cells.size === 0 || otherCount <= 0) return 'none';
	let totalUnlocked = 0;
	let selectedUnlocked = 0;

	for (let i = 0; i < otherCount; i += 1) {
		const rowIdx = axis === 'column' ? i : index;
		const colIdx = axis === 'column' ? index : i;
		if (isLocked?.(rowIdx, colIdx)) continue;
		totalUnlocked += 1;
		if (state.cells.has(cellKey(rowIdx, colIdx))) {
			selectedUnlocked += 1;
		}
	}

	if (totalUnlocked === 0 || selectedUnlocked === 0) return 'none';
	return selectedUnlocked === totalUnlocked ? 'all' : 'partial';
}

export function getColumnSelectionState(
	state: GridSelectionState,
	colIdx: number,
	rowCount: number,
	isLocked?: CellLockPredicate
): 'none' | 'partial' | 'all' {
	return getAxisSelectionState(state, 'column', colIdx, rowCount, isLocked);
}

export function getRowSelectionState(
	state: GridSelectionState,
	rowIdx: number,
	colCount: number,
	isLocked?: CellLockPredicate
): 'none' | 'partial' | 'all' {
	return getAxisSelectionState(state, 'row', rowIdx, colCount, isLocked);
}

export function isFullGridSelected(
	state: GridSelectionState,
	rowCount: number,
	colCount: number,
	isLocked?: CellLockPredicate
): boolean {
	if (state.cells.size === 0 || rowCount <= 0 || colCount <= 0) return false;
	const allCells = collectRectCells(
		{ rowIdx: 0, colIdx: 0 },
		{ rowIdx: rowCount - 1, colIdx: colCount - 1 },
		rowCount,
		colCount,
		isLocked
	);
	return allCells.size > 0 && setsEqual(state.cells, allCells);
}

export function describeSelection(
	state: GridSelectionState,
	visibleStudents: RosterStudent[],
	isLocked?: CellLockPredicate
): string | null {
	const count = state.cells.size;
	const rowCount = visibleStudents.length;
	const colCount = GRADE_PERIODS.length;
	if (count === 0 || rowCount === 0) return null;

	if (isFullGridSelected(state, rowCount, colCount, isLocked)) {
		return `All grades · ${count} ${pluralCell(count)}`;
	}

	// Check if selection consists strictly of full column(s)
	const fullCols: number[] = [];
	let allInFullCols = true;
	for (let c = 0; c < colCount; c += 1) {
		const status = getColumnSelectionState(state, c, rowCount, isLocked);
		if (status === 'all') fullCols.push(c);
		else if (status === 'partial') allInFullCols = false;
	}
	if (allInFullCols && fullCols.length > 0) {
		if (fullCols.length === 1) {
			const label = GRADE_PERIODS[fullCols[0]]?.label ?? 'Column';
			return `${label} · ${count} ${pluralCell(count)}`;
		}
		const contiguous = fullCols.every((col, idx) => idx === 0 || col === fullCols[idx - 1] + 1);
		if (contiguous) {
			const first = GRADE_PERIODS[fullCols[0]]?.label ?? 'Col';
			const last = GRADE_PERIODS[fullCols[fullCols.length - 1]]?.label ?? 'Col';
			return `${first}–${last} · ${count} ${pluralCell(count)}`;
		}
		return `${fullCols.length} columns · ${count} ${pluralCell(count)}`;
	}

	// Check if selection consists strictly of full row(s)
	const fullRows: number[] = [];
	let allInFullRows = true;
	for (let r = 0; r < rowCount; r += 1) {
		const status = getRowSelectionState(state, r, colCount, isLocked);
		if (status === 'all') fullRows.push(r);
		else if (status === 'partial') allInFullRows = false;
	}
	if (allInFullRows && fullRows.length > 0) {
		if (fullRows.length === 1) {
			const r = fullRows[0];
			const student = visibleStudents[r];
			return `Row ${r + 1}${student ? ` (${student.name})` : ''} · ${count} ${pluralCell(count)}`;
		}
		return `${fullRows.length} rows · ${count} ${pluralCell(count)}`;
	}

	// Check if selection matches a contiguous unlocked rectangle
	let minRow = Number.POSITIVE_INFINITY;
	let maxRow = -1;
	let minCol = Number.POSITIVE_INFINITY;
	let maxCol = -1;
	for (const key of state.cells) {
		const coord = parseCellKey(key);
		if (!coord) continue;
		if (coord.rowIdx < minRow) minRow = coord.rowIdx;
		if (coord.rowIdx > maxRow) maxRow = coord.rowIdx;
		if (coord.colIdx < minCol) minCol = coord.colIdx;
		if (coord.colIdx > maxCol) maxCol = coord.colIdx;
	}
	if (maxRow >= minRow && maxCol >= minCol) {
		const expectedRect = collectRectCells(
			{ rowIdx: minRow, colIdx: minCol },
			{ rowIdx: maxRow, colIdx: maxCol },
			rowCount,
			colCount,
			isLocked
		);
		if (setsEqual(state.cells, expectedRect)) {
			const rowSpan = maxRow - minRow + 1;
			const colSpan = maxCol - minCol + 1;
			return `${count} ${pluralCell(count)} (${rowSpan} × ${colSpan})`;
		}
	}

	return `${count} ${pluralCell(count)} selected`;
}

export function planBulkCellUpdate({
	state,
	visibleStudents,
	nextValue,
	isCellLocked
}: {
	state: GridSelectionState;
	visibleStudents: RosterStudent[];
	nextValue: string | undefined;
	isCellLocked?: (student: RosterStudent, period: GradePeriodKey) => boolean;
}): BulkCellUpdatePlan {
	const coords: CellCoord[] = [];
	for (const key of state.cells) {
		const coord = parseCellKey(key);
		if (coord) coords.push(coord);
	}
	coords.sort((a, b) => a.rowIdx - b.rowIdx || a.colIdx - b.colIdx);

	const patches: GradeCellPatch[] = [];
	const previousValues: GradeCellPatch[] = [];
	let targetCount = 0;

	const after = (nextValue ?? '').trim() || undefined;

	for (const { rowIdx, colIdx } of coords) {
		const student = visibleStudents[rowIdx];
		const period = GRADE_PERIODS[colIdx]?.key;
		if (!student || !period) continue;
		if (isCellLocked?.(student, period)) continue;

		targetCount += 1;
		const before = (student[period] ?? '').trim() || undefined;
		if (before !== after) {
			patches.push({
				studentId: student.id,
				period,
				value: after
			});
			previousValues.push({
				studentId: student.id,
				period,
				value: student[period]
			});
		}
	}

	return {
		patches,
		previousValues,
		targetCount,
		changedCount: patches.length,
		unchangedCount: targetCount - patches.length
	};
}
