import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
	authenticateLiveFaculty,
	DatabaseAuthError,
	DatabaseUnreachableError,
	ForbiddenSubjectError,
	getAssignedClasses,
	getClassRoster,
	InvalidGradeInputError,
	NonFacultyAccountError,
	RowMismatchError,
	runWithSessionClient,
	saveClassGrades
} from '../src/lib/server/faculty-db';
import type { SessionRecord } from '../src/lib/server/session';

function createMockClient(
	handler: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }>
) {
	return {
		query: vi.fn(async (sql: string, params?: unknown[]) => handler(sql, params)),
		release: vi.fn()
	} as unknown as PoolClient & { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
}

function createMockPool(client: PoolClient) {
	return {
		connect: vi.fn(async () => client),
		end: vi.fn(async () => {}),
		on: vi.fn()
	} as unknown as Pool & {
		connect: ReturnType<typeof vi.fn>;
		end: ReturnType<typeof vi.fn>;
		on: ReturnType<typeof vi.fn>;
	};
}

function makeLiveSession(pool: Pool): SessionRecord {
	const now = Date.now();
	return {
		id: 'sess-1',
		mode: 'live',
		faculty: {
			id: 'EMP-001',
			name: 'Peñaflor, Justino',
			department: 'College of Computer Studies',
			username: 'jpenaflor'
		},
		term: {
			sy: '2025-2026',
			sem: '2',
			semester: 'Second Semester',
			label: 'Second Semester · AY 2025-2026'
		},
		pool,
		createdAt: now,
		lastAccessedAt: now,
		expiresAt: now + 3_600_000
	};
}

describe('runWithSessionClient', () => {
	it('runs search_path and encoding setup once per pooled client and releases in finally', async () => {
		const client = createMockClient(async (sql) => {
			if (sql.toLowerCase().includes('show server_encoding')) {
				return { rows: [{ server_encoding: 'UTF8' }] };
			}
			return { rows: [{ ok: 1 }] };
		});
		const pool = createMockPool(client);

		await runWithSessionClient(pool, async (c) => c.query('SELECT 1'));
		await runWithSessionClient(pool, async (c) => c.query('SELECT 2'));

		const calls = client.query.mock.calls.map(([sql]) => String(sql).toLowerCase());
		expect(calls.filter((s) => s.includes('set search_path'))).toHaveLength(1);
		expect(calls.filter((s) => s.includes('show server_encoding'))).toHaveLength(1);
		expect(client.release).toHaveBeenCalledTimes(2);
	});
});

describe('authenticateLiveFaculty', () => {
	const dbConfig = { host: '192.168.8.10', port: 5432, database: 'dbspc', source: 'test' };

	it('authenticates mapped faculty user, formats Ñ names, and resolves active term', async () => {
		const client = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('srgb.faculty_username')) {
				return {
					rows: [
						{
							empid: 'EMP-1042 ',
							fullname: 'PEÑAFLOR, JUSTINO Ñ.',
							deptname: 'DEPARTMENT OF COMPUTER STUDIES'
						}
					]
				};
			}
			if (q.includes('srgb.semester')) {
				return { rows: [{ sy: '2025-2026', sem: '2' }] };
			}
			return { rows: [] };
		});
		const pool = createMockPool(client);

		const result = await authenticateLiveFaculty(
			dbConfig,
			{ username: 'jpenaflor', password: 'secret' },
			() => pool
		);

		expect(result.faculty).toEqual({
			id: 'EMP-1042',
			name: 'Peñaflor, Justino Ñ.',
			department: 'Department of Computer Studies',
			username: 'jpenaflor'
		});
		expect(result.term).toEqual({
			sy: '2025-2026',
			sem: '2',
			semester: 'Second Semester',
			label: 'Second Semester · AY 2025-2026'
		});
		expect(pool.end).not.toHaveBeenCalled();
	});

	it('rejects non-faculty accounts with NonFacultyAccountError (403) and closes pool', async () => {
		const client = createMockClient(async (sql) => {
			if (sql.toLowerCase().includes('show server_encoding')) {
				return { rows: [{ server_encoding: 'UTF8' }] };
			}
			return { rows: [] };
		});
		const pool = createMockPool(client);

		await expect(
			authenticateLiveFaculty(dbConfig, { username: 'registrar', password: 'secret' }, () => pool)
		).rejects.toThrowError(NonFacultyAccountError);
		expect(pool.end).toHaveBeenCalledTimes(1);
	});

	it('maps invalid pg credentials to DatabaseAuthError (401) and network failures to DatabaseUnreachableError (503)', async () => {
		const authPool = {
			connect: vi.fn(async () => {
				throw Object.assign(new Error('password authentication failed'), { code: '28P01' });
			}),
			end: vi.fn(async () => {}),
			on: vi.fn()
		} as unknown as Pool;

		await expect(
			authenticateLiveFaculty(dbConfig, { username: 'bad', password: 'wrong' }, () => authPool)
		).rejects.toThrowError(DatabaseAuthError);

		const downPool = {
			connect: vi.fn(async () => {
				throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
			}),
			end: vi.fn(async () => {}),
			on: vi.fn()
		} as unknown as Pool;

		await expect(
			authenticateLiveFaculty(dbConfig, { username: 'u', password: 'p' }, () => downPool)
		).rejects.toThrowError(DatabaseUnreachableError);
	});
});

