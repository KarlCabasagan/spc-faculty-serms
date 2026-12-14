import type {
	AssignedClass,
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

export const MAX_REMARK_LENGTH = 30;

const GRADE_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
const NUMERIC_STRING_PATTERN = /^\d+(?:\.\d+)?$/;
const MINOR_WORDS = new Set(['of', 'and', 'the', 'in', 'for', 'on', 'at', 'to']);

export type GradeValidationResult =
	| { ok: true; value: string | null }
	| { ok: false; error: string };

export function sanitizeGradeInput(raw: string): string {
	const str = String(raw ?? '');
	const trimmed = str.trimStart();
	if (trimmed.length > 0 && (trimmed[0] === 'f' || trimmed[0] === 'F')) {
		const second = trimmed[1];
		return second === 'a' || second === 'A' ? 'FA' : 'F';
	}

	let out = '';
	let hasDot = false;
	for (const ch of str) {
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
	if (trimmed.toUpperCase() === 'FA') {
		return { ok: true, value: 'FA' };
	}
	if (trimmed.length > 5 || !GRADE_PATTERN.test(trimmed)) {
		return {
			ok: false,
			error: `Invalid grade "${trimmed}". Enter a numeric grade (up to 5 chars, e.g. 1.25 or 92.5) or "FA".`
		};
	}
	return { ok: true, value: trimmed };
}

function stripRemarkControlChars(raw: string): string {
	return raw.replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '');
}

export function sanitizeRemarkInput(raw: string): string {
	return stripRemarkControlChars(String(raw ?? '')).slice(0, MAX_REMARK_LENGTH);
}

export function validateRemarkValue(raw: unknown): GradeValidationResult {
	if (raw === null || raw === undefined) {
		return { ok: true, value: null };
	}
	const trimmed = stripRemarkControlChars(String(raw)).trim();
	if (trimmed === '') {
		return { ok: true, value: null };
	}
	if (trimmed.length > MAX_REMARK_LENGTH) {
		return {
			ok: false,
			error: 'Remarks must be 30 characters or fewer.'
		};
	}
	return { ok: true, value: trimmed };
}

export function isStudentWithdrawn(student: Pick<RosterStudent, 'grade' | 'remark'>): boolean {
	return (
		student.grade?.trim().toUpperCase() === 'W' ||
		student.remark?.trim().toLowerCase() === 'withdrawn'
	);
}

export function isStudentRowLocked(
	cls: Pick<AssignedClass, 'locked' | 'lockGraduating'>,
	student: Pick<RosterStudent, 'graduating'>
): { locked: boolean; reason?: string } {
	if (cls.locked) {
		return { locked: true, reason: 'All grades in this section are locked.' };
	}
	if (cls.lockGraduating && student.graduating) {
		return { locked: true, reason: 'Graduating student grades are locked.' };
	}
	return { locked: false };
}

export function isPeriodLockedForStudent(
	cls: Pick<AssignedClass, 'locked' | 'lockGraduating' | 'deptCollege' | 'periodLocks'>,
	student: Pick<RosterStudent, 'graduating'>,
	period: GradePeriodKey
): { locked: boolean; reason?: string } {
	const rowLock = isStudentRowLocked(cls, student);
	if (rowLock.locked) return rowLock;

	if (
		cls.deptCollege?.trim().toUpperCase() === 'GS' &&
		(period === 'prelim' || period === 'prefinal')
	) {
		return {
			locked: true,
			reason: 'Graduate School sections record Midterm and Final only.'
		};
	}

	if (cls.periodLocks?.[period]) {
		const periodLabel = GRADE_PERIODS.find((p) => p.key === period)?.label ?? period;
		return {
			locked: true,
			reason: `${periodLabel} period is locked by Registrar/Admin.`
		};
	}

	return { locked: false };
}

function normalizeGradeCell(value: string | undefined | null): string | null {
	const trimmed = String(value ?? '').trim();
	if (trimmed === '') return null;
	return trimmed.toUpperCase() === 'FA' ? 'FA' : trimmed;
}

function normalizeRemarkCell(value: string | undefined | null): string | null {
	const trimmed = stripRemarkControlChars(String(value ?? '')).trim();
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

		const beforeRemark = normalizeRemarkCell(original.remark);
		const afterRemark = normalizeRemarkCell(student.remark);
		if (beforeRemark !== afterRemark) {
			changes.push({
				period: 'remark',
				label: 'Remarks',
				before: beforeRemark,
				after: afterRemark
			});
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
					prelim4: normalizeGradeCell(student.final),
					remarks: afterRemark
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
			if (validation.value === 'FA') {
				return 'FA';
			}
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

function trunc1Num(v: number): number {
	return Math.trunc((v + 1e-9) * 10) / 10;
}

function cleanRawGrade(value: string | undefined | null): string {
	const trimmed = String(value ?? '').trim();
	if (trimmed === '') return '';
	return trimmed.toUpperCase() === 'FA' ? 'FA' : trimmed;
}

function isNumericGrade(value: string): boolean {
	return value !== '' && NUMERIC_STRING_PATTERN.test(value);
}

export function convertRawToCumulative(
	deptCollege: string | undefined,
	row: Partial<Pick<RosterStudent, GradePeriodKey>>
): { prelim: string; midterm: string; prefinal: string; finalGrade: string } {
	const p1 = cleanRawGrade(row.prelim);
	const p2 = cleanRawGrade(row.midterm);
	const p3 = cleanRawGrade(row.prefinal);
	const p4 = cleanRawGrade(row.final);

	if (deptCollege?.trim().toUpperCase() === 'GS') {
		let finalGrade = '';
		if (p2 !== '' && !isNumericGrade(p2)) {
			finalGrade = p2;
		} else if (isNumericGrade(p2) && p4 !== '' && !isNumericGrade(p4)) {
			finalGrade = p4;
		} else if (isNumericGrade(p2) && isNumericGrade(p4)) {
			finalGrade = trunc1Num((Number(p2) + Number(p4)) / 2).toFixed(1);
		} else if (p2 === '' && p4 === 'FA') {
			finalGrade = 'FA';
		}

		return {
			prelim: '',
			midterm: p2,
			prefinal: '',
			finalGrade
		};
	}

	const prelim = p1;
	if (p1 !== '' && !isNumericGrade(p1)) {
		return { prelim, midterm: p1, prefinal: p1, finalGrade: p1 };
	}

	if (!isNumericGrade(p1)) {
		const hasLaterFA = p2 === 'FA' || p3 === 'FA' || p4 === 'FA';
		return {
			prelim,
			midterm: '',
			prefinal: '',
			finalGrade: hasLaterFA ? 'FA' : ''
		};
	}

	if (p2 !== '' && !isNumericGrade(p2)) {
		return { prelim, midterm: p2, prefinal: p2, finalGrade: p2 };
	}
	if (!isNumericGrade(p2)) {
		const hasLaterFA = p3 === 'FA' || p4 === 'FA';
		return {
			prelim,
			midterm: '',
			prefinal: '',
			finalGrade: hasLaterFA ? 'FA' : ''
		};
	}

	const midtermNum = trunc1Num((Number(p1) + Number(p2)) / 2);
	const midterm = midtermNum.toFixed(1);

	if (p3 !== '' && !isNumericGrade(p3)) {
		return { prelim, midterm, prefinal: p3, finalGrade: p3 };
	}
	if (!isNumericGrade(p3)) {
		return {
			prelim,
			midterm,
			prefinal: '',
			finalGrade: p4 === 'FA' ? 'FA' : ''
		};
	}

	const prefinalNum = trunc1Num((midtermNum + Number(p3)) / 2);
	const prefinal = prefinalNum.toFixed(1);

	let finalGrade = '';
	if (p4 !== '' && !isNumericGrade(p4)) {
		finalGrade = p4;
	} else if (isNumericGrade(p4)) {
		let fgNum = trunc1Num((prefinalNum + Number(p4)) / 2);
		if (fgNum > 3.0) fgNum = 5.0;
		finalGrade = fgNum.toFixed(1);
	}

	return { prelim, midterm, prefinal, finalGrade };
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
