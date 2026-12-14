import { describe, expect, it } from 'vitest';
import {
	computeDemoComputedGrade,
	computeDirtyRows,
	convertRawToCumulative,
	formatDepartmentName,
	formatFacultyName,
	isPeriodLockedForStudent,
	isStudentRowLocked,
	isStudentWithdrawn,
	MAX_REMARK_LENGTH,
	sanitizeGradeInput,
	sanitizeRemarkInput,
	validateGradeValue,
	validateRemarkValue
} from '../src/lib/grades';
import type { AssignedClass, RosterStudent } from '../src/lib/types';

describe('sanitizeGradeInput', () => {
	it('strips non-numeric characters while keeping digits and one dot', () => {
		expect(sanitizeGradeInput('1.25')).toBe('1.25');
		expect(sanitizeGradeInput('1a.2b5c')).toBe('1.25');
		expect(sanitizeGradeInput('1..2.5')).toBe('1.25');
		expect(sanitizeGradeInput('-92.5')).toBe('92.5');
		expect(sanitizeGradeInput('INC')).toBe('');
	});

	it('truncates sanitized values to max 5 characters', () => {
		expect(sanitizeGradeInput('100.00')).toBe('100.0');
		expect(sanitizeGradeInput('123456')).toBe('12345');
	});

	it('allows interactive typing of uppercase FA from f/F -> FA while ignoring trailing chars', () => {
		expect(sanitizeGradeInput('f')).toBe('F');
		expect(sanitizeGradeInput('F')).toBe('F');
		expect(sanitizeGradeInput('fa')).toBe('FA');
		expect(sanitizeGradeInput('Fa')).toBe('FA');
		expect(sanitizeGradeInput('fA')).toBe('FA');
		expect(sanitizeGradeInput('FA')).toBe('FA');
		expect(sanitizeGradeInput(' fa ')).toBe('FA');
		expect(sanitizeGradeInput('faa')).toBe('FA');
		expect(sanitizeGradeInput('FA9')).toBe('FA');
		expect(sanitizeGradeInput('f1')).toBe('F');
		expect(sanitizeGradeInput('F.5')).toBe('F');
	});
});

describe('validateGradeValue', () => {
	it('treats empty or whitespace-only input as null', () => {
		expect(validateGradeValue('')).toEqual({ ok: true, value: null });
		expect(validateGradeValue('   ')).toEqual({ ok: true, value: null });
		expect(validateGradeValue(null)).toEqual({ ok: true, value: null });
		expect(validateGradeValue(undefined)).toEqual({ ok: true, value: null });
	});

	it('accepts valid numeric grades up to 5 chars matching /^\\d{1,3}(\\.\\d{1,2})?$/', () => {
		expect(validateGradeValue('1')).toEqual({ ok: true, value: '1' });
		expect(validateGradeValue('1.5')).toEqual({ ok: true, value: '1.5' });
		expect(validateGradeValue('1.25')).toEqual({ ok: true, value: '1.25' });
		expect(validateGradeValue('99.75')).toEqual({ ok: true, value: '99.75' });
		expect(validateGradeValue(' 88.5 ')).toEqual({ ok: true, value: '88.5' });
		expect(validateGradeValue('100')).toEqual({ ok: true, value: '100' });
	});

	it('accepts FA case-insensitively and normalizes to uppercase FA', () => {
		expect(validateGradeValue('FA')).toEqual({ ok: true, value: 'FA' });
		expect(validateGradeValue('fa')).toEqual({ ok: true, value: 'FA' });
		expect(validateGradeValue(' Fa ')).toEqual({ ok: true, value: 'FA' });
	});

	it('rejects incomplete F, lone dot, trailing dot, leading dot, letters, negatives, and >5 chars', () => {
		expect(validateGradeValue('F').ok).toBe(false);
		expect(validateGradeValue('f').ok).toBe(false);
		expect(validateGradeValue('.').ok).toBe(false);
		expect(validateGradeValue('1.').ok).toBe(false);
		expect(validateGradeValue('.5').ok).toBe(false);
		expect(validateGradeValue('INC').ok).toBe(false);
		expect(validateGradeValue('-1.5').ok).toBe(false);
		expect(validateGradeValue('100.00').ok).toBe(false);
		expect(validateGradeValue('1.234').ok).toBe(false);
	});
});

