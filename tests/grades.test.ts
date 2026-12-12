import { describe, expect, it } from 'vitest';
import {
	computeDemoComputedGrade,
	computeDirtyRows,
	formatDepartmentName,
	formatFacultyName,
	sanitizeGradeInput,
	validateGradeValue
} from '../src/lib/grades';
import type { RosterStudent } from '../src/lib/types';

describe('sanitizeGradeInput', () => {
	it('strips non-numeric characters while keeping digits and one dot', () => {
		expect(sanitizeGradeInput('1.25')).toBe('1.25');
		expect(sanitizeGradeInput('1a.2b5c')).toBe('1.25');
		expect(sanitizeGradeInput('1..2.5')).toBe('1.25');
		expect(sanitizeGradeInput('-92.5')).toBe('92.5');
	});

	it('truncates sanitized values to max 5 characters', () => {
		expect(sanitizeGradeInput('100.00')).toBe('100.0');
		expect(sanitizeGradeInput('123456')).toBe('12345');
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

	it('rejects lone dot, trailing dot, leading dot, letters, negatives, and >5 chars', () => {
		expect(validateGradeValue('.').ok).toBe(false);
		expect(validateGradeValue('1.').ok).toBe(false);
		expect(validateGradeValue('.5').ok).toBe(false);
		expect(validateGradeValue('INC').ok).toBe(false);
		expect(validateGradeValue('-1.5').ok).toBe(false);
		expect(validateGradeValue('100.00').ok).toBe(false);
		expect(validateGradeValue('1.234').ok).toBe(false);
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
			grade: '2.00'
		}
	];

	it('returns 0 dirty rows when draft matches baseline or reverts back to baseline', () => {
		const revertedDraft: RosterStudent[] = [
			{ ...baseline[0], prefinal: '', final: '  ' },
			{ ...baseline[1] }
		];
		expect(computeDirtyRows(baseline, revertedDraft)).toEqual([]);
	});

	it('returns exact changed students and cell diffs', () => {
		const draft: RosterStudent[] = [
			{ ...baseline[0], prefinal: '1.25', final: '1.50' },
			{ ...baseline[1] }
		];
		const dirty = computeDirtyRows(baseline, draft);
		expect(dirty).toHaveLength(1);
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
			prelim4: '1.50'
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
