import pg, { type Pool, type PoolClient, type PoolConfig } from 'pg';
import { SCHOOL_ADDRESS, SCHOOL_NAME } from '../excel-export';
import {
	formatDepartmentName,
	formatFacultyName,
	GRADE_PERIODS,
	isPeriodLockedForStudent,
	isStudentRowLocked,
	validateGradeValue,
	validateRemarkValue
} from '../grades';
import type {
	AssignedClass,
	BatchSaveResponse,
	FacultyUser,
	GradeRowUpdate,
	GradeSheetMode,
	GradeSheetPayload,
	GradeSheetRow,
	GradeSheetScope,
	LockScope,
	LockSectionResponse,
	RosterStudent,
	TermInfo
} from '../types';
import type { DatabaseConfig } from './config';
import {
	getDemoAssignedClasses,
	getDemoGradeSheetData,
	getDemoRoster,
	lockDemoClass,
	saveDemoGrades
} from './demo';
import {
	AppDomainError,
	DatabaseAuthError,
	DatabaseUnreachableError,
	ForbiddenSubjectError,
	InvalidGradeInputError,
	NonFacultyAccountError,
	RowMismatchError,
	SectionLockedError
} from './errors';
import { configureClientEncoding } from './pg-encoding';
import type { SessionRecord } from './session';

export {
	AppDomainError,
	DatabaseAuthError,
	DatabaseUnreachableError,
	ForbiddenSubjectError,
	InvalidGradeInputError,
	NonFacultyAccountError,
	RowMismatchError,
	SectionLockedError
};

const SEARCH_PATH_SQL = 'SET search_path TO srgb,public,pis,ngas,fis,payroll';
const initializedClients = new WeakSet<PoolClient>();

function trimText(value: unknown): string {
	return String(value ?? '').trim();
}

function toNum(value: unknown): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function yearLabel(level: unknown): string {
	const value = Number(level);
	if (value === 1) return '1st Year';
	if (value === 2) return '2nd Year';
	if (value === 3) return '3rd Year';
	if (value === 4) return '4th Year';
	if (value === 5) return '5th Year';
	return '—';
}

function semesterLabel(sem: string): string {
	const normalized = sem.trim().toUpperCase();
	if (normalized === '1') return 'First Semester';
	if (normalized === '2') return 'Second Semester';
	if (normalized === 'S') return 'Summer';
	return `Term ${sem.trim()}`;
}

export async function runWithSessionClient<T>(
	pool: Pool,
	fn: (client: PoolClient) => Promise<T>
): Promise<T> {
	const client = await pool.connect();
	try {
		if (!initializedClients.has(client)) {
			await client.query(SEARCH_PATH_SQL);
			await configureClientEncoding(client);
			initializedClients.add(client);
		}
		return await fn(client);
	} finally {
		client.release();
	}
}

function mapConnectionError(error: unknown): Error {
	if (error instanceof AppDomainError) return error;
	const err = error as { code?: string; message?: string };
	const code = String(err?.code ?? '').toUpperCase();
	const message = String(err?.message ?? '');

	if (
		code === '28P01' ||
		code === '28000' ||
		message.toLowerCase().includes('password authentication failed')
	) {
		return new DatabaseAuthError();
	}

	if (
		code === 'ECONNREFUSED' ||
		code === 'ENOTFOUND' ||
		code === 'ETIMEDOUT' ||
		code === 'EHOSTUNREACH' ||
		code === 'ECONNRESET' ||
		code === '57P03' ||
		message.toLowerCase().includes('timeout')
	) {
		return new DatabaseUnreachableError();
	}

	return error instanceof Error ? error : new Error('Database authentication failed.');
}

function mapGradeMutationError(error: unknown): unknown {
	if (error instanceof AppDomainError) return error;
	const err = error as { code?: string; message?: string };
	if (String(err?.code ?? '').toUpperCase() === 'P0001') {
		const message = trimText(err?.message) || 'Grade update rejected by database rule.';
		const lower = message.toLowerCase();
		if (lower.includes('locked') || lower.includes('disabled')) {
			return new SectionLockedError(message);
		}
		if (lower.includes('invalid grade')) {
			return new InvalidGradeInputError(message);
		}
	}
	return error;
}