describe('remark sanitization and validation', () => {
	it('strips newlines/tabs, preserves trailing space mid-typing, and caps at 30 chars', () => {
		expect(MAX_REMARK_LENGTH).toBe(30);
		expect(sanitizeRemarkInput('Passed ')).toBe('Passed ');
		expect(sanitizeRemarkInput('Line1\nLine2\r\n\tOk')).toBe('Line1 Line2 Ok');
		expect(sanitizeRemarkInput('123456789012345678901234567890EXTRA')).toBe(
			'123456789012345678901234567890'
		);
	});

	it('validates remarks up to 30 chars, treats empty as null, and rejects >30 chars', () => {
		expect(validateRemarkValue(null)).toEqual({ ok: true, value: null });
		expect(validateRemarkValue(undefined)).toEqual({ ok: true, value: null });
		expect(validateRemarkValue('   ')).toEqual({ ok: true, value: null });
		expect(validateRemarkValue('  Passed\nWith Honors  ')).toEqual({
			ok: true,
			value: 'Passed With Honors'
		});
		expect(validateRemarkValue('a'.repeat(30))).toEqual({ ok: true, value: 'a'.repeat(30) });
		expect(validateRemarkValue('a'.repeat(31))).toEqual({
			ok: false,
			error: 'Remarks must be 30 characters or fewer.'
		});
	});
});

describe('withdrawn and lock helpers', () => {
	it('detects withdrawn students by grade W or remark Withdrawn (case-insensitive)', () => {
		expect(isStudentWithdrawn({ grade: 'W', remark: undefined })).toBe(true);
		expect(isStudentWithdrawn({ grade: ' w ', remark: undefined })).toBe(true);
		expect(isStudentWithdrawn({ grade: '1.50', remark: 'Withdrawn' })).toBe(true);
		expect(isStudentWithdrawn({ grade: undefined, remark: '  withdrawn ' })).toBe(true);
		expect(isStudentWithdrawn({ grade: '1.50', remark: 'Passed' })).toBe(false);
		expect(isStudentWithdrawn({ grade: 'FA', remark: 'Failure due to Absences' })).toBe(false);
	});

	it('enforces section lock, graduating lock, GS prelim/prefinal lock, and per-period locks', () => {
		const baseClass: Pick<AssignedClass, 'locked' | 'lockGraduating' | 'deptCollege' | 'periodLocks'> = {
			locked: false,
			lockGraduating: false,
			deptCollege: 'CCS',
			periodLocks: { prelim: false, midterm: false, prefinal: false, final: false }
		};

		expect(isPeriodLockedForStudent(baseClass, { graduating: false }, 'prelim')).toEqual({
			locked: false
		});

		expect(
			isPeriodLockedForStudent({ ...baseClass, locked: true }, { graduating: false }, 'final')
		).toEqual({
			locked: true,
			reason: 'All grades in this section are locked.'
		});

		expect(
			isPeriodLockedForStudent({ ...baseClass, lockGraduating: true }, { graduating: true }, 'midterm')
		).toEqual({
			locked: true,
			reason: 'Graduating student grades are locked.'
		});
		expect(
			isPeriodLockedForStudent({ ...baseClass, lockGraduating: true }, { graduating: false }, 'midterm')
		).toEqual({ locked: false });

		expect(
			isPeriodLockedForStudent({ ...baseClass, deptCollege: 'gs' }, { graduating: false }, 'prelim')
		).toEqual({
			locked: true,
			reason: 'Graduate School sections record Midterm and Final only.'
		});
		expect(
			isPeriodLockedForStudent({ ...baseClass, deptCollege: 'GS' }, { graduating: false }, 'prefinal')
		).toEqual({
			locked: true,
			reason: 'Graduate School sections record Midterm and Final only.'
		});
		expect(
			isPeriodLockedForStudent({ ...baseClass, deptCollege: 'GS' }, { graduating: false }, 'midterm')
		).toEqual({ locked: false });
		expect(
			isPeriodLockedForStudent({ ...baseClass, deptCollege: 'GS' }, { graduating: false }, 'final')
		).toEqual({ locked: false });

		expect(
			isPeriodLockedForStudent(
				{ ...baseClass, periodLocks: { prelim: true, midterm: false, prefinal: false, final: false } },
				{ graduating: false },
				'prelim'
			)
		).toEqual({
			locked: true,
			reason: 'Prelim period is locked by Registrar/Admin.'
		});

		expect(isStudentRowLocked({ locked: true, lockGraduating: false }, { graduating: false })).toEqual({
			locked: true,
			reason: 'All grades in this section are locked.'
		});
		expect(isStudentRowLocked({ locked: false, lockGraduating: true }, { graduating: true })).toEqual({
			locked: true,
			reason: 'Graduating student grades are locked.'
		});
		expect(isStudentRowLocked({ locked: false, lockGraduating: true }, { graduating: false })).toEqual({
			locked: false
		});
	});
});

