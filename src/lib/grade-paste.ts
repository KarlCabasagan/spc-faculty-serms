import { GRADE_PERIODS, validateGradeValue } from './grades';
import type { GradePeriodKey, RosterStudent } from './types';

export interface GradeCellPatch {
	studentId: string;
	period: GradePeriodKey;
	value: string | undefined;
}

export interface SkippedPasteCell {
	rowOffset: number;
	colOffset: number;
	raw: string;
}

export interface GradePastePlan {
	patches: GradeCellPatch[];
	previousValues: GradeCellPatch[];
	appliedCount: number;
	clearedCount: number;
	appliedRowCount: number;
	appliedColCount: number;
	skippedHeaderRow: boolean;
	skippedInvalid: SkippedPasteCell[];
	skippedLockedCount: number;
	overflowRowCount: number;
	overflowColCount: number;
}

export type PasteSelectionTarget =
	| { type: 'column'; colIdx: number }
	| { type: 'row'; rowIdx: number; studentId: string }
	| { type: 'grid' }
	| null;

export type NormalizedGradeCell =
	| { kind: 'empty' }
	| { kind: 'valid'; value: string }
	| { kind: 'invalid'; raw: string };

const KNOWN_HEADER_LABELS = new Set([
	'prelim',
	'prelims',
	'preliminary',
	'prelim1',
	'midterm',
	'midterms',
	'mid-term',
	'prelim2',
	'prefinal',
	'pre-final',
	'semifinal',
	'semi-final',
	'semi final',
	'semi-finals',
	'semifinals',
	'prelim3',
	'final',
	'finals',
	'prelim4',
	'grade',
	'grades',
	'score',
	'scores',
	'q1',
	'q2',
	'q3',
	'q4',
	'p1',
	'p2',
	'p3',
	'p4',
	'term',
	'period',
	'grading',
	'exam',
	'quiz',
	'rating',
	'average',
	'avg',
	'total',
	'1st',
	'2nd',
	'3rd',
	'4th'
]);

const HTML_ENTITY_MAP: Record<string, string> = {
	nbsp: ' ',
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	'#39': "'"
};

