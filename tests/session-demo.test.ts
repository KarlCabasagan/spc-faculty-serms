import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createDemoStore,
	DEMO_FACULTY,
	DEMO_TERM,
	getDemoAssignedClasses,
	getDemoGradeSheetData,
	getDemoRoster,
	lockDemoClass,
	saveDemoGrades
} from '../src/lib/server/demo';
import {
	ForbiddenSubjectError,
	InvalidGradeInputError,
	RowMismatchError,
	SectionLockedError
} from '../src/lib/server/errors';
import {
	cookieOptions,
	createSession,
	destroyAllSessions,
	destroySession,
	getSession,
	pruneExpiredSessions,
	SESSION_COOKIE_NAME,
	SESSION_TTL_MS,
	toPublicSessionInfo
} from '../src/lib/server/session';

describe('session store', () => {
	afterEach(async () => {
		await destroyAllSessions();
	});

	it('creates isolated sessions with sliding 60-minute TTL and ends pool on expiry', async () => {
		const fakePool = { end: vi.fn(async () => {}) } as unknown as import('pg').Pool;
		const t0 = 1_700_000_000_000;

		const record = createSession(
			{
				mode: 'live',
				faculty: DEMO_FACULTY,
				term: DEMO_TERM,
				pool: fakePool,
				dbHost: '192.168.8.10',
				dbName: 'dbspc'
			},
			t0
		);

		expect(SESSION_COOKIE_NAME).toBe('faculty_serms_sid');
		expect(record.id.length).toBeGreaterThan(16);

		// Access at +30 min slides expiry out by another 60 min
		const t30 = t0 + 30 * 60 * 1000;
		const active = getSession(record.id, t30);
		expect(active).not.toBeNull();
		expect(active?.expiresAt).toBe(t30 + SESSION_TTL_MS);

		// At t0 + 70 min it should STILL be alive because of sliding TTL
		const t70 = t0 + 70 * 60 * 1000;
		expect(getSession(record.id, t70)).not.toBeNull();

		// At t70 + 61 min it expires and ends the pg.Pool
		const tExpired = t70 + SESSION_TTL_MS + 60_000;
		expect(getSession(record.id, tExpired)).toBeNull();
		expect(fakePool.end).toHaveBeenCalledTimes(1);
	});

	it('prunes expired sessions and supports explicit destroySession', async () => {
		const poolA = { end: vi.fn(async () => {}) } as unknown as import('pg').Pool;
		const poolB = { end: vi.fn(async () => {}) } as unknown as import('pg').Pool;
		const t0 = 1_700_000_000_000;

		const sA = createSession({ mode: 'live', faculty: DEMO_FACULTY, term: DEMO_TERM, pool: poolA }, t0);
		const sB = createSession({ mode: 'live', faculty: DEMO_FACULTY, term: DEMO_TERM, pool: poolB }, t0);

		const pruned = pruneExpiredSessions(t0 + SESSION_TTL_MS + 1);
		expect(pruned).toBe(2);
		expect(poolA.end).toHaveBeenCalledTimes(1);
		expect(poolB.end).toHaveBeenCalledTimes(1);

		await destroySession(sA.id);
		await destroySession(sB.id);
	});

	it('configures cookieOptions for LAN HTTP and HTTPS dynamically', () => {
		const httpOpts = cookieOptions(new URL('http://192.168.8.15:3000/login'));
		expect(httpOpts.httpOnly).toBe(true);
		expect(httpOpts.sameSite).toBe('lax');
		expect(httpOpts.secure).toBe(false);

		const httpsOpts = cookieOptions(new URL('https://faculty.campus.edu/login'));
		expect(httpsOpts.secure).toBe(true);
	});

	it('never exposes pool or internal state in public session info', () => {
		const s = createSession({
			mode: 'demo',
			faculty: DEMO_FACULTY,
			term: DEMO_TERM,
			pool: null,
			demoState: createDemoStore()
		});
		const pub = toPublicSessionInfo(s);
		expect(pub).toEqual({
			mode: 'demo',
			faculty: DEMO_FACULTY,
			term: DEMO_TERM
		});
		expect('pool' in pub).toBe(false);
		expect('demoState' in pub).toBe(false);
	});
});

