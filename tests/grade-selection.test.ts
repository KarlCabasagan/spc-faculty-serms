import { describe, expect, it } from 'vitest';
import {
	cellKey,
	collectRectCells,
	createEmptySelection,
	describeSelection,
	extendSelectionByDelta,
	getColumnSelectionState,
	getRowSelectionState,
	getSelectionTopLeftAnchor,
	hasSelection,
	isCellSelected,
	isFullGridSelected,
	parseCellKey,
	planBulkCellUpdate,
	selectCellRect,
	selectColumnAction,
	selectGridAll,
	selectRowAction,
	toggleSingleCell
} from '../src/lib/grade-selection';
import type { RosterStudent } from '../src/lib/types';

const SAMPLE_STUDENTS: RosterStudent[] = [
	{
		id: '2024-0001',
		name: 'Abad, Ana',
		program: 'BSCS',
		year: '2nd Year',
		prelim: '1.50',
		midterm: '1.75',
		prefinal: '2.00',
		final: '1.50'
	},
	{
		id: '2024-0002',
		name: 'Bautista, Carlo',
		program: 'BSCS',
		year: '2nd Year',
		graduating: true,
		prelim: '2.25',
		midterm: undefined,
		prefinal: '2.00',
		final: undefined
	},
	{
		id: '2024-0003',
		name: 'Cruz, Marco',
		program: 'BSIT',
		year: '2nd Year',
		prelim: undefined,
		midterm: '2.50',
		prefinal: undefined,
		final: '2.25'
	},
	{
		id: '2024-0004',
		name: 'Diaz, Sofia',
		program: 'BSIT',
		year: '2nd Year',
		prelim: '1.25',
		midterm: '1.25',
		prefinal: '1.50',
		final: '1.25'
	}
];

describe('grade-selection primitives', () => {
	it('formats and parses cell keys cleanly', () => {
		expect(cellKey(2, 3)).toBe('2:3');
		expect(parseCellKey('2:3')).toEqual({ rowIdx: 2, colIdx: 3 });
		expect(parseCellKey('invalid')).toBeNull();
		expect(parseCellKey('-1:2')).toBeNull();
		expect(parseCellKey('1:abc')).toBeNull();
	});

	it('creates empty selection and checks membership', () => {
		const empty = createEmptySelection();
		expect(hasSelection(empty)).toBe(false);
		expect(isCellSelected(empty, 0, 0)).toBe(false);
		expect(getSelectionTopLeftAnchor(empty)).toBeNull();
	});
});

describe('rectangular cell selection', () => {
	it('collects forward and reversed coordinates clamped to grid bounds and excludes locked cells', () => {
		const isLocked = (rowIdx: number, colIdx: number) => rowIdx === 1 && colIdx === 2;
		const forward = collectRectCells({ rowIdx: 0, colIdx: 1 }, { rowIdx: 2, colIdx: 3 }, 4, 4, isLocked);
		const reversed = collectRectCells({ rowIdx: 2, colIdx: 3 }, { rowIdx: 0, colIdx: 1 }, 4, 4, isLocked);

		expect(forward).toEqual(reversed);
		expect(forward.size).toBe(8);
		expect(forward.has('1:2')).toBe(false);

		const clamped = collectRectCells({ rowIdx: -2, colIdx: -1 }, { rowIdx: 10, colIdx: 10 }, 4, 4);
		expect(clamped.size).toBe(16);
	});

	it('supports unioning a new rectangle onto existing baseCells', () => {
		const base = new Set(['0:0', '3:3']);
		const next = selectCellRect(
			{ rowIdx: 1, colIdx: 1 },
			{ rowIdx: 2, colIdx: 2 },
			4,
			4,
			undefined,
			base
		);
		expect(next.cells.size).toBe(6);
		expect(next.cells.has('0:0')).toBe(true);
		expect(next.cells.has('3:3')).toBe(true);
		expect(next.cells.has('1:1')).toBe(true);
		expect(next.cells.has('2:2')).toBe(true);
		expect(next.anchor).toEqual({ rowIdx: 1, colIdx: 1 });
		expect(next.focus).toEqual({ rowIdx: 2, colIdx: 2 });
		expect(next.headerAnchor).toBeNull();
	});
});

