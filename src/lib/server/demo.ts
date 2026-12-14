import { SCHOOL_ADDRESS, SCHOOL_NAME } from '../excel-export';
import {
	computeDemoComputedGrade,
	convertRawToCumulative,
	GRADE_PERIODS,
	isPeriodLockedForStudent,
	isStudentRowLocked,
	validateGradeValue,
	validateRemarkValue
} from '../grades';
import type {
	AssignedClass,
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
import {
	ForbiddenSubjectError,
	InvalidGradeInputError,
	RowMismatchError,
	SectionLockedError
} from './errors';

export const DEMO_FACULTY: FacultyUser = {
	id: 'EMP-1042',
	name: 'Prof. Justino Abellanosa',
	department: 'College of Computer Studies',
	username: 'jabellanosa'
};

export const DEMO_TERM: TermInfo = {
	sy: '2025-2026',
	sem: '2',
	semester: 'Second Semester',
	label: 'Second Semester · AY 2025-2026'
};

interface DemoClassRecord {
	facultyId: string;
	meta: Omit<AssignedClass, 'enrolled' | 'gradedComplete'>;
	students: RosterStudent[];
}

export interface DemoStore {
	facultyId: string;
	classes: Map<string, DemoClassRecord>;
}

function classKey(code: string, section: string): string {
	return `${code.trim().toUpperCase()}::${section.trim().toUpperCase()}`;
}

function cloneStudent(student: RosterStudent): RosterStudent {
	return { ...student };
}

function cloneClassMeta(
	meta: Omit<AssignedClass, 'enrolled' | 'gradedComplete'>
): Omit<AssignedClass, 'enrolled' | 'gradedComplete'> {
	return {
		...meta,
		periodLocks: meta.periodLocks ? { ...meta.periodLocks } : undefined
	};
}

function isStudentGradedComplete(student: RosterStudent): boolean {
	if (student.grade && student.grade.trim() !== '') return true;
	return Boolean(
		student.prelim?.trim() &&
			student.midterm?.trim() &&
			student.prefinal?.trim() &&
			student.final?.trim()
	);
}

function normalizeOptionalCell(value: string | undefined | null): string | null {
	const trimmed = String(value ?? '').trim();
	if (trimmed === '') return null;
	return trimmed.toUpperCase() === 'FA' ? 'FA' : trimmed;
}

const INITIAL_DEMO_CLASSES: DemoClassRecord[] = [
	{
		facultyId: DEMO_FACULTY.id,
		meta: {
			code: 'CS 201',
			displayCode: 'CS 201',
			title: 'Data Structures & Algorithms',
			section: 'A',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'MWF · 09:00 AM - 10:00 AM',
			room: 'ICS-201',
			capacity: 40,
			deptCollege: 'CCS',
			deanName: 'Dr. Elena M. Villarosa',
			locked: false,
			lockGraduating: false,
			periodLocks: { prelim: false, midterm: false, prefinal: false, final: false }
		},
		students: [
			{
				id: '2024-0102',
				name: 'Bautista, Carlo Reyes',
				program: 'BSCS',
				year: '2nd Year',
				graduating: true,
				registered: true,
				prelim: '1.50',
				midterm: '1.75',
				prefinal: '1.50',
				final: '1.25',
				grade: '1.50',
				remark: 'Passed'
			},
			{
				id: '2024-0118',
				name: 'Castañeda, Clarisse Mae',
				program: 'BSCS',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: '1.75',
				midterm: '1.50',
				prefinal: undefined,
				final: undefined,
				grade: '1.63'
			},
			{
				id: '2024-0158',
				name: 'Mendoza, Lorenzo Gabriel',
				program: 'BSCS',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: undefined,
				midterm: undefined,
				prefinal: undefined,
				final: undefined,
				grade: 'W',
				remark: 'Withdrawn'
			},
			{
				id: '2024-0131',
				name: 'Niño, Paolo Miguel',
				program: 'BSCS',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: '2.00',
				midterm: '1.75',
				prefinal: undefined,
				final: undefined,
				grade: '1.88'
			},
			{
				id: '2024-0144',
				name: 'Peñaflor, Ana Maria',
				program: 'BSCS',
				year: '2nd Year',
				graduating: true,
				registered: true,
				prelim: '1.25',
				midterm: '1.25',
				prefinal: '1.50',
				final: undefined,
				grade: '1.33'
			}
		]
	},
	{
		facultyId: DEMO_FACULTY.id,
		meta: {
			code: 'CS 201',
			displayCode: 'CS 201',
			title: 'Data Structures & Algorithms',
			section: 'B',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'TTH · 10:30 AM - 12:00 PM',
			room: 'ICS-202',
			capacity: 40,
			deptCollege: 'CCS',
			deanName: 'Dr. Elena M. Villarosa',
			locked: false,
			lockGraduating: false,
			periodLocks: { prelim: true, midterm: false, prefinal: false, final: false }
		},
		students: [
			{
				id: '2024-0205',
				name: 'Dela Cruz, Jericho',
				program: 'BSCS',
				year: '2nd Year',
				graduating: true,
				registered: true,
				prelim: '2.25',
				midterm: '2.00',
				prefinal: '2.00',
				final: '1.75',
				grade: '2.00',
				remark: 'Passed'
			},
			{
				id: '2024-0219',
				name: 'Muñoz, Bianca Isabel',
				program: 'BSCS',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: '1.50',
				midterm: '1.50',
				prefinal: undefined,
				final: undefined,
				grade: '1.50'
			},
			{
				id: '2024-0233',
				name: 'Villanueva, Rafael',
				program: 'BSCS',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: undefined,
				midterm: undefined,
				prefinal: undefined,
				final: undefined
			}
		]
	},
	{
		facultyId: DEMO_FACULTY.id,
		meta: {
			code: 'IT 201',
			displayCode: 'IT 201',
			title: 'Database Management Systems',
			section: 'A',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'MWF · 01:00 PM - 02:00 PM',
			room: 'LAB-3',
			capacity: 35,
			deptCollege: 'CCS',
			deanName: 'Dr. Elena M. Villarosa',
			locked: false,
			lockGraduating: false,
			periodLocks: { prelim: false, midterm: false, prefinal: false, final: false }
		},
		students: [
			{
				id: '2024-0301',
				name: 'Alcantara, Denise',
				program: 'BSIT',
				year: '2nd Year',
				graduating: true,
				registered: true,
				prelim: '1.25',
				midterm: '1.50',
				prefinal: '1.25',
				final: '1.25',
				grade: '1.31',
				remark: 'Passed'
			},
			{
				id: '2024-0315',
				name: 'Oñate, Marco Antonio',
				program: 'BSIT',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: '1.75',
				midterm: '2.00',
				prefinal: undefined,
				final: undefined,
				grade: '1.88'
			},
			{
				id: '2024-0329',
				name: 'Soriano, Diego Mateo',
				program: 'BSIT',
				year: '4th Year',
				graduating: true,
				registered: true,
				prelim: '2.00',
				midterm: 'FA',
				prefinal: undefined,
				final: undefined,
				grade: 'FA',
				remark: 'Excessive Absences'
			}
		]
	},
	// Hidden unassigned classes owned by other faculty — never exposed to DEMO_FACULTY
	{
		facultyId: 'EMP-2099',
		meta: {
			code: 'NUR 201',
			displayCode: 'NUR 201',
			title: 'Medical-Surgical Nursing I',
			section: 'A',
			units: 4,
			hoursPerWeek: 4,
			schedule: 'MWF · 08:00 AM - 09:30 AM',
			room: 'CON-101',
			capacity: 35,
			deptCollege: 'CON',
			locked: false,
			lockGraduating: false,
			periodLocks: { prelim: false, midterm: false, prefinal: false, final: false }
		},
		students: [
			{
				id: '2024-9001',
				name: 'Ramos, Camille',
				program: 'BSN',
				year: '2nd Year',
				graduating: false,
				registered: true,
				prelim: '1.50'
			}
		]
	},
	{
		facultyId: 'EMP-3011',
		meta: {
			code: 'ACC 102',
			displayCode: 'ACC 102',
			title: 'Financial Accounting & Reporting',
			section: 'B',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'TTH · 01:30 PM - 03:00 PM',
			room: 'CBA-204',
			capacity: 40,
			deptCollege: 'CBA',
			locked: false,
			lockGraduating: false,
			periodLocks: { prelim: false, midterm: false, prefinal: false, final: false }
		},
		students: [
			{
				id: '2024-9002',
				name: 'Soriano, Miguel',
				program: 'BSA',
				year: '1st Year',
				graduating: false,
				registered: true,
				prelim: '1.75'
			}
		]
	}
];

export function createDemoStore(): DemoStore {
	const classes = new Map<string, DemoClassRecord>();
	for (const entry of INITIAL_DEMO_CLASSES) {
		classes.set(classKey(entry.meta.code, entry.meta.section), {
			facultyId: entry.facultyId,
			meta: cloneClassMeta(entry.meta),
			students: entry.students.map(cloneStudent)
		});
	}
	return {
		facultyId: DEMO_FACULTY.id,
		classes
	};
}

function requireAssignedClass(store: DemoStore, code: string, section: string): DemoClassRecord {
	const record = store.classes.get(classKey(code, section));
	if (!record || record.facultyId !== store.facultyId) {
		throw new ForbiddenSubjectError();
	}
	return record;
}

function toAssignedClass(record: DemoClassRecord): AssignedClass {
	return {
		...cloneClassMeta(record.meta),
		enrolled: record.students.length,
		gradedComplete: record.students.filter(isStudentGradedComplete).length
	};
}

export function getDemoAssignedClasses(store: DemoStore): AssignedClass[] {
	const result: AssignedClass[] = [];
	for (const entry of store.classes.values()) {
		if (entry.facultyId !== store.facultyId) continue;
		result.push(toAssignedClass(entry));
	}
	return result.sort((a, b) => a.code.localeCompare(b.code) || a.section.localeCompare(b.section));
}

export function getDemoRoster(store: DemoStore, code: string, section: string): RosterStudent[] {
	const record = requireAssignedClass(store, code, section);
	return record.students
		.map(cloneStudent)
		.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

export function saveDemoGrades(
	store: DemoStore,
	code: string,
	section: string,
	rows: GradeRowUpdate[]
): { ok: true; updated: number; students: RosterStudent[] } {
	const record = requireAssignedClass(store, code, section);
	if (!Array.isArray(rows) || rows.length === 0) {
		throw new InvalidGradeInputError('At least one student grade update is required.');
	}

	const normalizedRows = rows.map((row) => {
		const studid = String(row?.studid ?? '').trim();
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

		let hasRemarks = false;
		let remarks: string | null = null;
		if (row.remarks !== undefined) {
			hasRemarks = true;
			const remarkCheck = validateRemarkValue(row.remarks);
			if (!remarkCheck.ok) {
				throw new InvalidGradeInputError(remarkCheck.error);
			}
			remarks = remarkCheck.value;
		}

		return {
			studid,
			prelim: p1.ok ? (p1.value ?? undefined) : undefined,
			midterm: p2.ok ? (p2.value ?? undefined) : undefined,
			prefinal: p3.ok ? (p3.value ?? undefined) : undefined,
			final: p4.ok ? (p4.value ?? undefined) : undefined,
			hasRemarks,
			remarks
		};
	});

	if (record.meta.locked) {
		throw new SectionLockedError('All grades in this section are locked.');
	}

	const nextStudents = record.students.map(cloneStudent);
	const byId = new Map(nextStudents.map((student) => [student.id, student]));

	for (const update of normalizedRows) {
		const target = byId.get(update.studid);
		if (!target) {
			throw new RowMismatchError(
				`Student ${update.studid} is not enrolled in ${record.meta.code} · ${record.meta.section}.`
			);
		}

		const rowLock = isStudentRowLocked(record.meta, target);
		if (rowLock.locked) {
			throw new SectionLockedError(rowLock.reason);
		}

		for (const period of GRADE_PERIODS) {
			const before = normalizeOptionalCell(target[period.key]);
			const after = normalizeOptionalCell(update[period.key]);
			if (before !== after) {
				const periodLock = isPeriodLockedForStudent(record.meta, target, period.key);
				if (periodLock.locked) {
					throw new SectionLockedError(periodLock.reason);
				}
			}
		}

		target.prelim = update.prelim;
		target.midterm = update.midterm;
		target.prefinal = update.prefinal;
		target.final = update.final;
		const computedGrade = computeDemoComputedGrade(target);
		target.grade =
			computedGrade ?? (target.grade?.trim().toUpperCase() === 'W' ? 'W' : undefined);
		if (update.hasRemarks) {
			target.remark = update.remarks ?? undefined;
		}
	}

	// Commit only after all rows validate, pass lock guards, and match
	record.students = nextStudents;

	const updatedStudents = normalizedRows.map((u) => cloneStudent(byId.get(u.studid)!));
	return {
		ok: true,
		updated: updatedStudents.length,
		students: updatedStudents
	};
}

export function lockDemoClass(
	store: DemoStore,
	code: string,
	section: string,
	scope: LockScope
): LockSectionResponse {
	if (scope !== 'all' && scope !== 'graduating') {
		throw new InvalidGradeInputError('Lock scope must be "all" or "graduating".');
	}
	const record = requireAssignedClass(store, code, section);
	if (scope === 'all') {
		record.meta.locked = true;
	} else {
		record.meta.lockGraduating = true;
	}

	return {
		ok: true,
		code: record.meta.code,
		section: record.meta.section,
		locked: Boolean(record.meta.locked),
		lockGraduating: Boolean(record.meta.lockGraduating)
	};
}

export function getDemoGradeSheetData(
	store: DemoStore,
	faculty: FacultyUser,
	term: TermInfo,
	code: string,
	section: string,
	mode: GradeSheetMode,
	scope: GradeSheetScope
): GradeSheetPayload {
	const record = requireAssignedClass(store, code, section);
	const activeClass = toAssignedClass(record);
	const sorted = record.students
		.map(cloneStudent)
		.sort((a, b) => a.name.localeCompare(b.name, 'en'))
		.filter((student) => (scope === 'graduating' ? Boolean(student.graduating) : true));

	const rows: GradeSheetRow[] = sorted.map((student) => {
		if (mode === 'cumulative') {
			const cum = convertRawToCumulative(activeClass.deptCollege, student);
			const finalGrade =
				cum.finalGrade || (student.grade?.trim().toUpperCase() === 'W' ? 'W' : '');
			return {
				id: student.id,
				name: student.name,
				graduating: Boolean(student.graduating),
				prelim: cum.prelim,
				midterm: cum.midterm,
				prefinal: cum.prefinal,
				final: '',
				finalGrade,
				remark: student.remark ?? ''
			};
		}

		return {
			id: student.id,
			name: student.name,
			graduating: Boolean(student.graduating),
			prelim: student.prelim ?? '',
			midterm: student.midterm ?? '',
			prefinal: student.prefinal ?? '',
			final: student.final ?? '',
			finalGrade: student.grade ?? '',
			remark: student.remark ?? ''
		};
	});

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
		term,
		faculty,
		rows
	};
}
