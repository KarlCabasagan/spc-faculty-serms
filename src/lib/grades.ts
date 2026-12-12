import type {
	DirtyStudentRow,
	GradeCellDiff,
	GradePeriodKey,
	RosterStudent
} from './types';

export const GRADE_PERIODS: ReadonlyArray<{ key: GradePeriodKey; column: string; label: string }> = [
	{ key: 'prelim', column: 'prelim1', label: 'Prelim' },
	{ key: 'midterm', column: 'prelim2', label: 'Midterm' },
	{ key: 'prefinal', column: 'prelim3', label: 'Semi-final' },
	{ key: 'final', column: 'prelim4', label: 'Final' }
];

const GRADE_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
const MINOR_WORDS = new Set(['of', 'and', 'the', 'in', 'for', 'on', 'at', 'to']);

export type GradeValidationResult =
	| { ok: true; value: string | null }
	| { ok: false; error: string };

export function sanitizeGradeInput(raw: string): string {
	let out = '';
	let hasDot = false;
	for (const ch of String(raw ?? '')) {
		if (ch >= '0' && ch <= '9') {
			out += ch;
		} else if (ch === '.' && !hasDot) {
			out += '.';
			hasDot = true;
		}
		if (out.length === 5) break;
	}
	return out;
}

export function validateGradeValue(raw: unknown): GradeValidationResult {
	if (raw === null || raw === undefined) {
		return { ok: true, value: null };
	}
	const trimmed = String(raw).trim();
	if (trimmed === '') {
		return { ok: true, value: null };
	}
	if (trimmed.length > 5 || !GRADE_PATTERN.test(trimmed)) {
		return {
			ok: false,
			error: `Invalid grade "${trimmed}". Enter digits only (up to 5 chars, e.g. 1.25 or 92.5).`
		};
	}
	return { ok: true, value: trimmed };
}

function normalizeGradeCell(value: string | undefined | null): string | null {
	const trimmed = String(value ?? '').trim();
	return trimmed === '' ? null : trimmed;
}

export function computeDirtyRows(
	baseline: RosterStudent[],
	draft: RosterStudent[]
): DirtyStudentRow[] {
	const baselineById = new Map(baseline.map((student) => [student.id, student]));
	const dirty: DirtyStudentRow[] = [];

	for (const student of draft) {
		const original = baselineById.get(student.id);
		if (!original) continue;

		const changes: GradeCellDiff[] = [];
		for (const period of GRADE_PERIODS) {
			const before = normalizeGradeCell(original[period.key]);
			const after = normalizeGradeCell(student[period.key]);
			if (before !== after) {
				changes.push({
					period: period.key,
					label: period.label,
					before,
					after
				});
			}
		}

		if (changes.length > 0) {
			dirty.push({
				studid: student.id,
				studentName: student.name,
				changes,
				payload: {
					studid: student.id,
					prelim1: normalizeGradeCell(student.prelim),
					prelim2: normalizeGradeCell(student.midterm),
					prelim3: normalizeGradeCell(student.prefinal),
					prelim4: normalizeGradeCell(student.final)
				}
			});
		}
	}

	return dirty;
}

export function computeDemoComputedGrade(
	row: Partial<Pick<RosterStudent, GradePeriodKey>>
): string | undefined {
	let sum = 0;
	let count = 0;

	for (const period of GRADE_PERIODS) {
		const validation = validateGradeValue(row[period.key]);
		if (validation.ok && validation.value !== null) {
			const numeric = Number(validation.value);
			if (Number.isFinite(numeric)) {
				sum += numeric;
				count += 1;
			}
		}
	}

	if (count === 0) return undefined;
	return (sum / count).toFixed(2);
}

function titleCaseUnicode(raw: string, lowercaseConnectors: boolean): string {
	const cleaned = String(raw ?? '')
		.trim()
		.replace(/\s+/g, ' ');
	if (!cleaned) return '';

	let wordIndex = 0;
	return cleaned.replace(/\p{L}[\p{L}'’]*/gu, (word) => {
		const lower = word.toLocaleLowerCase('en-US');
		const isFirst = wordIndex === 0;
		wordIndex += 1;

		if (lowercaseConnectors && !isFirst && MINOR_WORDS.has(lower)) {
			return lower;
		}
		const [first, ...rest] = Array.from(lower);
		return first ? first.toLocaleUpperCase('en-US') + rest.join('') : lower;
	});
}

export function formatFacultyName(raw: string): string {
	return titleCaseUnicode(raw, false);
}

export function formatDepartmentName(raw: string): string {
	return titleCaseUnicode(raw, true);
}