describe('toggleSingleCell', () => {
	it('seeds both seedCell and target coord when starting from empty selection', () => {
		const state = toggleSingleCell(
			createEmptySelection(),
			{ rowIdx: 2, colIdx: 3 },
			undefined,
			{ rowIdx: 0, colIdx: 1 }
		);
		expect([...state.cells].sort()).toEqual(['0:1', '2:3']);
		expect(state.anchor).toEqual({ rowIdx: 2, colIdx: 3 });
		expect(state.focus).toEqual({ rowIdx: 2, colIdx: 3 });
	});

	it('toggles individual cells in and out and collapses to empty when last cell removed', () => {
		let state = toggleSingleCell(createEmptySelection(), { rowIdx: 1, colIdx: 1 });
		expect([...state.cells]).toEqual(['1:1']);

		state = toggleSingleCell(state, { rowIdx: 2, colIdx: 3 });
		expect([...state.cells].sort()).toEqual(['1:1', '2:3']);

		state = toggleSingleCell(state, { rowIdx: 1, colIdx: 1 });
		expect([...state.cells]).toEqual(['2:3']);

		state = toggleSingleCell(state, { rowIdx: 2, colIdx: 3 });
		expect(hasSelection(state)).toBe(false);
	});

	it('ignores locked cells', () => {
		const isLocked = (r: number, c: number) => r === 0 && c === 0;
		const empty = createEmptySelection();
		expect(toggleSingleCell(empty, { rowIdx: 0, colIdx: 0 }, isLocked)).toBe(empty);
	});
});

describe('row, column, and full-grid selection', () => {
	// Graduate school + graduating row lock simulation: cols 0 & 2 locked, row 1 locked
	const gsAndGradLocked = (rowIdx: number, colIdx: number) =>
		rowIdx === 1 || colIdx === 0 || colIdx === 2;

	it('toggles full grid on and off while skipping locked cells', () => {
		const first = selectGridAll(createEmptySelection(), 4, 4, gsAndGradLocked);
		// 3 unlocked rows x 2 unlocked cols = 6 cells
		expect(first.cells.size).toBe(6);
		expect(isFullGridSelected(first, 4, 4, gsAndGradLocked)).toBe(true);
		expect(first.cells.has('1:1')).toBe(false);
		expect(first.cells.has('0:0')).toBe(false);

		const second = selectGridAll(first, 4, 4, gsAndGradLocked);
		expect(hasSelection(second)).toBe(false);
		expect(isFullGridSelected(second, 4, 4, gsAndGradLocked)).toBe(false);
	});

	it('handles column replace, toggle-off, range, and additive toggle', () => {
		// Replace selects col 1
		let state = selectColumnAction(createEmptySelection(), 1, 4, 4, 'replace');
		expect([...state.cells].sort()).toEqual(['0:1', '1:1', '2:1', '3:1']);
		expect(getColumnSelectionState(state, 1, 4)).toBe('all');
		expect(getColumnSelectionState(state, 0, 4)).toBe('none');

		// Re-clicking same column toggles off
		state = selectColumnAction(state, 1, 4, 4, 'replace');
		expect(hasSelection(state)).toBe(false);

		// Range from col 1 to col 3
		state = selectColumnAction(createEmptySelection(), 1, 4, 4, 'replace');
		state = selectColumnAction(state, 3, 4, 4, 'range');
		expect(state.cells.size).toBe(12);
		expect(getColumnSelectionState(state, 1, 4)).toBe('all');
		expect(getColumnSelectionState(state, 2, 4)).toBe('all');
		expect(getColumnSelectionState(state, 3, 4)).toBe('all');

		// Ctrl+Click removes col 2, then adds col 0
		state = selectColumnAction(state, 2, 4, 4, 'toggle');
		expect(getColumnSelectionState(state, 2, 4)).toBe('none');
		expect(state.cells.size).toBe(8);

		state = selectColumnAction(state, 0, 4, 4, 'toggle');
		expect(getColumnSelectionState(state, 0, 4)).toBe('all');
		expect(state.cells.size).toBe(12);
	});

	it('handles row replace, toggle-off, range, and additive toggle with locked cells', () => {
		let state = selectRowAction(createEmptySelection(), 0, 4, 4, 'replace', gsAndGradLocked);
		expect([...state.cells].sort()).toEqual(['0:1', '0:3']);
		expect(getRowSelectionState(state, 0, 4, gsAndGradLocked)).toBe('all');

		// Range row 0..3 skips locked row 1 and locked cols 0,2
		state = selectRowAction(state, 3, 4, 4, 'range', gsAndGradLocked);
		expect(state.cells.size).toBe(6);
		expect(getRowSelectionState(state, 2, 4, gsAndGradLocked)).toBe('all');
		expect(getRowSelectionState(state, 1, 4, gsAndGradLocked)).toBe('none');

		// Toggle row 2 off
		state = selectRowAction(state, 2, 4, 4, 'toggle', gsAndGradLocked);
		expect(getRowSelectionState(state, 2, 4, gsAndGradLocked)).toBe('none');
		expect(state.cells.size).toBe(4);

		// Re-clicking row 0 replace clears since row 0 alone wasn't the exact set, it replaces to row 0
		state = selectRowAction(state, 0, 4, 4, 'replace', gsAndGradLocked);
		expect([...state.cells].sort()).toEqual(['0:1', '0:3']);

		// Clicking row 0 again toggles off
		state = selectRowAction(state, 0, 4, 4, 'replace', gsAndGradLocked);
		expect(hasSelection(state)).toBe(false);
	});

	it('reports partial column/row selection state for sub-selections', () => {
		const rect = selectCellRect({ rowIdx: 0, colIdx: 1 }, { rowIdx: 1, colIdx: 2 }, 4, 4);
		expect(getColumnSelectionState(rect, 1, 4)).toBe('partial');
		expect(getRowSelectionState(rect, 0, 4)).toBe('partial');
		expect(getColumnSelectionState(rect, 0, 4)).toBe('none');
	});
});

