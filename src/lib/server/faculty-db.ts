import pg, { type Pool, type PoolClient, type PoolConfig } from 'pg';
import { formatDepartmentName, formatFacultyName, validateGradeValue } from '../grades';
import type {
	AssignedClass,
	BatchSaveResponse,
	FacultyUser,
	GradeRowUpdate,
	RosterStudent,
	TermInfo
} from '../types';
import type { DatabaseConfig } from './config';
import { getDemoAssignedClasses, getDemoRoster, saveDemoGrades } from './demo';
import {
	AppDomainError,
	DatabaseAuthError,
	DatabaseUnreachableError,
	ForbiddenSubjectError,
	InvalidGradeInputError,
	NonFacultyAccountError,
	RowMismatchError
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
	RowMismatchError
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

export async function getAssignedClasses(session: SessionRecord): Promise<AssignedClass[]> {
	if (session.mode === 'demo') {
		return getDemoAssignedClasses(session.demoState!);
	}

	return runWithSessionClient(session.pool!, async (client) => {
		const res = await client.query(
			`SELECT ss.subjcode, subj.subjdesc, coalesce(subj.subjcredit, 0) AS units,
			        ss.section, ss.days, ss.time, ss.room, ss.maxstud,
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
			 LEFT JOIN srgb.registration r
			   ON r.sy = ss.sy AND r.sem = ss.sem AND trim(r.subjcode) = trim(ss.subjcode) AND trim(r.section) = trim(ss.section)
			 WHERE ss.sy = $1 AND ss.sem = $2 AND trim(ss.facultyid) = trim($3)
			 GROUP BY ss.subjcode, subj.subjdesc, subj.subjcredit, ss.section, ss.days, ss.time, ss.room, ss.maxstud
			 ORDER BY ss.subjcode, ss.section`,
			[session.term.sy, session.term.sem, session.faculty.id]
		);

		return res.rows.map((row) => ({
			code: trimText(row.subjcode),
			title: trimText(row.subjdesc),
			section: trimText(row.section),
			units: toNum(row.units),
			schedule: [trimText(row.days), trimText(row.time)].filter(Boolean).join(' · '),
			room: trimText(row.room),
			capacity: toNum(row.maxstud),
			enrolled: toNum(row.enrolled),
			gradedComplete: toNum(row.graded_complete)
		}));
	});
}

async function verifySubjectOwnership(
	client: PoolClient,
	session: SessionRecord,
	code: string,
	section: string
): Promise<void> {
	const check = await client.query(
		`SELECT 1
		 FROM srgb.semsubject ss
		 WHERE ss.sy = $1 AND ss.sem = $2 AND trim(ss.facultyid) = trim($3)
		   AND trim(ss.subjcode) = trim($4) AND trim(ss.section) = trim($5)
		 LIMIT 1`,
		[session.term.sy, session.term.sem, session.faculty.id, code, section]
	);
	if (!check.rowCount) {
		throw new ForbiddenSubjectError();
	}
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

		const res = await client.query(
			`SELECT r.studid, s.studlastname, s.studfirstname, s.studmidname,
			        ss2.studlevel, p.progdesc,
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
			prelim: trimText(row.prelim1) || undefined,
			midterm: trimText(row.prelim2) || undefined,
			prefinal: trimText(row.prelim3) || undefined,
			final: trimText(row.prelim4) || undefined,
			grade: trimText(row.grade) || undefined,
			remark: trimText(row.remarks) || undefined
		}));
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

		return {
			studid,
			prelim1: p1.ok ? p1.value : null,
			prelim2: p2.ok ? p2.value : null,
			prelim3: p3.ok ? p3.value : null,
			prelim4: p4.ok ? p4.value : null
		};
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
			await verifySubjectOwnership(client, session, code, section);

			const updatedStudents: RosterStudent[] = [];
			for (const row of validatedRows) {
				const result = await client.query(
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
			throw error;
		}
	});
}
