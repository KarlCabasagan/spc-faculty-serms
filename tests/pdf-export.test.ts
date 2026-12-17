import { describe, expect, it } from 'vitest';
import { buildGradeSheetPdf, buildPdfFilename } from '../src/lib/pdf-export';
import type { GradeSheetPayload } from '../src/lib/types';

function makePayload(overrides: Partial<GradeSheetPayload> = {}): GradeSheetPayload {
	return {
		mode: 'cumulative',
		scope: 'all',
		isDraft: true,
		printedAt: new Date(2026, 11, 17, 17, 42, 45).toISOString(),
		schoolName: "St. Peter's College",
		schoolAddress: 'Sabayle St, Iligan City, 9200 Lanao del Norte',
		activeClass: {
			code: 'FAM101',
			displayCode: 'FAM101',
			title: 'Fundamentals of Analytics Modeling',
			section: '80105',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'MWF · 09:00 AM - 10:00 AM',
			room: 'CCS-201',
			capacity: 40,
			enrolled: 2,
			gradedComplete: 2,
			deanName: 'Mellanie S. Gambe, MSIT'
		},
		term: {
			sy: '2026-2027',
			sem: '1',
			semester: 'First Semester',
			label: 'First Semester · AY 2026-2027'
		},
		faculty: {
			id: 'EMP-1001',
			name: 'John Karl Harley A. Cabasagan',
			department: 'College of Computer Studies',
			username: 'jkcabasagan'
		},
		rows: [
			{
				id: '2023-00010',
				name: 'BALABA, HERMIE JAY J.',
				graduating: false,
				prelim: '1.70',
				midterm: '2.0',
				prefinal: '2.0',
				final: '1.30',
				finalGrade: '1.50',
				remark: ''
			},
			{
				id: '2023-01127',
				name: 'YAÑEZ, HARLYN MAE T.',
				graduating: true,
				prelim: '1.1',
				midterm: '1.0',
				prefinal: '1.5',
				final: '1.10',
				finalGrade: '1.2',
				remark: 'Passed (Honors)'
			}
		],
		...overrides
	};
}

describe('pdf-export', () => {
	it('builds safe PDF filenames for cumulative, raw, and graduating sheets', () => {
		const cls = { code: 'FAM101', section: '80105' };
		const term = { sy: '2026-2027', sem: '1' };
		expect(buildPdfFilename(cls, term, 'cumulative', 'all')).toBe(
			'FAM101_80105_AY2026-2027_Sem1_Grades.pdf'
		);
		expect(buildPdfFilename(cls, term, 'raw', 'graduating')).toBe(
			'FAM101_80105_AY2026-2027_Sem1_Raw_Graduating_Grades.pdf'
		);
	});

	it('generates a valid Legal portrait PDF matching template-grades.pdf with embedded JPEG seal and WinAnsi Ñ', () => {
		const bytes = buildGradeSheetPdf(makePayload());
		expect(bytes).toBeInstanceOf(Uint8Array);
		const text = new TextDecoder('latin1').decode(bytes);

		expect(text.startsWith('%PDF-1.4\n')).toBe(true);
		expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
		expect(text).toContain('/MediaBox [0 0 612 1008]');
		expect(text).toContain('/Subtype /Image');
		expect(text).toContain('/Filter /DCTDecode');
		expect(text).toContain('/Width 68');
		expect(text).toContain('/Height 67');
		expect(text).toContain('/Encoding /WinAnsiEncoding');

		// Exact header, metadata, table, NOTHING FOLLOWS, and footer text
		expect(text).toContain("(St. Peter's College)");
		expect(text).toContain('(Sabayle St, Iligan City, 9200 Lanao del Norte)');
		expect(text).toContain('(Report of Grades)');
		expect(text).toContain('(Semester :)');
		expect(text).toContain('(1st Sem)');
		expect(text).toContain('(School Year:)');
		expect(text).toContain('(2026-2027)');
		expect(text).toContain('(DRAFT COPY)');
		expect(text).toContain('(OFFICE OF THE REGISTRAR)');
		expect(text).toContain('(COURSE NO.:)');
		expect(text).toContain('(FAM101)');
		expect(text).toContain('(DESCRIPTIVE TITLE:)');
		expect(text).toContain('(Fundamentals of Analytics Modeling)');
		expect(text).toContain('(SECTION:)');
		expect(text).toContain('(80105)');
		expect(text).toContain('(CREDIT UNITS:)');
		expect(text).toContain('(HOURS/WEEK:)');
		expect(text).toContain('(CUMULATIVE GRADE)');
		expect(text).toContain('(Name of Student)');
		expect(text).toContain('(Remarks)');
		expect(text).toContain('(2023-00010 BALABA, HERMIE JAY J.)');
		// Ñ encoded cleanly as WinAnsi octal \321 and parentheses escaped in remarks
		expect(text).toContain('(2023-01127 YA\\321EZ, HARLYN MAE T.)');
		expect(text).toContain('(Passed \\(Honors\\))');
		expect(text).toContain('(1.70)');
		expect(text).toContain('(1.20)');
		expect(text).toContain('(***** NOTHING FOLLOWS *****)');
		expect(text).toContain('(ABOVE GRADES CERTIFIED BY:)');
		expect(text).toContain('(JOHN KARL HARLEY A. CABASAGAN)');
		expect(text).toContain('(MELLANIE S. GAMBE, MSIT)');
		expect(text).toContain('(INSTRUCTOR)');
		expect(text).toContain('(DEAN)');
		expect(text).toContain('(Date/Time Printed)');
		expect(text).toContain('(12/17/2026 05:42:45 pm)');
		expect(text).toContain('(Page No. : 1)');
		expect(text).toContain("(Registrar's Staff)");
	});

	it('omits DRAFT COPY on official locked sheets and supports Raw Score headers', () => {
		const bytes = buildGradeSheetPdf(
			makePayload({
				mode: 'raw',
				isDraft: false
			})
		);
		const text = new TextDecoder('latin1').decode(bytes);
		expect(text).not.toContain('(DRAFT COPY)');
		expect(text).toContain('(INSTRUCTOR RAW GRADE)');
		expect(text).toContain('(Final)');
		expect(text).toContain('(1.30)');
	});

	it('paginates >36 students across multiple Legal pages with per-page numbering and NOTHING FOLLOWS only on the final page', () => {
		const manyRows = Array.from({ length: 42 }, (_, idx) => ({
			id: `2024-${String(idx + 1).padStart(5, '0')}`,
			name: `STUDENT, NUMBER ${idx + 1}`,
			graduating: false,
			prelim: '1.50',
			midterm: '1.5',
			prefinal: '1.5',
			final: '1.50',
			finalGrade: '1.50',
			remark: ''
		}));

		const bytes = buildGradeSheetPdf(makePayload({ rows: manyRows }));
		const text = new TextDecoder('latin1').decode(bytes);

		expect(text).toContain('/Count 2');
		expect(text).toContain('(Page No. : 1)');
		expect(text).toContain('(Page No. : 2)');
		const nothingFollowsMatches = text.match(/\(\*{5} NOTHING FOLLOWS \*{5}\)/g) ?? [];
		expect(nothingFollowsMatches).toHaveLength(1);
	});
});