describe('extendSelectionByDelta (Shift+Arrow)', () => {
	it('extends across locked Graduate School columns and collapses back to single cell', () => {
		const gsLocked = (_rowIdx: number, colIdx: number) => colIdx === 0 || colIdx === 2;

		// Start at Midterm (0,1), Shift+ArrowRight moves focus to Semi-final (0,2 locked) -> cell set empty/1? Wait: col 1 is selected
		let res = extendSelectionByDelta(
			createEmptySelection(),
			{ rowIdx: 0, colIdx: 1 },
			0,
			1,
			4,
			4,
			gsLocked
		);
		expect(res.collapsedToSingle).toBe(false);
		expect(res.focus).toEqual({ rowIdx: 0, colIdx: 2 });
		expect([...res.state.cells]).toEqual(['0:1']);

		// Another Shift+ArrowRight reaches Final (0,3)
		res = extendSelectionByDelta(res.state, { rowIdx: 0, colIdx: 1 }, 0, 1, 4, 4, gsLocked);
		expect(res.collapsedToSingle).toBe(false);
		expect(res.focus).toEqual({ rowIdx: 0, colIdx: 3 });
		expect([...res.state.cells].sort()).toEqual(['0:1', '0:3']);

		// Shift+ArrowDown includes row 1 cols 1 and 3
		res = extendSelectionByDelta(res.state, { rowIdx: 0, colIdx: 1 }, 1, 0, 4, 4, gsLocked);
		expect([...res.state.cells].sort()).toEqual(['0:1', '0:3', '1:1', '1:3']);

		// Collapse back to anchor (0,1)
		res = extendSelectionByDelta(res.state, { rowIdx: 0, colIdx: 1 }, -1, 0, 4, 4, gsLocked);
		res = extendSelectionByDelta(res.state, { rowIdx: 0, colIdx: 1 }, 0, -1, 4, 4, gsLocked);
		res = extendSelectionByDelta(res.state, { rowIdx: 0, colIdx: 1 }, 0, -1, 4, 4, gsLocked);
		expect(res.collapsedToSingle).toBe(true);
		expect(hasSelection(res.state)).toBe(false);
		expect(res.focus).toEqual({ rowIdx: 0, colIdx: 1 });
	});
});

