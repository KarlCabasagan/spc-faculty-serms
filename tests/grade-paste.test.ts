import { describe, expect, it } from 'vitest';
import {
	isLikelyHeaderRow,
	normalizePastedGradeCell,
	parseClipboardMatrix,
	planGradePaste,
	shouldInterceptCellPaste
} from '../src/lib/grade-paste';
import { validateGradeValue } from '../src/lib/grades';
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

describe('parseClipboardMatrix', () => {
	it('parses single-column Excel TSV and strips only one trailing newline', () => {
		expect(parseClipboardMatrix('1.50\r\n1.75\r\n2.00\r\n', '')).toEqual([
			['1.50'],
			['1.75'],
			['2.00']
		]);
	});

	it('preserves an explicit trailing blank row when double newline is present', () => {
		expect(parseClipboardMatrix('1.50\r\n1.75\r\n\r\n', '')).toEqual([
			['1.50'],
			['1.75'],
			['']
		]);
	});

	it('distinguishes single empty Excel cell from truly empty clipboard', () => {
		expect(parseClipboardMatrix('\r\n', '')).toEqual([['']]);
		expect(parseClipboardMatrix('', '')).toEqual([]);
	});

	it('parses single-row TSV across periods', () => {
		expect(parseClipboardMatrix('90\t88\t91\t92\r\n', '')).toEqual([
			['90', '88', '91', '92']
		]);
	});

	it('parses 2D TSV blocks while preserving interior blanks', () => {
		expect(parseClipboardMatrix('90\t\t91\t92\r\n85\t84\t\t89\r\n', '')).toEqual([
			['90', '', '91', '92'],
			['85', '84', '', '89']
		]);
	});

	it('supports RFC-4180 quoted TSV cells with embedded newlines, tabs, and quotes', () => {
		const tsv = '"Semi-\nfinal"\t"Final\t""Grade"""\r\n88\t90\r\n';
		expect(parseClipboardMatrix(tsv, '')).toEqual([
			['Semi-\nfinal', 'Final\t"Grade"'],
			['88', '90']
		]);
	});

	it('falls back to HTML table when plainText is empty or lacks tabs/newlines', () => {
		const html = `
			<table>
				<thead><tr><th>Prelim</th><th>Midterm</th></tr></thead>
				<tbody>
					<tr><td><span>1.25</span></td><td>1.50&nbsp;</td></tr>
					<tr><td colspan="2">2.00</td></tr>
				</tbody>
			</table>
		`;
		expect(parseClipboardMatrix('', html)).toEqual([
			['Prelim', 'Midterm'],
			['1.25', '1.50'],
			['2.00', '']
		]);
		expect(parseClipboardMatrix('Prelim Midterm 1.25 1.50 2.00', html)).toEqual([
			['Prelim', 'Midterm'],
			['1.25', '1.50'],
			['2.00', '']
		]);
	});

	it('prefers TSV plainText over HTML table when plainText has tab structure', () => {
		const html = '<table><tr><td>99</td><td>99</td></tr></table>';
		expect(parseClipboardMatrix('1.25\t1.50\r\n', html)).toEqual([['1.25', '1.50']]);
	});

	it('prefers multi-column HTML table when plainText flattens columns into newlines without tabs, and strips HTML comments', () => {
		const html = `
			<table>
				<tr><th>Prelim<!--comment--></th><th>Midterm</th></tr>
				<tr><td>1.25</td><td><!--hidden-->1.50</td></tr>
			</table>
		`;
		expect(parseClipboardMatrix('Prelim\nMidterm\n1.25\n1.50', html)).toEqual([
			['Prelim', 'Midterm'],
			['1.25', '1.50']
		]);
	});
});

