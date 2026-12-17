import type {
	AssignedClass,
	GradeSheetMode,
	GradeSheetPayload,
	GradeSheetScope,
	TermInfo
} from './types';

export const SCHOOL_NAME = "St. Peter's College";
export const SCHOOL_ADDRESS = 'Sabayle St, Iligan City, 9200 Lanao del Norte';
export const OFFICE_TITLE = 'OFFICE OF THE REGISTRAR';
export const REPORT_TITLE = 'Report of Grades';
export const DRAFT_COPY_LABEL = 'DRAFT COPY';
export const NOTHING_FOLLOWS_LABEL = '***** NOTHING FOLLOWS *****';
export const CERTIFIED_BY_LABEL = 'ABOVE GRADES CERTIFIED BY:';

// Legal portrait (8.5in x 14.0in) matching template-grades.pdf exactly.
export const PAGE_WIDTH_PT = 612;
export const PAGE_HEIGHT_PT = 1008;
export const ROWS_PER_PAGE = 36;

export const TEMPLATE_LAYOUT = {
	marginLeftPt: 36,
	rightEdgePt: 576.72,
	contentWidthPt: 540.72,
	strokeWidthPt: 0.375,
	seal: {
		xPt: 36.6,
		yPt: 42.24,
		widthPt: 51,
		heightPt: 50.28
	},
	table: {
		topPt: 153,
		headerBottomPt: 183,
		subHeaderRulePt: 168.6,
		rowHeightPt: 15.6,
		firstRowHeightPt: 16.2,
		nameRightPt: 269.16,
		remarksLeftPt: 420.36,
		cumulative: {
			prelimRightPt: 309.12,
			mtermRightPt: 349.08,
			prefinRightPt: 387.24,
			finalRightPt: 420.36
		},
		raw: {
			prelimRightPt: 306.96,
			mtermRightPt: 344.76,
			prefinRightPt: 382.56,
			finalRightPt: 420.36
		}
	},
	footer: {
		topRulePt: 786.24,
		certifiedBaselinePt: 800.76,
		signatoryNameBaselinePt: 832.56,
		signatoryRulePt: 836.88,
		signatoryRoleBaselinePt: 848.88,
		instructorLineLeftPt: 87.84,
		instructorLineRightPt: 257.28,
		deanLineLeftPt: 317.88,
		deanLineRightPt: 487.2,
		printedBaselinePt: 875.16,
		pageNoBaselinePt: 886.92,
		receivedByXPt: 240.12,
		receivedByBaselinePt: 874.44,
		receivedLineLeftPt: 297.24,
		receivedLineRightPt: 399.72,
		dateLineLeftPt: 416.04,
		dateLineRightPt: 471.6,
		receivedRulePt: 880.56,
		receivedLabelBaselinePt: 891.96
	}
} as const;

export interface TemplateDisplayRow {
	rowNumber: number;
	studentId: string;
	studentName: string;
	studentLine: string;
	col1: string;
	col2: string;
	col3: string;
	col4: string;
	remark: string;
}

export interface TemplatePage<T> {
	pageNumber: number;
	totalPages: number;
	rows: T[];
	isLastPage: boolean;
}

const NUMERIC_PATTERN = /^\d+(?:\.\d+)?$/;

export function formatTemplateSemester(term: Pick<TermInfo, 'sem' | 'semester'>): string {
	const code = String(term.sem ?? '').trim().toUpperCase();
	if (code === '1') return '1st Sem';
	if (code === '2') return '2nd Sem';
	if (code === 'S' || code === 'SUMMER') return 'Summer';
	return String(term.semester ?? '').trim() || String(term.sem ?? '').trim();
}

export function formatTemplatePrintedAt(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;

	const pad2 = (n: number) => String(n).padStart(2, '0');
	const month = pad2(date.getMonth() + 1);
	const day = pad2(date.getDate());
	const year = date.getFullYear();
	const rawHour = date.getHours();
	const period = rawHour >= 12 ? 'pm' : 'am';
	const hour12 = rawHour % 12 || 12;
	const minutes = pad2(date.getMinutes());
	const seconds = pad2(date.getSeconds());

	return `${month}/${day}/${year} ${pad2(hour12)}:${minutes}:${seconds} ${period}`;
}