describe('getSelectionTopLeftAnchor and describeSelection', () => {
	it('computes top-left anchor and describes all selection shapes', () => {
		const fullGrid = selectGridAll(createEmptySelection(), 4, 4);
		expect(getSelectionTopLeftAnchor(fullGrid)).toEqual({ rowIdx: 0, colIdx: 0 });
		expect(describeSelection(fullGrid, SAMPLE_STUDENTS)).toBe('All grades · 16 cells');

		const singleCol = selectColumnAction(createEmptySelection(), 1, 4, 4, 'replace');
		expect(getSelectionTopLeftAnchor(singleCol)).toEqual({ rowIdx: 0, colIdx: 1 });
		expect(describeSelection(singleCol, SAMPLE_STUDENTS)).toBe('Midterm · 4 cells');

		const multiContigCols = selectColumnAction(singleCol, 2, 4, 4, 'range');
		expect(describeSelection(multiContigCols, SAMPLE_STUDENTS)).toBe('Midterm–Semi-final · 8 cells');

		const disjointCols = selectColumnAction(singleCol, 3, 4, 4, 'toggle');
		expect(describeSelection(disjointCols, SAMPLE_STUDENTS)).toBe('2 columns · 8 cells');

		const singleRow = selectRowAction(createEmptySelection(), 1, 4, 4, 'replace');
		expect(getSelectionTopLeftAnchor(singleRow)).toEqual({ rowIdx: 1, colIdx: 0 });
		expect(describeSelection(singleRow, SAMPLE_STUDENTS)).toBe('Row 2 (Bautista, Carlo) · 4 cells');

		const multiRows = selectRowAction(singleRow, 2, 4, 4, 'range');
		expect(describeSelection(multiRows, SAMPLE_STUDENTS)).toBe('2 rows · 8 cells');

		const rect = selectCellRect({ rowIdx: 1, colIdx: 1 }, { rowIdx: 2, colIdx: 2 }, 4, 4);
		expect(getSelectionTopLeftAnchor(rect)).toEqual({ rowIdx: 1, colIdx: 1 });
		expect(describeSelection(rect, SAMPLE_STUDENTS)).toBe('4 cells (2 × 2)');

		const disjoint = toggleSingleCell(
			toggleSingleCell(createEmptySelection(), { rowIdx: 0, colIdx: 0 }),
			{ rowIdx: 3, colIdx: 2 }
		);
		expect(getSelectionTopLeftAnchor(disjoint)).toEqual({ rowIdx: 0, colIdx: 0 });
		expect(describeSelection(disjoint, SAMPLE_STUDENTS)).toBe('2 cells selected');
	});
});

describe('planBulkCellUpdate', () => {
	it('creates sorted patches and previousValues for numeric bulk edit while skipping locked cells', () => {
		const state = selectColumnAction(createEmptySelection(), 0, 4, 4, 'replace');
		const plan = planBulkCellUpdate({
			state,
			visibleStudents: SAMPLE_STUDENTS,
			nextValue: '1.75',
			isCellLocked: (student) => Boolean(student.graduating)
		});

		expect(plan.targetCount).toBe(3);
		expect(plan.changedCount).toBe(3);
		expect(plan.unchangedCount).toBe(0);
		expect(plan.patches).toEqual([
			{ studentId: '2024-0001', period: 'prelim', value: '1.75' },
			{ studentId: '2024-0003', period: 'prelim', value: '1.75' },
			{ studentId: '2024-0004', period: 'prelim', value: '1.75' }
		]);
		expect(plan.previousValues).toEqual([
			{ studentId: '2024-0001', period: 'prelim', value: '1.50' },
			{ studentId: '2024-0003', period: 'prelim', value: undefined },
			{ studentId: '2024-0004', period: 'prelim', value: '1.25' }
		]);
	});

	it('supports bulk FA and bulk clear (undefined) and omits already-matching cells from patches', () => {
		const state = selectRowAction(createEmptySelection(), 1, 4, 4, 'replace');
		const clearPlan = planBulkCellUpdate({
			state,
			visibleStudents: SAMPLE_STUDENTS,
			nextValue: undefined
		});

		// Row 2 has prelim='2.25', midterm=undefined, prefinal='2.00', final=undefined
		expect(clearPlan.targetCount).toBe(4);
		expect(clearPlan.changedCount).toBe(2);
		expect(clearPlan.unchangedCount).toBe(2);
		expect(clearPlan.patches).toEqual([
			{ studentId: '2024-0002', period: 'prelim', value: undefined },
			{ studentId: '2024-0002', period: 'prefinal', value: undefined }
		]);
		expect(clearPlan.previousValues).toEqual([
			{ studentId: '2024-0002', period: 'prelim', value: '2.25' },
			{ studentId: '2024-0002', period: 'prefinal', value: '2.00' }
		]);

		const faPlan = planBulkCellUpdate({
			state,
			visibleStudents: SAMPLE_STUDENTS,
			nextValue: 'FA'
		});
		expect(faPlan.changedCount).toBe(4);
		expect(faPlan.patches.every((p) => p.value === 'FA')).toBe(true);
	});

	it('returns changedCount === 0 when all selected cells already hold the target value', () => {
		const state = selectCellRect({ rowIdx: 3, colIdx: 0 }, { rowIdx: 3, colIdx: 1 }, 4, 4);
		const plan = planBulkCellUpdate({
			state,
			visibleStudents: SAMPLE_STUDENTS,
			nextValue: '1.25'
		});
		expect(plan.targetCount).toBe(2);
		expect(plan.changedCount).toBe(0);
		expect(plan.unchangedCount).toBe(2);
		expect(plan.patches).toEqual([]);
		expect(plan.previousValues).toEqual([]);
	});
});
