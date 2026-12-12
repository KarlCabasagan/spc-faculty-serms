import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createDemoStore,
	DEMO_FACULTY,
	DEMO_TERM,
	getDemoAssignedClasses,
	getDemoRoster,
	saveDemoGrades
} from '../src/lib/server/demo';
import {
	ForbiddenSubjectError,
	InvalidGradeInputError,
	RowMismatchError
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
});