describe('computeDirtyRows', () => {
	const baseline: RosterStudent[] = [
		{
			id: '2024-0001',
			name: 'Peñaflor, Ana Maria',
			program: 'BSCS',
			year: '2nd Year',
			prelim: '1.50',
			midterm: '1.75',
			prefinal: undefined,
			final: undefined,
			grade: '1.63'
		},
		{
			id: '2024-0002',
			name: 'Bautista, Carlo',
			program: 'BSCS',
			year: '2nd Year',
			prelim: '2.00',
			midterm: '2.00',
			prefinal: '2.00',
			final: '2.00',
			grade: '2.00',
			remark: 'Passed'
		}
	];

	it('returns 0 dirty rows when draft matches baseline or reverts back to baseline', () => {
		const revertedDraft: RosterStudent[] = [
			{ ...baseline[0], prefinal: '', final: '  ', remark: '   ' },
			{ ...baseline[1] }
		];
		expect(computeDirtyRows(baseline, revertedDraft)).toEqual([]);
	});

	it('returns exact changed students and cell diffs including remarks', () => {
		const draft: RosterStudent[] = [
			{ ...baseline[0], prefinal: '1.25', final: '1.50' },
			{ ...baseline[1], remark: 'With Honors' }
		];
		const dirty = computeDirtyRows(baseline, draft);
		expect(dirty).toHaveLength(2);
		expect(dirty[0].studid).toBe('2024-0001');
		expect(dirty[0].changes).toEqual([
			{ period: 'prefinal', label: 'Semi-final', before: null, after: '1.25' },
			{ period: 'final', label: 'Final', before: null, after: '1.50' }
		]);
		expect(dirty[0].payload).toEqual({
			studid: '2024-0001',
			prelim1: '1.50',
			prelim2: '1.75',
			prelim3: '1.25',
			prelim4: '1.50',
			remarks: null
		});

		expect(dirty[1].studid).toBe('2024-0002');
		expect(dirty[1].changes).toEqual([
			{ period: 'remark', label: 'Remarks', before: 'Passed', after: 'With Honors' }
		]);
		expect(dirty[1].payload).toEqual({
			studid: '2024-0002',
			prelim1: '2.00',
			prelim2: '2.00',
			prelim3: '2.00',
			prelim4: '2.00',
			remarks: 'With Honors'
		});
	});
});

describe('computeDemoComputedGrade', () => {
	it('returns undefined when no numeric periods are filled', () => {
		expect(computeDemoComputedGrade({})).toBeUndefined();
		expect(computeDemoComputedGrade({ prelim: '', midterm: '  ' })).toBeUndefined();
	});

	it('averages filled numeric components rounded to 2 decimal places', () => {
		expect(computeDemoComputedGrade({ prelim: '1.50', midterm: '1.75' })).toBe('1.63');
		expect(computeDemoComputedGrade({ prelim: '85', midterm: '90', prefinal: '88', final: '91' })).toBe('88.50');
	});

	it('returns FA immediately when any period is FA', () => {
		expect(computeDemoComputedGrade({ prelim: '1.50', midterm: 'FA', prefinal: '1.75', final: '1.25' })).toBe(
			'FA'
		);
		expect(computeDemoComputedGrade({ final: 'fa' })).toBe('FA');
	});
});