export interface LiveAuthResult {
	pool: Pool;
	faculty: FacultyUser;
	term: TermInfo;
}

export async function authenticateLiveFaculty(
	config: DatabaseConfig,
	credentials: { username: string; password: string },
	poolFactory: (options: PoolConfig) => Pool = (options) => new pg.Pool(options)
): Promise<LiveAuthResult> {
	const username = credentials.username.trim();
	const pool = poolFactory({
		host: config.host,
		port: config.port,
		database: config.database,
		user: username,
		password: credentials.password,
		max: 2,
		connectionTimeoutMillis: 7000,
		statement_timeout: 15000
	});

	pool.on?.('error', () => {
		// Prevent idle client errors from crashing the server process.
	});

	try {
		return await runWithSessionClient(pool, async (client) => {
			const profileRes = await client.query(
				`SELECT fu.empid, e.fullname, f.deptcode, d.deptname
				 FROM srgb.faculty_username fu
				 JOIN pis.employee e ON e.empid = fu.empid
				 LEFT JOIN srgb.faculty f ON f.empid = fu.empid
				 LEFT JOIN srgb.department d ON d.deptcode = f.deptcode
				 WHERE lower(fu.username) = lower(current_user)
				 LIMIT 1`
			);

			const profile = profileRes.rows[0];
			if (!profile) {
				throw new NonFacultyAccountError();
			}

			let termRow = (
				await client.query(
					'SELECT sy, sem FROM srgb.semester WHERE current ORDER BY sy DESC, sem DESC LIMIT 1'
				)
			).rows[0];
			if (!termRow) {
				termRow = (
					await client.query('SELECT sy, sem FROM srgb.semester ORDER BY sy DESC, sem DESC LIMIT 1')
				).rows[0];
			}
			if (!termRow) {
				throw new DatabaseUnreachableError('No active semester is configured in srgb.semester.');
			}

			const sy = trimText(termRow.sy);
			const sem = trimText(termRow.sem);
			const semester = semesterLabel(sem);

			const faculty: FacultyUser = {
				id: trimText(profile.empid),
				name: formatFacultyName(trimText(profile.fullname)) || username,
				department: formatDepartmentName(trimText(profile.deptname)) || 'Faculty',
				username
			};

			const term: TermInfo = {
				sy,
				sem,
				semester,
				label: `${semester} · AY ${sy}`
			};

			return { pool, faculty, term };
		});
	} catch (error) {
		await pool.end().catch(() => {});
		throw mapConnectionError(error);
	}
}

function mapAssignedClassRow(row: Record<string, unknown>): AssignedClass {
	const code = trimText(row.subjcode);
	const displayCode = trimText(row.subjcodedsp) || code;
	const units = toNum(row.units);
	const hoursPerWeek =
		row.subjlec !== undefined && row.subjlec !== null ? toNum(row.subjlec) : units;
	const deptCollege = trimText(row.deptcoll);
	const deanName = formatFacultyName(trimText(row.deanname));

	return {
		code,
		displayCode,
		title: trimText(row.subjdesc),
		section: trimText(row.section),
		units,
		hoursPerWeek,
		schedule: [trimText(row.days), trimText(row.time)].filter(Boolean).join(' · '),
		room: trimText(row.room),
		capacity: toNum(row.maxstud),
		enrolled: toNum(row.enrolled),
		gradedComplete: toNum(row.graded_complete),
		deptCollege: deptCollege || undefined,
		deanName: deanName || undefined,
		locked: Boolean(row.locked ?? false),
		lockGraduating: Boolean(row.lock_graduating ?? false),
		periodLocks: {
			prelim: Boolean(row.prelim_lock ?? false),
			midterm: Boolean(row.midterm_lock ?? false),
			prefinal: Boolean(row.prefinal_lock ?? false),
			final: Boolean(row.final_lock ?? false)
		}
	};
}