describe('normalizePastedGradeCell', () => {
	it('treats empty, whitespace, and NBSP as empty', () => {
		expect(normalizePastedGradeCell('')).toEqual({ kind: 'empty' });
		expect(normalizePastedGradeCell('   \u00A0  ')).toEqual({ kind: 'empty' });
	});

	it('preserves valid SERMS grade strings verbatim', () => {
		for (const val of ['1.50', '92.50', '88', '100']) {
			const res = normalizePastedGradeCell(val);
			expect(res).toEqual({ kind: 'valid', value: val });
			expect(validateGradeValue(val).ok).toBe(true);
		}
	});

	it('strips percent signs and whitespace around numbers', () => {
		expect(normalizePastedGradeCell('92.5%')).toEqual({ kind: 'valid', value: '92.5' });
		expect(normalizePastedGradeCell('92.50 %')).toEqual({ kind: 'valid', value: '92.50' });
		expect(normalizePastedGradeCell('100.00%')).toEqual({ kind: 'valid', value: '100' });
	});

	it('normalizes 3-digit decimals and extra formula decimals to fit <=5 chars', () => {
		expect(normalizePastedGradeCell('100.00')).toEqual({ kind: 'valid', value: '100' });
		expect(normalizePastedGradeCell('100.50')).toEqual({ kind: 'valid', value: '100.5' });
		expect(normalizePastedGradeCell('100.25')).toEqual({ kind: 'valid', value: '100.3' });
		expect(normalizePastedGradeCell('89.66667')).toEqual({ kind: 'valid', value: '89.67' });
		expect(normalizePastedGradeCell('1.2500')).toEqual({ kind: 'valid', value: '1.25' });
		expect(normalizePastedGradeCell('99.999')).toEqual({ kind: 'valid', value: '100' });
		expect(normalizePastedGradeCell('.75')).toEqual({ kind: 'valid', value: '0.75' });

		for (const raw of ['100.00', '100.50', '100.25', '89.66667', '1.2500', '99.999', '.75']) {
			const res = normalizePastedGradeCell(raw);
			expect(res.kind).toBe('valid');
			if (res.kind === 'valid') {
				expect(validateGradeValue(res.value).ok).toBe(true);
			}
		}
	});

	it('normalizes case-insensitive FA to uppercase FA while still rejecting other status codes', () => {
		expect(normalizePastedGradeCell('FA')).toEqual({ kind: 'valid', value: 'FA' });
		expect(normalizePastedGradeCell('fa')).toEqual({ kind: 'valid', value: 'FA' });
		expect(normalizePastedGradeCell(' Fa ')).toEqual({ kind: 'valid', value: 'FA' });
		expect(normalizePastedGradeCell('FA%')).toEqual({ kind: 'invalid', raw: 'FA%' });
	});

	it('rejects non-numeric status codes, negatives, and out-of-range numbers', () => {
		for (const raw of ['INC', 'N/A', '-', '—', '-1.5', 'Prelim', '2024-0001', '20240001', '1000']) {
			expect(normalizePastedGradeCell(raw)).toEqual({ kind: 'invalid', raw });
		}
	});
});

describe('isLikelyHeaderRow', () => {
	it('recognizes known period/grade headers when followed by more rows', () => {
		expect(isLikelyHeaderRow(['Prelim'])).toBe(true);
		expect(isLikelyHeaderRow(['Prelim', 'Midterm', 'Semi-final', 'Final'])).toBe(true);
		expect(isLikelyHeaderRow(['prelim1', 'prelim2', 'prelim3', 'prelim4'])).toBe(true);
		expect(isLikelyHeaderRow(['Midterm Exam'])).toBe(true);
		expect(isLikelyHeaderRow(['Q1', 'Q2', 'Q3', 'Q4'])).toBe(true);
		expect(isLikelyHeaderRow(['1st Grading', '2nd Grading'])).toBe(true);
	});

	it('never treats student status codes or numeric values as headers', () => {
		expect(isLikelyHeaderRow(['INC'])).toBe(false);
		expect(isLikelyHeaderRow(['N/A', 'DRP'])).toBe(false);
		expect(isLikelyHeaderRow(['-', 'W'])).toBe(false);
		expect(isLikelyHeaderRow(['1.50', '1.75'])).toBe(false);
	});
});