function decodeHtmlEntities(text: string): string {
	return text.replace(/&([a-zA-Z0-9#x]+);/g, (full, entity: string) => {
		const lower = entity.toLowerCase();
		if (lower in HTML_ENTITY_MAP) {
			return HTML_ENTITY_MAP[lower];
		}
		if (lower.startsWith('#x')) {
			const code = Number.parseInt(lower.slice(2), 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : full;
		}
		if (lower.startsWith('#')) {
			const code = Number.parseInt(lower.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : full;
		}
		return full;
	});
}

function parseTsvMatrix(tsv: string): string[][] {
	if (!tsv) return [];

	const rows: string[][] = [];
	let currentRow: string[] = [];
	let currentCell = '';
	let inQuotes = false;

	for (let i = 0; i < tsv.length; i += 1) {
		const ch = tsv[i];

		if (inQuotes) {
			if (ch === '"') {
				if (tsv[i + 1] === '"') {
					currentCell += '"';
					i += 1;
				} else {
					inQuotes = false;
				}
			} else {
				currentCell += ch;
			}
			continue;
		}

		if (ch === '"' && currentCell.length === 0) {
			inQuotes = true;
			continue;
		}

		if (ch === '\t') {
			currentRow.push(currentCell);
			currentCell = '';
			continue;
		}

		if (ch === '\r' || ch === '\n') {
			if (ch === '\r' && tsv[i + 1] === '\n') {
				i += 1;
			}
			currentRow.push(currentCell);
			rows.push(currentRow);
			currentRow = [];
			currentCell = '';
			continue;
		}

		currentCell += ch;
	}

	if (currentRow.length > 0 || currentCell.length > 0) {
		currentRow.push(currentCell);
		rows.push(currentRow);
	}

	return rows;
}

function parseHtmlTableMatrix(html: string): string[][] {
	const tableMatch = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i);
	if (!tableMatch) return [];

	const tableBody = tableMatch[1];
	const rows: string[][] = [];
	const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
	let trMatch: RegExpExecArray | null;

	while ((trMatch = trRegex.exec(tableBody)) !== null) {
		const rowHtml = trMatch[1];
		const cells: string[] = [];
		const cellRegex = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
		let cellMatch: RegExpExecArray | null;

		while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
			const attrs = cellMatch[2] ?? '';
			const innerHtml = cellMatch[3] ?? '';
			const text = decodeHtmlEntities(
				innerHtml.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')
			)
				.replace(/\u00A0/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();

			cells.push(text);

			const colspanMatch = attrs.match(/\bcolspan\s*=\s*["']?(\d+)/i);
			const colspan = colspanMatch ? Number.parseInt(colspanMatch[1], 10) : 1;
			if (Number.isFinite(colspan) && colspan > 1) {
				const extra = Math.min(colspan - 1, 20);
				for (let c = 0; c < extra; c += 1) {
					cells.push('');
				}
			}
		}

		if (cells.length > 0) {
			rows.push(cells);
		}
	}

	return rows;
}

function maxColumnCount(matrix: string[][]): number {
	let max = 0;
	for (const row of matrix) {
		if (row.length > max) max = row.length;
	}
	return max;
}

/**
 * Parses clipboard plain text (TSV) or HTML table markup into a 2D cell matrix.
 * Prefers TSV when tab structure is present; falls back to HTML `<table>` when plain
 * text is empty or flattened without multi-column tab delimiters.
 */
export function parseClipboardMatrix(plainText: string, htmlText = ''): string[][] {
	const plainMatrix = parseTsvMatrix(plainText);
	if (!/<table\b/i.test(htmlText)) {
		return plainMatrix;
	}

	const htmlMatrix = parseHtmlTableMatrix(htmlText);
	if (htmlMatrix.length === 0) {
		return plainMatrix;
	}

	if (plainMatrix.length === 0) {
		return htmlMatrix;
	}

	const plainMaxCols = maxColumnCount(plainMatrix);
	const htmlMaxCols = maxColumnCount(htmlMatrix);
	if (htmlMaxCols > 1 && plainMaxCols <= 1) {
		return htmlMatrix;
	}

	return plainMatrix;
}

/**
 * Normalizes a single pasted spreadsheet cell into an empty, valid <=5-char SERMS grade,
 * or invalid marker without altering unrecognizable codes like INC or N/A.
 */
export function normalizePastedGradeCell(raw: string): NormalizedGradeCell {
	const cleaned = String(raw ?? '')
		.replace(/\u00A0/g, ' ')
		.trim();
	if (cleaned === '') {
		return { kind: 'empty' };
	}

	if (cleaned.toUpperCase() === 'FA') {
		return { kind: 'valid', value: 'FA' };
	}

	const hasPercent = /\s*%$/.test(cleaned);
	const withoutPercent = hasPercent ? cleaned.replace(/\s*%$/, '').trim() : cleaned;
	if (withoutPercent === '') {
		return { kind: 'invalid', raw: cleaned };
	}

	if (!hasPercent || /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(withoutPercent)) {
		const direct = validateGradeValue(withoutPercent);
		if (direct.ok && direct.value !== null) {
			return { kind: 'valid', value: direct.value };
		}
	}

	if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(withoutPercent)) {
		return { kind: 'invalid', raw: cleaned };
	}

	const numeric = Number(withoutPercent);
	if (!Number.isFinite(numeric) || numeric < 0 || numeric >= 1000) {
		return { kind: 'invalid', raw: cleaned };
	}

	const roundedTwo = Math.round((numeric + Number.EPSILON) * 100) / 100;
	if (roundedTwo >= 1000) {
		return { kind: 'invalid', raw: cleaned };
	}

	const twoDecCandidate = Number(roundedTwo.toFixed(2)).toString();
	if (validateGradeValue(twoDecCandidate).ok) {
		return { kind: 'valid', value: twoDecCandidate };
	}

	const roundedOne = Math.round((numeric + Number.EPSILON) * 10) / 10;
	if (roundedOne >= 1000) {
		return { kind: 'invalid', raw: cleaned };
	}

	const oneDecCandidate = Number(roundedOne.toFixed(1)).toString();
	if (validateGradeValue(oneDecCandidate).ok) {
		return { kind: 'valid', value: oneDecCandidate };
	}

	const intCandidate = String(Math.round(numeric));
	if (validateGradeValue(intCandidate).ok) {
		return { kind: 'valid', value: intCandidate };
	}

	return { kind: 'invalid', raw: cleaned };
}

function normalizeHeaderToken(cell: string): string {
	return cell
		.replace(/\u00A0/g, ' ')
		.trim()
		.toLowerCase()
		.replace(/[:*#()]/g, '')
		.replace(/\s+/g, ' ');
}

function isHeaderCellLabel(cell: string): boolean {
	const token = normalizeHeaderToken(cell);
	if (!token) return false;
	if (KNOWN_HEADER_LABELS.has(token)) return true;

	for (const label of KNOWN_HEADER_LABELS) {
		if (
			token.startsWith(`${label} `) ||
			token.endsWith(` ${label}`) ||
			token.startsWith(`${label}-`)
		) {
			return true;
		}
	}

	return false;
}

/**
 * Returns true only when a row's non-empty cells match known grade column headers
 * (never matching student status codes such as INC, DRP, W, N/A, or "-").
 */
export function isLikelyHeaderRow(row: string[]): boolean {
	const nonEmpty = row.map((c) => c.replace(/\u00A0/g, ' ').trim()).filter(Boolean);
	if (nonEmpty.length === 0) return false;
	return nonEmpty.every(isHeaderCellLabel);
}

function rowHasNonEmptyCells(row: string[]): boolean {
	return row.some((cell) => normalizePastedGradeCell(cell).kind !== 'empty');
}

function isCellModified(
	student: RosterStudent,
	period: GradePeriodKey,
	nextValue: string | undefined
): boolean {
	const before = (student[period] ?? '').trim() || undefined;
	const after = (nextValue ?? '').trim() || undefined;
	return before !== after;
}

export function planGradePaste({
	matrix,
	visibleStudents,
	startRow,
	startCol,
	isCellLocked
}: {
	matrix: string[][];
	visibleStudents: RosterStudent[];
	startRow: number;
	startCol: number;
	isCellLocked?: (student: RosterStudent, period: GradePeriodKey) => boolean;
}): GradePastePlan {
	if (matrix.length === 0 || visibleStudents.length === 0) {
		return {
			patches: [],
			previousValues: [],
			appliedCount: 0,
			clearedCount: 0,
			appliedRowCount: 0,
			appliedColCount: 0,
			skippedHeaderRow: false,
			skippedInvalid: [],
			skippedLockedCount: 0,
			overflowRowCount: 0,
			overflowColCount: 0
		};
	}

	const skippedHeaderRow = matrix.length > 1 && isLikelyHeaderRow(matrix[0]);
	const dataRows = skippedHeaderRow ? matrix.slice(1) : matrix;

	const maxRows = Math.max(0, visibleStudents.length - startRow);
	const maxCols = Math.max(0, GRADE_PERIODS.length - startCol);

	const patches: GradeCellPatch[] = [];
	const previousValues: GradeCellPatch[] = [];
	const skippedInvalid: SkippedPasteCell[] = [];
	let skippedLockedCount = 0;
	let clearedCount = 0;
	let appliedRowCount = 0;
	let appliedColCount = 0;
	let overflowRowCount = 0;
	let overflowColCount = 0;

	for (let r = 0; r < dataRows.length; r += 1) {
		const row = dataRows[r] ?? [];
		if (r >= maxRows) {
			if (rowHasNonEmptyCells(row)) {
				overflowRowCount += 1;
			}
			continue;
		}

		const student = visibleStudents[startRow + r];
		if (!student) continue;

		let rowTouched = false;
		for (let c = 0; c < row.length; c += 1) {
			const rawCell = row[c] ?? '';
			const normalized = normalizePastedGradeCell(rawCell);

			if (c >= maxCols) {
				if (normalized.kind !== 'empty') {
					overflowColCount = Math.max(overflowColCount, c - maxCols + 1);
				}
				continue;
			}

			const period = GRADE_PERIODS[startCol + c]?.key;
			if (!period) continue;

			if (isCellLocked?.(student, period)) {
				skippedLockedCount += 1;
				continue;
			}

			if (normalized.kind === 'invalid') {
				skippedInvalid.push({ rowOffset: r, colOffset: c, raw: normalized.raw });
				continue;
			}

			const nextValue = normalized.kind === 'valid' ? normalized.value : undefined;
			if (normalized.kind === 'empty') {
				clearedCount += 1;
			}

			if (isCellModified(student, period, nextValue)) {
				previousValues.push({
					studentId: student.id,
					period,
					value: student[period]
				});
			}

			patches.push({
				studentId: student.id,
				period,
				value: nextValue
			});
			rowTouched = true;
			appliedColCount = Math.max(appliedColCount, c + 1);
		}

		if (rowTouched) {
			appliedRowCount = r + 1;
		}
	}

	return {
		patches,
		previousValues,
		appliedCount: patches.length,
		clearedCount,
		appliedRowCount,
		appliedColCount,
		skippedHeaderRow,
		skippedInvalid,
		skippedLockedCount,
		overflowRowCount,
		overflowColCount
	};
}

export function shouldInterceptCellPaste({
	plainText,
	htmlText,
	hasSelectionTarget,
	inputValue,
	selectionStart,
	selectionEnd
}: {
	plainText: string;
	htmlText: string;
	hasSelectionTarget: boolean;
	inputValue: string;
	selectionStart: number | null;
	selectionEnd: number | null;
}): boolean {
	if (hasSelectionTarget) return true;
	if (/[\t\r\n]/.test(plainText)) return true;
	if (/<table\b/i.test(htmlText)) return true;
	if (inputValue === '') return true;
	if (selectionStart === 0 && selectionEnd === inputValue.length) return true;
	return false;
}