async function queryAssignedClasses(
	client: PoolClient,
	session: SessionRecord,
	filter?: { code: string; section: string }
): Promise<AssignedClass[]> {
	const params: unknown[] = [session.term.sy, session.term.sem, session.faculty.id];
	const sectionFilter = filter
		? ' AND trim(ss.subjcode) = trim($4) AND trim(ss.section) = trim($5)'
		: '';
	if (filter) {
		params.push(filter.code, filter.section);
	}

	const res = await client.query(
		`SELECT ss.subjcode,
		        coalesce(nullif(trim(subj.subjcodedsp), ''), trim(ss.subjcode)) AS subjcodedsp,
		        subj.subjdesc,
		        coalesce(subj.subjcredit, 0) AS units,
		        coalesce(subj.subjlec, subj.subjhrs, subj.subjcredit, 0) AS subjlec,
		        ss.section, ss.days, ss.time, ss.room, ss.maxstud,
		        trim(coalesce(d2.deptcoll, '')) AS deptcoll,
		        trim(coalesce(e_dean.fullname, '')) AS deanname,
		        coalesce(ss."lock", false) AS locked,
		        coalesce(ss.lockgraduating, false) AS lock_graduating,
		        coalesce(ss.prelimlock, false) AS prelim_lock,
		        coalesce(ss.midtermlock, false) AS midterm_lock,
		        coalesce(ss.prefinallock, false) AS prefinal_lock,
		        coalesce(ss.finallock, false) AS final_lock,
		        count(r.studid)::int AS enrolled,
		        count(r.studid) FILTER (
		          WHERE nullif(trim(coalesce(r.grade, '')), '') IS NOT NULL
		             OR (
		               nullif(trim(coalesce(r.prelim1, '')), '') IS NOT NULL AND
		               nullif(trim(coalesce(r.prelim2, '')), '') IS NOT NULL AND
		               nullif(trim(coalesce(r.prelim3, '')), '') IS NOT NULL AND
		               nullif(trim(coalesce(r.prelim4, '')), '') IS NOT NULL
		             )
		        )::int AS graded_complete
		 FROM srgb.semsubject ss
		 JOIN srgb.subject subj ON trim(subj.subjcode) = trim(ss.subjcode)
		 LEFT JOIN srgb.department d2 ON trim(d2.deptcode) = trim(subj.subjdept)
		 LEFT JOIN srgb.faculty f ON trim(f.empid) = trim(ss.facultyid)
		 LEFT JOIN srgb.department d1 ON trim(d1.deptcode) = trim(f.deptcode)
		 LEFT JOIN srgb.college col ON trim(col.collcode) = coalesce(nullif(trim(d1.deptcoll), ''), trim(d2.deptcoll))
		 LEFT JOIN pis.employee e_dean ON trim(e_dean.empid) = trim(col.colldean)
		 LEFT JOIN srgb.registration r
		   ON r.sy = ss.sy AND r.sem = ss.sem AND trim(r.subjcode) = trim(ss.subjcode) AND trim(r.section) = trim(ss.section)
		 WHERE ss.sy = $1 AND ss.sem = $2 AND trim(ss.facultyid) = trim($3)${sectionFilter}
		 GROUP BY ss.subjcode, subj.subjcodedsp, subj.subjdesc, subj.subjcredit, subj.subjlec, subj.subjhrs,
		          ss.section, ss.days, ss.time, ss.room, ss.maxstud,
		          d2.deptcoll, e_dean.fullname,
		          ss."lock", ss.lockgraduating, ss.prelimlock, ss.midtermlock, ss.prefinallock, ss.finallock
		 ORDER BY ss.subjcode, ss.section`,
		params
	);

	return res.rows.map(mapAssignedClassRow);
}

export async function getAssignedClasses(session: SessionRecord): Promise<AssignedClass[]> {
	if (session.mode === 'demo') {
		return getDemoAssignedClasses(session.demoState!);
	}

	return runWithSessionClient(session.pool!, async (client) =>
		queryAssignedClasses(client, session)
	);
}

interface SubjectLockState {
	locked: boolean;
	lockGraduating: boolean;
	deptCollege?: string;
	periodLocks: {
		prelim: boolean;
		midterm: boolean;
		prefinal: boolean;
		final: boolean;
	};
}