export function formatCumulativeGradeValue(
	value: string | undefined | null,
	decimals: 1 | 2
): string {
	const trimmed = String(value ?? '').trim();
	if (!trimmed) return '';
	if (!NUMERIC_PATTERN.test(trimmed)) return trimmed;

	const numeric = Number(trimmed);
	if (!Number.isFinite(numeric)) return trimmed;

	if (decimals === 2) {
		return numeric.toFixed(2);
	}

	// Preserve non-zero hundredths (e.g. Graduate School raw 1.75) while formatting 2 -> 2.0 / 2.00 -> 2.0.
	if (Math.abs(numeric * 10 - Math.round(numeric * 10)) > 1e-6) {
		return trimmed;
	}
	return numeric.toFixed(1);
}

export function formatTemplateHoursPerWeek(
	activeClass: Pick<AssignedClass, 'hoursPerWeek'>
): string {
	const hours = activeClass.hoursPerWeek;
	if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) {
		return '';
	}
	return String(hours);
}

export function buildTemplateDisplayRows(
	payload: Pick<GradeSheetPayload, 'mode' | 'rows'>
): TemplateDisplayRow[] {
	return payload.rows.map((row, index) => {
		const studentId = String(row.id ?? '').trim();
		const studentName = String(row.name ?? '').trim().toUpperCase();
		const studentLine = [studentId, studentName].filter(Boolean).join(' ');
		const remark = String(row.remark ?? '').trim();

		if (payload.mode === 'cumulative') {
			return {
				rowNumber: index + 1,
				studentId,
				studentName,
				studentLine,
				col1: formatCumulativeGradeValue(row.prelim, 2),
				col2: formatCumulativeGradeValue(row.midterm, 1),
				col3: formatCumulativeGradeValue(row.prefinal, 1),
				col4: formatCumulativeGradeValue(row.finalGrade, 2),
				remark
			};
		}

		return {
			rowNumber: index + 1,
			studentId,
			studentName,
			studentLine,
			col1: String(row.prelim ?? '').trim(),
			col2: String(row.midterm ?? '').trim(),
			col3: String(row.prefinal ?? '').trim(),
			col4: String(row.final ?? '').trim(),
			remark
		};
	});
}

export function paginateTemplateRows<T>(
	rows: T[],
	rowsPerPage = ROWS_PER_PAGE
): TemplatePage<T>[] {
	const safePerPage = Math.max(1, Math.floor(rowsPerPage));
	if (rows.length === 0) {
		return [{ pageNumber: 1, totalPages: 1, rows: [], isLastPage: true }];
	}

	const totalPages = Math.ceil(rows.length / safePerPage);
	const pages: TemplatePage<T>[] = [];
	for (let i = 0; i < totalPages; i += 1) {
		const pageNumber = i + 1;
		pages.push({
			pageNumber,
			totalPages,
			rows: rows.slice(i * safePerPage, (i + 1) * safePerPage),
			isLastPage: pageNumber === totalPages
		});
	}
	return pages;
}

function sanitizeFileSegment(raw: string): string {
	return (
		String(raw ?? '')
			.trim()
			.replace(/[^A-Za-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'NA'
	);
}

export function buildGradeSheetFilename(
	activeClass: Pick<AssignedClass, 'code' | 'section'>,
	term: Pick<TermInfo, 'sy' | 'sem'>,
	ext: 'pdf' | 'xlsx',
	mode?: GradeSheetMode,
	scope?: GradeSheetScope
): string {
	const code = sanitizeFileSegment(activeClass.code);
	const section = sanitizeFileSegment(activeClass.section);
	const sy = sanitizeFileSegment(term.sy);
	const sem = sanitizeFileSegment(term.sem);

	const suffixes: string[] = [];
	if (mode === 'raw') suffixes.push('Raw');
	if (scope === 'graduating') suffixes.push('Graduating');
	const suffixPart = suffixes.length > 0 ? `_${suffixes.join('_')}` : '';

	return `${code}_${section}_AY${sy}_Sem${sem}${suffixPart}_Grades.${ext}`;
}