describe('planGradePaste', () => {
	it('skips leading header row on full-column paste and maps 1:1 down the column', () => {
		const plan = planGradePaste({
			matrix: [['Prelim'], ['1.25'], ['1.50'], [''], ['2.00']],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});

		expect(plan.skippedHeaderRow).toBe(true);
		expect(plan.appliedCount).toBe(4);
		expect(plan.clearedCount).toBe(1);
		expect(plan.skippedInvalid).toEqual([]);
		expect(plan.patches).toEqual([
			{ studentId: '2024-0001', period: 'prelim', value: '1.25' },
			{ studentId: '2024-0002', period: 'prelim', value: '1.50' },
			{ studentId: '2024-0003', period: 'prelim', value: undefined },
			{ studentId: '2024-0004', period: 'prelim', value: '2.00' }
		]);
		expect(plan.previousValues).toEqual([
			{ studentId: '2024-0001', period: 'prelim', value: '1.50' },
			{ studentId: '2024-0002', period: 'prelim', value: '2.25' },
			{ studentId: '2024-0004', period: 'prelim', value: '1.25' }
		]);
	});

	it('skips leading header row on full 2D block paste and maps rows x cols', () => {
		const plan = planGradePaste({
			matrix: [
				['Prelim', 'Midterm', 'Semi-final', 'Final'],
				['90%', '100.00', '89.6667', '92.5'],
				['85', '84', '', '88']
			],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});

		expect(plan.skippedHeaderRow).toBe(true);
		expect(plan.appliedRowCount).toBe(2);
		expect(plan.appliedColCount).toBe(4);
		expect(plan.appliedCount).toBe(8);
		expect(plan.clearedCount).toBe(1);
		expect(plan.patches).toEqual([
			{ studentId: '2024-0001', period: 'prelim', value: '90' },
			{ studentId: '2024-0001', period: 'midterm', value: '100' },
			{ studentId: '2024-0001', period: 'prefinal', value: '89.67' },
			{ studentId: '2024-0001', period: 'final', value: '92.5' },
			{ studentId: '2024-0002', period: 'prelim', value: '85' },
			{ studentId: '2024-0002', period: 'midterm', value: '84' },
			{ studentId: '2024-0002', period: 'prefinal', value: undefined },
			{ studentId: '2024-0002', period: 'final', value: '88' }
		]);
	});

	it('never skips row 0 when it starts with student status codes like INC, N/A, DRP', () => {
		const colPlan = planGradePaste({
			matrix: [['INC'], ['1.50'], ['1.75']],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(colPlan.skippedHeaderRow).toBe(false);
		expect(colPlan.patches).toEqual([
			{ studentId: '2024-0002', period: 'prelim', value: '1.50' },
			{ studentId: '2024-0003', period: 'prelim', value: '1.75' }
		]);
		expect(colPlan.skippedInvalid).toEqual([{ rowOffset: 0, colOffset: 0, raw: 'INC' }]);

		const blockPlan = planGradePaste({
			matrix: [
				['N/A', 'DRP'],
				['88', '90']
			],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(blockPlan.skippedHeaderRow).toBe(false);
		expect(blockPlan.patches).toEqual([
			{ studentId: '2024-0002', period: 'prelim', value: '88' },
			{ studentId: '2024-0002', period: 'midterm', value: '90' }
		]);
		expect(blockPlan.skippedInvalid).toEqual([
			{ rowOffset: 0, colOffset: 0, raw: 'N/A' },
			{ rowOffset: 0, colOffset: 1, raw: 'DRP' }
		]);
	});

	it('does not treat a single-row paste of header text as skippedHeaderRow', () => {
		const singleHeader = planGradePaste({
			matrix: [['Prelim']],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(singleHeader.skippedHeaderRow).toBe(false);
		expect(singleHeader.appliedCount).toBe(0);
		expect(singleHeader.skippedInvalid).toEqual([{ rowOffset: 0, colOffset: 0, raw: 'Prelim' }]);

		const singleStatus = planGradePaste({
			matrix: [['INC', 'N/A']],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(singleStatus.skippedHeaderRow).toBe(false);
		expect(singleStatus.appliedCount).toBe(0);
		expect(singleStatus.skippedInvalid).toHaveLength(2);
	});

	it('silently ignores trailing out-of-bounds empty rows/cols from full-sheet copies', () => {
		const trailingEmptyRows = Array.from({ length: 100 }, () => ['']);
		const colPlan = planGradePaste({
			matrix: [['Prelim'], ['1.25'], ['1.50'], ['1.75'], ['2.00'], ...trailingEmptyRows],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(colPlan.appliedCount).toBe(4);
		expect(colPlan.overflowRowCount).toBe(0);
		expect(colPlan.overflowColCount).toBe(0);

		const rowPlan = planGradePaste({
			matrix: [['90', '91', '92', '93', ...Array.from({ length: 20 }, () => '')]],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0
		});
		expect(rowPlan.appliedCount).toBe(4);
		expect(rowPlan.overflowRowCount).toBe(0);
		expect(rowPlan.overflowColCount).toBe(0);
	});

	it('clips non-empty out-of-bounds rows/cols and reports exact overflow counts', () => {
		const plan = planGradePaste({
			matrix: [
				['1.25', '1.50', '1.75'],
				['2.00', '2.25', '2.50'],
				['2.75', '3.00', '1.00'],
				['1.25', '', '1.50']
			],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 1,
			startCol: 2
		});

		expect(plan.appliedRowCount).toBe(3);
		expect(plan.appliedColCount).toBe(2);
		expect(plan.overflowRowCount).toBe(1);
		expect(plan.overflowColCount).toBe(1);
		expect(plan.patches).toEqual([
			{ studentId: '2024-0002', period: 'prefinal', value: '1.25' },
			{ studentId: '2024-0002', period: 'final', value: '1.50' },
			{ studentId: '2024-0003', period: 'prefinal', value: '2.00' },
			{ studentId: '2024-0003', period: 'final', value: '2.25' },
			{ studentId: '2024-0004', period: 'prefinal', value: '2.75' },
			{ studentId: '2024-0004', period: 'final', value: '3.00' }
		]);
		expect(plan.skippedLockedCount).toBe(0);
	});

	it('skips locked cells without patching or reporting them as invalid, and supports FA paste', () => {
		const plan = planGradePaste({
			matrix: [
				['1.25', 'fa', '1.75', '2.00'],
				['INC', '1.50', '2.25', '2.50']
			],
			visibleStudents: SAMPLE_STUDENTS,
			startRow: 0,
			startCol: 0,
			isCellLocked: (student, period) =>
				student.id === '2024-0001' && (period === 'prelim' || period === 'prefinal')
		});

		expect(plan.skippedLockedCount).toBe(2);
		expect(plan.skippedInvalid).toEqual([{ rowOffset: 1, colOffset: 0, raw: 'INC' }]);
		expect(plan.patches).toEqual([
			{ studentId: '2024-0001', period: 'midterm', value: 'FA' },
			{ studentId: '2024-0001', period: 'final', value: '2.00' },
			{ studentId: '2024-0002', period: 'midterm', value: '1.50' },
			{ studentId: '2024-0002', period: 'prefinal', value: '2.25' },
			{ studentId: '2024-0002', period: 'final', value: '2.50' }
		]);
	});
});

describe('shouldInterceptCellPaste', () => {
	it('allows native single-value mid-edit paste inside a non-empty input', () => {
		expect(
			shouldInterceptCellPaste({
				plainText: '25',
				htmlText: '',
				hasSelectionTarget: false,
				inputValue: '1.',
				selectionStart: 2,
				selectionEnd: 2
			})
		).toBe(false);
	});

	it('intercepts multi-cell, trailing-newline Excel, HTML table, targeted, or whole-cell pastes', () => {
		expect(
			shouldInterceptCellPaste({
				plainText: '1.25\r\n',
				htmlText: '',
				hasSelectionTarget: false,
				inputValue: '1.',
				selectionStart: 2,
				selectionEnd: 2
			})
		).toBe(true);

		expect(
			shouldInterceptCellPaste({
				plainText: '90\t91',
				htmlText: '',
				hasSelectionTarget: false,
				inputValue: '85',
				selectionStart: 1,
				selectionEnd: 1
			})
		).toBe(true);

		expect(
			shouldInterceptCellPaste({
				plainText: '90',
				htmlText: '<table><tr><td>90</td></tr></table>',
				hasSelectionTarget: false,
				inputValue: '85',
				selectionStart: 1,
				selectionEnd: 1
			})
		).toBe(true);

		expect(
			shouldInterceptCellPaste({
				plainText: '90%',
				htmlText: '',
				hasSelectionTarget: true,
				inputValue: '85',
				selectionStart: 1,
				selectionEnd: 1
			})
		).toBe(true);

		expect(
			shouldInterceptCellPaste({
				plainText: '90%',
				htmlText: '',
				hasSelectionTarget: false,
				inputValue: '',
				selectionStart: 0,
				selectionEnd: 0
			})
		).toBe(true);

		expect(
			shouldInterceptCellPaste({
				plainText: '90%',
				htmlText: '',
				hasSelectionTarget: false,
				inputValue: '1.50',
				selectionStart: 0,
				selectionEnd: 4
			})
		).toBe(true);
	});
});