async function verifySubjectOwnership(
	client: PoolClient,
	session: SessionRecord,
	code: string,
	section: string
): Promise<SubjectLockState> {
	const check = await client.query(
		`SELECT 1,
		        coalesce(ss."lock", false) AS locked,
		        coalesce(ss.lockgraduating, false) AS lock_graduating,
		        coalesce(ss.prelimlock, false) AS prelim_lock,
		        coalesce(ss.midtermlock, false) AS midterm_lock,
		        coalesce(ss.prefinallock, false) AS prefinal_lock,
		        coalesce(ss.finallock, false) AS final_lock,
		        trim(coalesce(d2.deptcoll, '')) AS deptcoll
		 FROM srgb.semsubject ss
		 LEFT JOIN srgb.subject subj ON trim(subj.subjcode) = trim(ss.subjcode)
		 LEFT JOIN srgb.department d2 ON trim(d2.deptcode) = trim(subj.subjdept)
		 WHERE ss.sy = $1 AND ss.sem = $2 AND trim(ss.facultyid) = trim($3)
		   AND trim(ss.subjcode) = trim($4) AND trim(ss.section) = trim($5)
		 LIMIT 1`,
		[session.term.sy, session.term.sem, session.faculty.id, code, section]
	);
	if (!check.rowCount) {
		throw new ForbiddenSubjectError();
	}
	const row = check.rows[0] ?? {};
	const deptCollege = trimText(row.deptcoll);
	return {
		locked: Boolean(row.locked ?? false),
		lockGraduating: Boolean(row.lock_graduating ?? false),
		deptCollege: deptCollege || undefined,
		periodLocks: {
			prelim: Boolean(row.prelim_lock ?? false),
			midterm: Boolean(row.midterm_lock ?? false),
			prefinal: Boolean(row.prefinal_lock ?? false),
			final: Boolean(row.final_lock ?? false)
		}
	};
}

function normalizeComparableGrade(value: unknown): string | null {
	const trimmed = trimText(value);
	if (trimmed === '') return null;
	return trimmed.toUpperCase() === 'FA' ? 'FA' : trimmed;
}

async function queryClassRoster(
	client: PoolClient,
	session: SessionRecord,
	code: string,
	section: string
): Promise<RosterStudent[]> {
	const res = await client.query(
		`SELECT r.studid, s.studlastname, s.studfirstname, s.studmidname,
		        ss2.studlevel, p.progdesc,
		        coalesce(ss2.graduating, false) AS graduating,
		        coalesce(ss2.registered, false) AS registered,
		        r.prelim1, r.prelim2, r.prelim3, r.prelim4, r.grade, r.remarks
		 FROM srgb.semsubject ss
		 JOIN srgb.registration r
		   ON r.sy = ss.sy AND r.sem = ss.sem AND trim(r.subjcode) = trim(ss.subjcode) AND trim(r.section) = trim(ss.section)
		 JOIN srgb.student s ON trim(s.studid) = trim(r.studid)
		 LEFT JOIN srgb.semstudent ss2
		   ON ss2.sy = r.sy AND ss2.sem = r.sem AND trim(ss2.studid) = trim(r.studid)
		 LEFT JOIN srgb.program p ON trim(p.progcode) = trim(ss2.studmajor)
		 WHERE ss.sy = $1 AND ss.sem = $2 AND trim(ss.facultyid) = trim($3)
		   AND trim(ss.subjcode) = trim($4) AND trim(ss.section) = trim($5)
		 ORDER BY s.studlastname, s.studfirstname`,
		[session.term.sy, session.term.sem, session.faculty.id, code, section]
	);

	return res.rows.map((row) => ({
		id: trimText(row.studid),
		name: [trimText(row.studlastname), trimText(row.studfirstname), trimText(row.studmidname)]
			.filter(Boolean)
			.join(', '),
		program: trimText(row.progdesc),
		year: yearLabel(row.studlevel),
		graduating: Boolean(row.graduating ?? false),
		registered: Boolean(row.registered ?? false),
		prelim: trimText(row.prelim1) || undefined,
		midterm: trimText(row.prelim2) || undefined,
		prefinal: trimText(row.prelim3) || undefined,
		final: trimText(row.prelim4) || undefined,
		grade: trimText(row.grade) || undefined,
		remark: trimText(row.remarks) || undefined
	}));
}