describe('scoped faculty queries & transactional grade saving', () => {
	it('getAssignedClasses queries srgb.semsubject scoped by sy, sem, facultyid', async () => {
		const client = createMockClient(async (sql, params) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) {
				expect(params).toEqual(['2025-2026', '2', 'EMP-001']);
				return {
					rows: [
						{
							subjcode: 'CS 201 ',
							subjdesc: 'Data Structures',
							units: 3,
							section: 'A ',
							days: 'MWF',
							time: '09:00-10:00',
							room: 'ICS-201',
							maxstud: 40,
							enrolled: 25,
							graded_complete: 12
						}
					]
				};
			}
			return { rows: [] };
		});
		const session = makeLiveSession(createMockPool(client));

		const classes = await getAssignedClasses(session);
		expect(classes).toEqual([
			{
				code: 'CS 201',
				title: 'Data Structures',
				section: 'A',
				units: 3,
				schedule: 'MWF · 09:00-10:00',
				room: 'ICS-201',
				capacity: 40,
				enrolled: 25,
				gradedComplete: 12
			}
		]);
	});

	it('getClassRoster throws ForbiddenSubjectError when faculty does not own the class', async () => {
		const client = createMockClient(async (sql) => {
			if (sql.toLowerCase().includes('show server_encoding')) {
				return { rows: [{ server_encoding: 'UTF8' }] };
			}
			return { rows: [], rowCount: 0 };
		});
		const session = makeLiveSession(createMockPool(client));

		await expect(getClassRoster(session, 'NUR 201', 'A')).rejects.toThrowError(
			ForbiddenSubjectError
		);
	});

	it('saveClassGrades validates grades BEFORE opening a transaction', async () => {
		const client = createMockClient(async () => ({ rows: [] }));
		const pool = createMockPool(client);
		const session = makeLiveSession(pool);

		await expect(
			saveClassGrades(session, 'CS 201', 'A', [
				{ studid: '2024-0001', prelim1: '1.', prelim2: null, prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(InvalidGradeInputError);

		expect(pool.connect).not.toHaveBeenCalled();
	});

	it('saveClassGrades commits on success and rolls back with RowMismatchError on rowCount !== 1', async () => {
		const queries: string[] = [];
		const clientOk = createMockClient(async (sql) => {
			queries.push(sql.trim().split(/\s+/)[0].toUpperCase());
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.registration')) {
				return {
					rows: [
						{
							studid: '2024-0001',
							prelim1: '1.25',
							prelim2: '1.50',
							prelim3: null,
							prelim4: null,
							grade: '1.38',
							remarks: 'Passed'
						}
					],
					rowCount: 1
				};
			}
			return { rows: [] };
		});
		const sessionOk = makeLiveSession(createMockPool(clientOk));

		const saved = await saveClassGrades(sessionOk, 'CS 201', 'A', [
			{ studid: '2024-0001', prelim1: '1.25', prelim2: '1.50', prelim3: null, prelim4: null }
		]);
		expect(saved.updated).toBe(1);
		expect(saved.students[0].grade).toBe('1.38');
		expect(queries).toContain('BEGIN');
		expect(queries).toContain('COMMIT');

		const failQueries: string[] = [];
		const clientFail = createMockClient(async (sql) => {
			failQueries.push(sql.trim().split(/\s+/)[0].toUpperCase());
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.registration')) return { rows: [], rowCount: 0 };
			return { rows: [] };
		});
		const sessionFail = makeLiveSession(createMockPool(clientFail));

		await expect(
			saveClassGrades(sessionFail, 'CS 201', 'A', [
				{ studid: 'MISSING', prelim1: '1.25', prelim2: null, prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(RowMismatchError);
		expect(failQueries).toContain('BEGIN');
		expect(failQueries).toContain('ROLLBACK');
		expect(failQueries).not.toContain('COMMIT');
	});
});
