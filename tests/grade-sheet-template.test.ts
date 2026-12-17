import { describe, expect, it } from 'vitest';
import {
	buildGradeSheetFilename,
	buildTemplateDisplayRows,
	formatCumulativeGradeValue,
	formatTemplateHoursPerWeek,
	formatTemplatePrintedAt,
	formatTemplateSemester,
	NOTHING_FOLLOWS_LABEL,
	OFFICE_TITLE,
	PAGE_HEIGHT_PT,
	PAGE_WIDTH_PT,
	paginateTemplateRows,
	REPORT_TITLE,
	ROWS_PER_PAGE,
	SCHOOL_ADDRESS,
	SCHOOL_NAME
} from '../src/lib/grade-sheet-template';
import { getSpcSealJpegBytes, SPC_SEAL_HEIGHT_PX, SPC_SEAL_WIDTH_PX } from '../src/lib/spc-seal-jpeg';
import type { GradeSheetRow } from '../src/lib/types';

describe('grade-sheet-template', () => {
	it('exports exact template-grades.pdf constants and Legal page dimensions', () => {
		expect(SCHOOL_NAME).toBe("St. Peter's College");
		expect(SCHOOL_ADDRESS).toBe('Sabayle St, Iligan City, 9200 Lanao del Norte');
		expect(OFFICE_TITLE).toBe('OFFICE OF THE REGISTRAR');
		expect(REPORT_TITLE).toBe('Report of Grades');
		expect(NOTHING_FOLLOWS_LABEL).toBe('***** NOTHING FOLLOWS *****');
		expect(PAGE_WIDTH_PT).toBe(612);
		expect(PAGE_HEIGHT_PT).toBe(1008);
		expect(ROWS_PER_PAGE).toBe(36);
	});

	it('formats short semester labels matching template-grades.pdf', () => {
		expect(formatTemplateSemester({ sem: '1', semester: 'First Semester' })).toBe('1st Sem');
		expect(formatTemplateSemester({ sem: '2', semester: 'Second Semester' })).toBe('2nd Sem');
		expect(formatTemplateSemester({ sem: 'S', semester: 'Summer' })).toBe('Summer');
		expect(formatTemplateSemester({ sem: '3', semester: 'Third Term' })).toBe('Third Term');
	});

	it('formats Date/Time Printed as MM/DD/YYYY hh:mm:ss am/pm', () => {
		const afternoon = new Date(2026, 11, 17, 17, 42, 45);
		expect(formatTemplatePrintedAt(afternoon.toISOString())).toBe('12/17/2026 05:42:45 pm');

		const midnight = new Date(2026, 0, 5, 0, 7, 9);
		expect(formatTemplatePrintedAt(midnight.toISOString())).toBe('01/05/2026 12:07:09 am');

		const noon = new Date(2026, 5, 1, 12, 0, 0);
		expect(formatTemplatePrintedAt(noon.toISOString())).toBe('06/01/2026 12:00:00 pm');

		expect(formatTemplatePrintedAt('not-a-date')).toBe('not-a-date');
	});

	it('formats cumulative grade decimals (2 for Prelim/Final, 1 for MTerm/PreFin) while preserving non-numeric codes', () => {
		expect(formatCumulativeGradeValue('1.7', 2)).toBe('1.70');
		expect(formatCumulativeGradeValue('1.75', 2)).toBe('1.75');
		expect(formatCumulativeGradeValue('2', 1)).toBe('2.0');
		expect(formatCumulativeGradeValue('2.00', 1)).toBe('2.0');
		expect(formatCumulativeGradeValue('1.75', 1)).toBe('1.75');
		expect(formatCumulativeGradeValue('FA', 2)).toBe('FA');
		expect(formatCumulativeGradeValue('W', 2)).toBe('W');
		expect(formatCumulativeGradeValue('', 2)).toBe('');
		expect(formatCumulativeGradeValue(undefined, 1)).toBe('');
	});

	it('formats HOURS/WEEK cleanly when positive and blank when unset', () => {
		expect(formatTemplateHoursPerWeek({ hoursPerWeek: 3 })).toBe('3');
		expect(formatTemplateHoursPerWeek({ hoursPerWeek: 5 })).toBe('5');
		expect(formatTemplateHoursPerWeek({ hoursPerWeek: 0 })).toBe('');
		expect(formatTemplateHoursPerWeek({})).toBe('');
	});

	it('normalizes cumulative and raw display rows with uppercase student names', () => {
		const rows: GradeSheetRow[] = [
			{
				id: '2023-00010',
				name: 'Balaba, Hermie Jay J.',
				graduating: false,
				prelim: '1.7',
				midterm: '2',
				prefinal: '2.0',
				final: '1.3',
				finalGrade: '1.5',
				remark: ''
			},
			{
				id: '2023-01127',
				name: 'Yañez, Harlyn Mae T.',
				graduating: true,
				prelim: '1.10',
				midterm: 'FA',
				prefinal: 'FA',
				final: 'FA',
				finalGrade: 'FA',
				remark: 'Excessive Absences'
			}
		];

		const cumRows = buildTemplateDisplayRows({ mode: 'cumulative', rows });
		expect(cumRows[0]).toEqual({
			rowNumber: 1,
			studentId: '2023-00010',
			studentName: 'BALABA, HERMIE JAY J.',
			studentLine: '2023-00010 BALABA, HERMIE JAY J.',
			col1: '1.70',
			col2: '2.0',
			col3: '2.0',
			col4: '1.50',
			remark: ''
		});
		expect(cumRows[1].studentName).toBe('YAÑEZ, HARLYN MAE T.');
		expect(cumRows[1].col4).toBe('FA');

		const rawRows = buildTemplateDisplayRows({ mode: 'raw', rows });
		expect(rawRows[0]).toMatchObject({
			col1: '1.7',
			col2: '2',
			col3: '2.0',
			col4: '1.3'
		});
	});

	it('paginates rosters into Legal pages with at least one page for empty sections', () => {
		expect(paginateTemplateRows([], 36)).toEqual([
			{ pageNumber: 1, totalPages: 1, rows: [], isLastPage: true }
		]);

		const items = Array.from({ length: 40 }, (_, i) => i + 1);
		const pages = paginateTemplateRows(items, 36);
		expect(pages).toHaveLength(2);
		expect(pages[0]).toEqual({
			pageNumber: 1,
			totalPages: 2,
			rows: items.slice(0, 36),
			isLastPage: false
		});
		expect(pages[1]).toEqual({
			pageNumber: 2,
			totalPages: 2,
			rows: items.slice(36),
			isLastPage: true
		});
	});

	it('builds safe filenames for PDF and Excel exports', () => {
		const cls = { code: 'FAM101', section: '80105' };
		const term = { sy: '2026-2027', sem: '1' };
		expect(buildGradeSheetFilename(cls, term, 'pdf')).toBe('FAM101_80105_AY2026-2027_Sem1_Grades.pdf');
		expect(buildGradeSheetFilename(cls, term, 'xlsx', 'raw', 'graduating')).toBe(
			'FAM101_80105_AY2026-2027_Sem1_Raw_Graduating_Grades.xlsx'
		);
	});

	it('exposes the lossless baseline RGB 68x67 SPC seal JPEG bytes', () => {
		const bytes = getSpcSealJpegBytes();
		expect(SPC_SEAL_WIDTH_PX).toBe(68);
		expect(SPC_SEAL_HEIGHT_PX).toBe(67);
		expect(bytes).toBeInstanceOf(Uint8Array);
		expect(bytes.length).toBeGreaterThan(2500);
		expect(bytes[0]).toBe(0xff);
		expect(bytes[1]).toBe(0xd8);
		expect(bytes[bytes.length - 2]).toBe(0xff);
		expect(bytes[bytes.length - 1]).toBe(0xd9);
	});
});