export async function getClassRoster(
	session: SessionRecord,
	code: string,
	section: string
): Promise<RosterStudent[]> {
	if (session.mode === 'demo') {
		return getDemoRoster(session.demoState!, code, section);
	}

	return runWithSessionClient(session.pool!, async (client) => {
		await verifySubjectOwnership(client, session, code, section);
		return queryClassRoster(client, session, code, section);
	});
}

function validateBatchRows(rows: GradeRowUpdate[]): GradeRowUpdate[] {
	if (!Array.isArray(rows) || rows.length === 0) {
		throw new InvalidGradeInputError('At least one student grade row is required.');
	}

	return rows.map((row) => {
		const studid = trimText(row?.studid);
		if (!studid) {
			throw new InvalidGradeInputError('Each grade update must include a student ID.');
		}

		const p1 = validateGradeValue(row.prelim1);
		const p2 = validateGradeValue(row.prelim2);
		const p3 = validateGradeValue(row.prelim3);
		const p4 = validateGradeValue(row.prelim4);

		for (const check of [p1, p2, p3, p4]) {
			if (!check.ok) {
				throw new InvalidGradeInputError(check.error);
			}
		}

		const validated: GradeRowUpdate = {
			studid,
			prelim1: p1.ok ? p1.value : null,
			prelim2: p2.ok ? p2.value : null,
			prelim3: p3.ok ? p3.value : null,
			prelim4: p4.ok ? p4.value : null
		};

		if (row.remarks !== undefined) {
			const remarkCheck = validateRemarkValue(row.remarks);
			if (!remarkCheck.ok) {
				throw new InvalidGradeInputError(remarkCheck.error);
			}
			validated.remarks = remarkCheck.value;
		}

		return validated;
	});
}

