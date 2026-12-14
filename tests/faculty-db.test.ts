import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
	authenticateLiveFaculty,
	DatabaseAuthError,
	DatabaseUnreachableError,
	ForbiddenSubjectError,
	getAssignedClasses,
	getClassRoster,
	getGradeSheetData,
	InvalidGradeInputError,
	lockAssignedClass,
	NonFacultyAccountError,
	RowMismatchError,
	runWithSessionClient,
	saveClassGrades,
	SectionLockedError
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
							subjcodedsp: 'CS 201L ',
							subjdesc: 'Data Structures',
							units: 3,
							subjlec: 5,
							section: 'A ',
							days: 'MWF',
							time: '09:00-10:00',
							room: 'ICS-201',
							maxstud: 40,
							deptcoll: 'CCS ',
							deanname: 'VILLAROSA, ELENA M.',
							locked: false,
							lock_graduating: true,
							prelim_lock: true,
							midterm_lock: false,
							prefinal_lock: false,
							final_lock: false,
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
				displayCode: 'CS 201L',
				title: 'Data Structures',
				section: 'A',
				units: 3,
				hoursPerWeek: 5,
				schedule: 'MWF · 09:00-10:00',
				room: 'ICS-201',
				capacity: 40,
				enrolled: 25,
				gradedComplete: 12,
				deptCollege: 'CCS',
				deanName: 'Villarosa, Elena M.',
				locked: false,
				lockGraduating: true,
				periodLocks: {
					prelim: true,
					midterm: false,
					prefinal: false,
					final: false
				}
			}
		]);
	});

	it('getClassRoster maps graduating and registered flags from srgb.semstudent', async () => {
		const client = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('select 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('from srgb.semsubject ss')) {
				return {
					rows: [
						{
							studid: '2024-0001 ',
							studlastname: 'PEÑAFLOR',
							studfirstname: 'ANA',
							studmidname: 'M.',
							studlevel: 4,
							progdesc: 'BSCS',
							graduating: true,
							registered: true,
							prelim1: '1.50',
							prelim2: 'FA',
							prelim3: null,
							prelim4: null,
							grade: 'FA',
							remarks: 'Absences'
						}
					]
				};
			}
			return { rows: [] };
		});
		const session = makeLiveSession(createMockPool(client));

		const roster = await getClassRoster(session, 'CS 201', 'A');
		expect(roster).toEqual([
			{
				id: '2024-0001',
				name: 'PEÑAFLOR, ANA, M.',
				program: 'BSCS',
				year: '4th Year',
				graduating: true,
				registered: true,
				prelim: '1.50',
				midterm: 'FA',
				prefinal: undefined,
				final: undefined,
				grade: 'FA',
				remark: 'Absences'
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

	it('saveClassGrades accepts FA, updates remarks only when supplied, and rejects >30-char remarks', async () => {
		const updateCalls: Array<{ sql: string; params: unknown[] | undefined }> = [];
		const client = createMockClient(async (sql, params) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.registration')) {
				updateCalls.push({ sql, params });
				return {
					rows: [
						{
							studid: String(params?.[params.length - 3] ?? ''),
							prelim1: params?.[0] ?? null,
							prelim2: params?.[1] ?? null,
							prelim3: params?.[2] ?? null,
							prelim4: params?.[3] ?? null,
							grade: 'FA',
							remarks: q.includes('remarks = $5') ? params?.[4] ?? null : 'Kept Existing'
						}
					],
					rowCount: 1
				};
			}
			return { rows: [] };
		});
		const session = makeLiveSession(createMockPool(client));

		await expect(
			saveClassGrades(session, 'CS 201', 'A', [
				{
					studid: '2024-0001',
					prelim1: '1.50',
					prelim2: null,
					prelim3: null,
					prelim4: null,
					remarks: 'x'.repeat(31)
				}
			])
		).rejects.toThrowError(InvalidGradeInputError);

		const res = await saveClassGrades(session, 'CS 201', 'A', [
			{ studid: '2024-0001', prelim1: 'fa', prelim2: null, prelim3: null, prelim4: null },
			{
				studid: '2024-0002',
				prelim1: '1.50',
				prelim2: 'FA',
				prelim3: null,
				prelim4: null,
				remarks: 'Failure due to Absences'
			}
		]);

		expect(res.updated).toBe(2);
		expect(updateCalls[0].sql.toLowerCase()).not.toContain('remarks = $5');
		expect(updateCalls[0].params?.[0]).toBe('FA');
		expect(res.students[0].remark).toBe('Kept Existing');

		expect(updateCalls[1].sql.toLowerCase()).toContain('remarks = $5');
		expect(updateCalls[1].params?.[4]).toBe('Failure due to Absences');
		expect(res.students[1].remark).toBe('Failure due to Absences');
	});

	it('saveClassGrades maps PostgreSQL P0001 lock and invalid-grade trigger exceptions cleanly', async () => {
		const lockedClient = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.registration')) {
				throw Object.assign(new Error('Graduating grades are locked.'), { code: 'P0001' });
			}
			return { rows: [] };
		});
		await expect(
			saveClassGrades(makeLiveSession(createMockPool(lockedClient)), 'CS 201', 'A', [
				{ studid: '2024-0001', prelim1: '1.50', prelim2: null, prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(SectionLockedError);

		const invalidClient = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.registration')) {
				throw Object.assign(new Error('Invalid grade value for student.'), { code: 'P0001' });
			}
			return { rows: [] };
		});
		await expect(
			saveClassGrades(makeLiveSession(createMockPool(invalidClient)), 'CS 201', 'A', [
				{ studid: '2024-0001', prelim1: '1.50', prelim2: null, prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(InvalidGradeInputError);

		const semesterDisabledClient = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('select 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.semsubject')) {
				throw Object.assign(
					new Error('Data modification for this semester has been disabled. Please call the System Administrator.'),
					{ code: 'P0001' }
				);
			}
			return { rows: [] };
		});
		await expect(
			lockAssignedClass(makeLiveSession(createMockPool(semesterDisabledClient)), 'CS 201', 'A', 'all')
		).rejects.toThrowError(SectionLockedError);
	});

	it('saveClassGrades enforces section lock and GS prelim/prefinal guards in live mode before updating', async () => {
		const updateSpy = vi.fn();
		const lockedSectionClient = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) {
				return { rows: [{ locked: true, lock_graduating: false, deptcoll: 'CCS' }], rowCount: 1 };
			}
			if (q.includes('update srgb.registration')) {
				updateSpy();
			}
			return { rows: [] };
		});

		await expect(
			saveClassGrades(makeLiveSession(createMockPool(lockedSectionClient)), 'CS 201', 'A', [
				{ studid: '2024-0001', prelim1: '1.50', prelim2: null, prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(SectionLockedError);
		expect(updateSpy).not.toHaveBeenCalled();

		const gsClient = createMockClient(async (sql) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject')) {
				return {
					rows: [
						{
							locked: false,
							lock_graduating: false,
							prelim_lock: false,
							midterm_lock: false,
							prefinal_lock: false,
							final_lock: false,
							deptcoll: 'GS'
						}
					],
					rowCount: 1
				};
			}
			if (q.includes('from srgb.registration')) {
				return {
					rows: [
						{
							studid: '2024-0001',
							prelim1: null,
							prelim2: '1.50',
							prelim3: null,
							prelim4: null,
							graduating: false
						}
					],
					rowCount: 1
				};
			}
			if (q.includes('update srgb.registration')) {
				updateSpy();
			}
			return { rows: [] };
		});

		await expect(
			saveClassGrades(makeLiveSession(createMockPool(gsClient)), 'MS 501', 'A', [
				{ studid: '2024-0001', prelim1: '1.25', prelim2: '1.50', prelim3: null, prelim4: null }
			])
		).rejects.toThrowError(SectionLockedError);
		expect(updateSpy).not.toHaveBeenCalled();
	});

	it('lockAssignedClass performs one-way scoped lock updates for all and graduating', async () => {
		const executedSql: string[] = [];
		const client = createMockClient(async (sql) => {
			executedSql.push(sql);
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('select 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
			if (q.includes('update srgb.semsubject')) {
				if (q.includes('lockgraduating = true')) {
					return { rows: [{ locked: false, lock_graduating: true }], rowCount: 1 };
				}
				return { rows: [{ locked: true, lock_graduating: true }], rowCount: 1 };
			}
			return { rows: [] };
		});
		const session = makeLiveSession(createMockPool(client));

		const gradRes = await lockAssignedClass(session, 'CS 201', 'A', 'graduating');
		expect(gradRes).toEqual({
			ok: true,
			code: 'CS 201',
			section: 'A',
			locked: false,
			lockGraduating: true
		});

		const allRes = await lockAssignedClass(session, 'CS 201', 'A', 'all');
		expect(allRes).toEqual({
			ok: true,
			code: 'CS 201',
			section: 'A',
			locked: true,
			lockGraduating: true
		});
		expect(executedSql.some((s) => s.toLowerCase().includes('= false'))).toBe(false);
	});

	it('getGradeSheetData returns cumulative rows from srgb.get_cumulativegrade with exact isDraft rules', async () => {
		const client = createMockClient(async (sql, params) => {
			const q = sql.toLowerCase();
			if (q.includes('show server_encoding')) return { rows: [{ server_encoding: 'UTF8' }] };
			if (q.includes('from srgb.semsubject ss')) {
				return {
					rows: [
						{
							subjcode: 'CS 201',
							subjcodedsp: 'CS 201',
							subjdesc: 'Data Structures',
							units: 3,
							subjlec: 3,
							section: 'A',
							days: 'MWF',
							time: '09:00-10:00',
							room: 'ICS-201',
							maxstud: 40,
							deptcoll: 'CCS',
							deanname: 'VILLAROSA, ELENA M.',
							locked: false,
							lock_graduating: true,
							prelim_lock: false,
							midterm_lock: false,
							prefinal_lock: false,
							final_lock: false,
							enrolled: 2,
							graded_complete: 2
						}
					]
				};
			}
			if (q.includes('srgb.get_cumulativegrade')) {
				expect(q).toContain('$1::bpchar, $2::bpchar, $3::bpchar, $4::bpchar');
				expect(q).toContain('trim(semst.sy) = trim($1)');
				expect(params).toEqual(['2025-2026', '2', 'CS 201', 'A']);
				return {
					rows: [
						{
							studid: '2024-0001',
							studfullname: 'Bautista, Carlo',
							prelim: '1.5',
							midterm: '1.6',
							prefinal: '1.5',
							finalgrade: '1.3',
							remarks: 'Passed',
							graduating: true
						},
						{
							studid: '2024-0002',
							studfullname: 'Castañeda, Clarisse',
							prelim: '1.75',
							midterm: '1.6',
							prefinal: '',
							finalgrade: '',
							remarks: '',
							graduating: false
						}
					]
				};
			}
			return { rows: [] };
		});
		const session = makeLiveSession(createMockPool(client));

		const gradSheet = await getGradeSheetData(session, 'CS 201', 'A', 'cumulative', 'graduating');
		expect(gradSheet.isDraft).toBe(false); // lockGraduating is true -> graduating print is official
		expect(gradSheet.schoolName).toBe("St. Peter's College");
		expect(gradSheet.rows).toHaveLength(1);
		expect(gradSheet.rows[0].id).toBe('2024-0001');
		expect(gradSheet.rows[0].finalGrade).toBe('1.3');

		const allSheet = await getGradeSheetData(session, 'CS 201', 'A', 'cumulative', 'all');
		expect(allSheet.isDraft).toBe(true); // locked is false -> print all is still DRAFT
		expect(allSheet.rows).toHaveLength(2);
	});
});