describe('convertRawToCumulative', () => {
	it('truncates (not rounds) progressive averages to 1 decimal place and clamps >3.0 to 5.0 for non-GS', () => {
		expect(
			convertRawToCumulative('CCS', { prelim: '1.5', midterm: '1.75', prefinal: '1.5', final: '1.25' })
		).toEqual({
			prelim: '1.5',
			midterm: '1.6',
			prefinal: '1.5',
			finalGrade: '1.3'
		});

		// Truncation check: (1.0 + 1.9)/2 = 1.45 -> 1.4, not 1.5
		expect(
			convertRawToCumulative('CCS', { prelim: '1.0', midterm: '1.9', prefinal: '1.0', final: '1.0' })
		).toEqual({
			prelim: '1.0',
			midterm: '1.4',
			prefinal: '1.2',
			finalGrade: '1.1'
		});

		// Exact 3.0 passes; >3.0 clamps to 5.0
		expect(
			convertRawToCumulative('CCS', { prelim: '3.0', midterm: '3.0', prefinal: '3.0', final: '3.0' })
		).toEqual({
			prelim: '3.0',
			midterm: '3.0',
			prefinal: '3.0',
			finalGrade: '3.0'
		});

		expect(
			convertRawToCumulative('CCS', { prelim: '3.0', midterm: '3.2', prefinal: '3.2', final: '3.2' })
		).toEqual({
			prelim: '3.0',
			midterm: '3.1',
			prefinal: '3.1',
			finalGrade: '5.0'
		});
	});

	it('propagates FA through downstream periods and handles blank earlier periods with later FA', () => {
		expect(
			convertRawToCumulative('CCS', { prelim: 'FA', midterm: '1.5', prefinal: '1.5', final: '1.5' })
		).toEqual({
			prelim: 'FA',
			midterm: 'FA',
			prefinal: 'FA',
			finalGrade: 'FA'
		});

		expect(
			convertRawToCumulative('CCS', { prelim: '1.5', midterm: 'FA', prefinal: '1.5', final: '1.5' })
		).toEqual({
			prelim: '1.5',
			midterm: 'FA',
			prefinal: 'FA',
			finalGrade: 'FA'
		});

		expect(
			convertRawToCumulative('CCS', { prelim: '1.5', midterm: '1.5', prefinal: 'FA', final: '1.5' })
		).toEqual({
			prelim: '1.5',
			midterm: '1.5',
			prefinal: 'FA',
			finalGrade: 'FA'
		});

		expect(
			convertRawToCumulative('CCS', { prelim: '1.5', midterm: '1.5', prefinal: '1.5', final: 'fa' })
		).toEqual({
			prelim: '1.5',
			midterm: '1.5',
			prefinal: '1.5',
			finalGrade: 'FA'
		});

		expect(
			convertRawToCumulative('CCS', {
				prelim: undefined,
				midterm: 'FA',
				prefinal: undefined,
				final: 'FA'
			})
		).toEqual({
			prelim: '',
			midterm: '',
			prefinal: '',
			finalGrade: 'FA'
		});
	});

	it('computes Graduate School (GS) cumulative from Midterm and Final only without >3.0 clamp', () => {
		expect(
			convertRawToCumulative('GS', { prelim: '1.0', midterm: '1.5', prefinal: '1.0', final: '1.8' })
		).toEqual({
			prelim: '',
			midterm: '1.5',
			prefinal: '',
			finalGrade: '1.6'
		});

		expect(convertRawToCumulative('gs', { midterm: '3.5', final: '3.5' })).toEqual({
			prelim: '',
			midterm: '3.5',
			prefinal: '',
			finalGrade: '3.5'
		});

		expect(convertRawToCumulative('GS', { midterm: 'FA', final: '1.5' })).toEqual({
			prelim: '',
			midterm: 'FA',
			prefinal: '',
			finalGrade: 'FA'
		});

		expect(convertRawToCumulative('GS', { midterm: '1.5', final: 'FA' })).toEqual({
			prelim: '',
			midterm: '1.5',
			prefinal: '',
			finalGrade: 'FA'
		});
	});
});

describe('formatFacultyName & formatDepartmentName', () => {
	it('formats faculty names cleanly while preserving Ñ', () => {
		expect(formatFacultyName('  PEÑAFLOR,   JUSTINO Ñ.  ')).toBe('Peñaflor, Justino Ñ.');
		expect(formatFacultyName('ABELLANOSA, JUSTINO')).toBe('Abellanosa, Justino');
		expect(formatFacultyName('niño, maria delos santos')).toBe('Niño, Maria Delos Santos');
	});

	it('formats department names cleanly while preserving Ñ', () => {
		expect(formatDepartmentName('  DEPARTMENT OF COMPUTER SCIENCE  ')).toBe('Department of Computer Science');
		expect(formatDepartmentName('COLLEGE OF ARTS AND SCIENCES - PEÑA')).toBe(
			'College of Arts and Sciences - Peña'
		);
	});
});