export async function saveClassGrades(
	session: SessionRecord,
	code: string,
	section: string,
	rows: GradeRowUpdate[]
): Promise<BatchSaveResponse> {
	if (session.mode === 'demo') {
		return saveDemoGrades(session.demoState!, code, section, rows);
	}

	const validatedRows = validateBatchRows(rows);

	return runWithSessionClient(session.pool!, async (client) => {
		await client.query('BEGIN');
		try {
			const lockState = await verifySubjectOwnership(client, session, code, section);
			if (lockState.locked) {
				throw new SectionLockedError('All grades in this section are locked.');
			}

			const needsRowLevelGuard =
				lockState.lockGraduating ||
				lockState.deptCollege?.trim().toUpperCase() === 'GS' ||
				Object.values(lockState.periodLocks).some(Boolean);

			if (needsRowLevelGuard) {
				const existingRes = await client.query(
					`SELECT trim(r.studid) AS studid,
					        r.prelim1, r.prelim2, r.prelim3, r.prelim4,
					        coalesce(ss2.graduating, false) AS graduating
					 FROM srgb.registration r
					 LEFT JOIN srgb.semstudent ss2
					   ON ss2.sy = r.sy AND ss2.sem = r.sem AND trim(ss2.studid) = trim(r.studid)
					 WHERE r.sy = $1 AND r.sem = $2
					   AND trim(r.subjcode) = trim($3)
					   AND trim(r.section) = trim($4)
					   AND trim(r.studid) = ANY($5::text[])`,
					[
						session.term.sy,
						session.term.sem,
						code,
						section,
						validatedRows.map((r) => r.studid)
					]
				);
				const existingById = new Map(
					existingRes.rows.map((r) => [trimText(r.studid), r])
				);

				for (const row of validatedRows) {
					const existing = existingById.get(row.studid);
					if (!existing) {
						throw new RowMismatchError();
					}
					const studentFlags = { graduating: Boolean(existing.graduating ?? false) };
					const rowLock = isStudentRowLocked(lockState, studentFlags);
					if (rowLock.locked) {
						throw new SectionLockedError(rowLock.reason);
					}

					const incomingByPeriod: Record<string, string | null> = {
						prelim: row.prelim1,
						midterm: row.prelim2,
						prefinal: row.prelim3,
						final: row.prelim4
					};
					const existingByPeriod: Record<string, string | null> = {
						prelim: normalizeComparableGrade(existing.prelim1),
						midterm: normalizeComparableGrade(existing.prelim2),
						prefinal: normalizeComparableGrade(existing.prelim3),
						final: normalizeComparableGrade(existing.prelim4)
					};

					for (const period of GRADE_PERIODS) {
						if (existingByPeriod[period.key] !== incomingByPeriod[period.key]) {
							const periodLock = isPeriodLockedForStudent(lockState, studentFlags, period.key);
							if (periodLock.locked) {
								throw new SectionLockedError(periodLock.reason);
							}
						}
					}
				}
			}

			const updatedStudents: RosterStudent[] = [];
			for (const row of validatedRows) {
				const includeRemarks = row.remarks !== undefined;
				const result = includeRemarks
					? await client.query(
							`UPDATE srgb.registration
							 SET prelim1 = $1, prelim2 = $2, prelim3 = $3, prelim4 = $4, remarks = $5
							 WHERE sy = $6 AND sem = $7
							   AND trim(studid) = trim($8)
							   AND trim(subjcode) = trim($9)
							   AND trim(section) = trim($10)
							 RETURNING studid, prelim1, prelim2, prelim3, prelim4, grade, remarks`,
							[
								row.prelim1,
								row.prelim2,
								row.prelim3,
								row.prelim4,
								row.remarks,
								session.term.sy,
								session.term.sem,
								row.studid,
								code,
								section
							]
						)
					: await client.query(
							`UPDATE srgb.registration
							 SET prelim1 = $1, prelim2 = $2, prelim3 = $3, prelim4 = $4
							 WHERE sy = $5 AND sem = $6
							   AND trim(studid) = trim($7)
							   AND trim(subjcode) = trim($8)
							   AND trim(section) = trim($9)
							 RETURNING studid, prelim1, prelim2, prelim3, prelim4, grade, remarks`,
							[
								row.prelim1,
								row.prelim2,
								row.prelim3,
								row.prelim4,
								session.term.sy,
								session.term.sem,
								row.studid,
								code,
								section
							]
						);

				if (result.rowCount !== 1) {
					throw new RowMismatchError();
				}

				const saved = result.rows[0];
				updatedStudents.push({
					id: trimText(saved.studid) || row.studid,
					name: '',
					program: '',
					year: '',
					prelim: trimText(saved.prelim1) || undefined,
					midterm: trimText(saved.prelim2) || undefined,
					prefinal: trimText(saved.prelim3) || undefined,
					final: trimText(saved.prelim4) || undefined,
					grade: trimText(saved.grade) || undefined,
					remark: trimText(saved.remarks) || undefined
				});
			}

			await client.query('COMMIT');
			return {
				ok: true,
				updated: updatedStudents.length,
				students: updatedStudents
			};
		} catch (error) {
			await client.query('ROLLBACK').catch(() => {});
			throw mapGradeMutationError(error);
		}
	});
}

export async function lockAssignedClass(
	session: SessionRecord,
	code: string,
	section: string,
	scope: LockScope
): Promise<LockSectionResponse> {
	if (scope !== 'all' && scope !== 'graduating') {
		throw new InvalidGradeInputError('Lock scope must be "all" or "graduating".');
	}

	if (session.mode === 'demo') {
		return lockDemoClass(session.demoState!, code, section, scope);
	}

	return runWithSessionClient(session.pool!, async (client) => {
		await client.query('BEGIN');
		try {
			await verifySubjectOwnership(client, session, code, section);

			// One-way lock only: faculty cannot unlock (Registrar/Admin only).
			const updateSql =
				scope === 'all'
					? `UPDATE srgb.semsubject
					   SET "lock" = true
					   WHERE sy = $1 AND sem = $2
					     AND trim(facultyid) = trim($3)
					     AND trim(subjcode) = trim($4)
					     AND trim(section) = trim($5)
					   RETURNING coalesce("lock", false) AS locked,
					             coalesce(lockgraduating, false) AS lock_graduating`
					: `UPDATE srgb.semsubject
					   SET lockgraduating = true
					   WHERE sy = $1 AND sem = $2
					     AND trim(facultyid) = trim($3)
					     AND trim(subjcode) = trim($4)
					     AND trim(section) = trim($5)
					   RETURNING coalesce("lock", false) AS locked,
					             coalesce(lockgraduating, false) AS lock_graduating`;

			const res = await client.query(updateSql, [
				session.term.sy,
				session.term.sem,
				session.faculty.id,
				code,
				section
			]);
			if (res.rowCount !== 1) {
				throw new RowMismatchError('Could not lock this section. Please reload and try again.');
			}

			await client.query('COMMIT');
			const saved = res.rows[0];
			return {
				ok: true,
				code: trimText(code),
				section: trimText(section),
				locked: Boolean(saved.locked),
				lockGraduating: Boolean(saved.lock_graduating)
			};
		} catch (error) {
			await client.query('ROLLBACK').catch(() => {});
			throw mapGradeMutationError(error);
		}
	});
}