describe('demo store', () => {
	it('exposes only the 3 assigned classes for Prof. Justino Abellanosa and hides unassigned classes', () => {
		const store = createDemoStore();
		const classes = getDemoAssignedClasses(store);

		expect(classes.map((c) => `${c.code} · ${c.section}`)).toEqual([
			'CS 201 · A',
			'CS 201 · B',
			'IT 201 · A'
		]);
		expect(classes.some((c) => c.code === 'NUR 201' || c.code === 'ACC 102')).toBe(false);
	});

	it('includes Ñ in demo student names and isolates mutations per session store', () => {
		const store1 = createDemoStore();
		const store2 = createDemoStore();

		const roster1 = getDemoRoster(store1, 'CS 201', 'A');
		expect(roster1.some((s) => s.name.includes('Ñ') || s.name.includes('ñ'))).toBe(true);

		const target = roster1[0];
		saveDemoGrades(store1, 'CS 201', 'A', [
			{ studid: target.id, prelim1: '1.25', prelim2: '1.50', prelim3: '1.25', prelim4: '1.50' }
		]);

		const updated1 = getDemoRoster(store1, 'CS 201', 'A').find((s) => s.id === target.id);
		const untouched2 = getDemoRoster(store2, 'CS 201', 'A').find((s) => s.id === target.id);
		expect(updated1?.prelim).toBe('1.25');
		expect(updated1?.grade).toBe('1.38');
		expect(untouched2?.prelim).not.toBe('1.25');
	});

	it('rejects hidden unassigned classes with ForbiddenSubjectError (403)', () => {
		const store = createDemoStore();
		expect(() => getDemoRoster(store, 'NUR 201', 'A')).toThrowError(ForbiddenSubjectError);
		expect(() =>
			saveDemoGrades(store, 'ACC 102', 'B', [
				{ studid: '2024-9001', prelim1: '1.50', prelim2: null, prelim3: null, prelim4: null }
			])
		).toThrowError(ForbiddenSubjectError);
	});

	it('rolls back atomically when any student ID is missing or any grade input is invalid', () => {
		const store = createDemoStore();
		const before = getDemoRoster(store, 'CS 201', 'A');
		const first = before[0];

		expect(() =>
			saveDemoGrades(store, 'CS 201', 'A', [
				{ studid: first.id, prelim1: '1.00', prelim2: null, prelim3: null, prelim4: null },
				{ studid: 'NON-EXISTENT', prelim1: '1.25', prelim2: null, prelim3: null, prelim4: null }
			])
		).toThrowError(RowMismatchError);

		expect(() =>
			saveDemoGrades(store, 'CS 201', 'A', [
				{ studid: first.id, prelim1: '1.00', prelim2: null, prelim3: null, prelim4: null },
				{ studid: before[1].id, prelim1: '1.', prelim2: null, prelim3: null, prelim4: null }
			])
		).toThrowError(InvalidGradeInputError);

		const after = getDemoRoster(store, 'CS 201', 'A');
		expect(after).toEqual(before);
	});

	it('preserves remarks when omitted, updates remarks when provided, and supports FA in demo mode', () => {
		const store = createDemoStore();
		const initial = getDemoRoster(store, 'CS 201', 'A').find((s) => s.id === '2024-0102')!;
		expect(initial.remark).toBe('Passed');

		// Omitting remarks preserves existing 'Passed'
		saveDemoGrades(store, 'CS 201', 'A', [
			{ studid: '2024-0102', prelim1: '1.25', prelim2: '1.25', prelim3: '1.25', prelim4: '1.25' }
		]);
		const afterNoRemarks = getDemoRoster(store, 'CS 201', 'A').find((s) => s.id === '2024-0102')!;
		expect(afterNoRemarks.remark).toBe('Passed');

		// Providing remarks + FA updates both cleanly
		saveDemoGrades(store, 'CS 201', 'A', [
			{
				studid: '2024-0102',
				prelim1: '1.25',
				prelim2: 'fa',
				prelim3: null,
				prelim4: null,
				remarks: 'Excessive Absences'
			}
		]);
		const afterFA = getDemoRoster(store, 'CS 201', 'A').find((s) => s.id === '2024-0102')!;
		expect(afterFA.midterm).toBe('FA');
		expect(afterFA.grade).toBe('FA');
		expect(afterFA.remark).toBe('Excessive Absences');

		// Updating only remarks on a Withdrawn student (grade = 'W') preserves grade 'W'
		saveDemoGrades(store, 'CS 201', 'A', [
			{
				studid: '2024-0158',
				prelim1: null,
				prelim2: null,
				prelim3: null,
				prelim4: null,
				remarks: 'Withdrawn (Medical)'
			}
		]);
		const afterWithdrawnRemark = getDemoRoster(store, 'CS 201', 'A').find(
			(s) => s.id === '2024-0158'
		)!;
		expect(afterWithdrawnRemark.grade).toBe('W');
		expect(afterWithdrawnRemark.remark).toBe('Withdrawn (Medical)');
	});

	it('enforces graduating lock, section lock, and period locks in demo mode', () => {
		const store = createDemoStore();

		// CS 201 B has prelim period locked by Registrar
		expect(() =>
			saveDemoGrades(store, 'CS 201', 'B', [
				{ studid: '2024-0205', prelim1: '1.00', prelim2: '2.00', prelim3: '2.00', prelim4: '1.75' }
			])
		).toThrowError(SectionLockedError);

		// Keeping locked prelim unchanged while editing midterm succeeds
		const okRes = saveDemoGrades(store, 'CS 201', 'B', [
			{ studid: '2024-0205', prelim1: '2.25', prelim2: '1.75', prelim3: '2.00', prelim4: '1.75' }
		]);
		expect(okRes.updated).toBe(1);

		// Lock graduating on CS 201 A: blocks graduating student 2024-0102, allows non-graduating 2024-0118
		const lockGrad = lockDemoClass(store, 'CS 201', 'A', 'graduating');
		expect(lockGrad.lockGraduating).toBe(true);
		expect(lockGrad.locked).toBe(false);

		expect(() =>
			saveDemoGrades(store, 'CS 201', 'A', [
				{ studid: '2024-0102', prelim1: '1.00', prelim2: '1.00', prelim3: '1.00', prelim4: '1.00' }
			])
		).toThrowError(SectionLockedError);

		expect(
			saveDemoGrades(store, 'CS 201', 'A', [
				{ studid: '2024-0118', prelim1: '1.50', prelim2: '1.50', prelim3: '1.50', prelim4: '1.50' }
			]).updated
		).toBe(1);

		// Graduating sheet is no longer draft while All sheet is still draft
		const gradSheet = getDemoGradeSheetData(
			store,
			DEMO_FACULTY,
			DEMO_TERM,
			'CS 201',
			'A',
			'cumulative',
			'graduating'
		);
		expect(gradSheet.isDraft).toBe(false);
		expect(gradSheet.rows.every((r) => r.graduating)).toBe(true);

		const allSheetBefore = getDemoGradeSheetData(
			store,
			DEMO_FACULTY,
			DEMO_TERM,
			'CS 201',
			'A',
			'raw',
			'all'
		);
		expect(allSheetBefore.isDraft).toBe(true);

		// Lock all blocks non-graduating too and removes draft watermark on All sheet
		const lockAll = lockDemoClass(store, 'CS 201', 'A', 'all');
		expect(lockAll.locked).toBe(true);

		expect(() =>
			saveDemoGrades(store, 'CS 201', 'A', [
				{ studid: '2024-0118', prelim1: '1.25', prelim2: '1.25', prelim3: '1.25', prelim4: '1.25' }
			])
		).toThrowError(SectionLockedError);

		const allSheetAfter = getDemoGradeSheetData(
			store,
			DEMO_FACULTY,
			DEMO_TERM,
			'CS 201',
			'A',
			'raw',
			'all'
		);
		expect(allSheetAfter.isDraft).toBe(false);
	});
});