export async function getGradeSheetData(
	session: SessionRecord,
	code: string,
	section: string,
	mode: GradeSheetMode,
	scope: GradeSheetScope
): Promise<GradeSheetPayload> {
	if (mode !== 'raw' && mode !== 'cumulative') {
		throw new InvalidGradeInputError('Grade sheet mode must be "raw" or "cumulative".');
	}
	if (scope !== 'all' && scope !== 'graduating') {
		throw new InvalidGradeInputError('Grade sheet scope must be "all" or "graduating".');
	}

	if (session.mode === 'demo') {
		return getDemoGradeSheetData(
			session.demoState!,
			session.faculty,
			session.term,
			code,
			section,
			mode,
			scope
		);
	}

	return runWithSessionClient(session.pool!, async (client) => {
		const matched = await queryAssignedClasses(client, session, { code, section });
		const activeClass = matched[0];
		if (!activeClass) {
			throw new ForbiddenSubjectError();
		}

		let rows: GradeSheetRow[];
		if (mode === 'cumulative') {
			const res = await client.query(
				`SELECT cg.studid, cg.studfullname, cg.prelim, cg.midterm, cg.prefinal, cg.finalgrade, cg.remarks,
				        coalesce(semst.graduating, false) AS graduating
				 FROM srgb.get_cumulativegrade($1::bpchar, $2::bpchar, $3::bpchar, $4::bpchar) cg
				 LEFT JOIN srgb.semstudent semst
				   ON trim(semst.studid) = trim(cg.studid) AND trim(semst.sy) = trim($1) AND trim(semst.sem) = trim($2)
				 ${scope === 'graduating' ? 'WHERE coalesce(semst.graduating, false) = true' : ''}`,
				[session.term.sy, session.term.sem, activeClass.code, activeClass.section]
			);

			rows = res.rows
				.map((row) => ({
					id: trimText(row.studid),
					name: trimText(row.studfullname),
					graduating: Boolean(row.graduating ?? false),
					prelim: trimText(row.prelim),
					midterm: trimText(row.midterm),
					prefinal: trimText(row.prefinal),
					final: '',
					finalGrade: trimText(row.finalgrade),
					remark: trimText(row.remarks)
				}))
				.filter((row) => scope === 'all' || row.graduating);
		} else {
			const roster = await queryClassRoster(client, session, activeClass.code, activeClass.section);
			rows = roster
				.filter((student) => scope === 'all' || Boolean(student.graduating))
				.map((student) => ({
					id: student.id,
					name: student.name,
					graduating: Boolean(student.graduating),
					prelim: student.prelim ?? '',
					midterm: student.midterm ?? '',
					prefinal: student.prefinal ?? '',
					final: student.final ?? '',
					finalGrade: student.grade ?? '',
					remark: student.remark ?? ''
				}));
		}

		const isDraft =
			scope === 'graduating'
				? !(Boolean(activeClass.locked) || Boolean(activeClass.lockGraduating))
				: !Boolean(activeClass.locked);

		return {
			mode,
			scope,
			isDraft,
			printedAt: new Date().toISOString(),
			schoolName: SCHOOL_NAME,
			schoolAddress: SCHOOL_ADDRESS,
			activeClass,
			term: session.term,
			faculty: session.faculty,
			rows
		};
	});
}
