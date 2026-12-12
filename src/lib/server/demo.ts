import { computeDemoComputedGrade, validateGradeValue } from '../grades';
import type {
	AssignedClass,
	FacultyUser,
	GradeRowUpdate,
	RosterStudent,
	TermInfo
} from '../types';
import { ForbiddenSubjectError, InvalidGradeInputError, RowMismatchError } from './errors';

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

function isStudentGradedComplete(student: RosterStudent): boolean {
	if (student.grade && student.grade.trim() !== '') return true;
	return Boolean(
		student.prelim?.trim() &&
			student.midterm?.trim() &&
			student.prefinal?.trim() &&
			student.final?.trim()
	);
}

const INITIAL_DEMO_CLASSES: DemoClassRecord[] = [
	{
		facultyId: DEMO_FACULTY.id,
		meta: {
			code: 'CS 201',
			title: 'Data Structures & Algorithms',
			section: 'A',
			units: 3,
			schedule: 'MWF · 09:00 AM - 10:00 AM',
			room: 'ICS-201',
			capacity: 40
		},
		students: [
			{
				id: '2024-0102',
				name: 'Bautista, Carlo Reyes',
				program: 'BSCS',
				year: '2nd Year',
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
				prelim: '1.75',
				midterm: '1.50',
				prefinal: undefined,
				final: undefined,
				grade: '1.63'
			},
			{
				id: '2024-0131',
				name: 'Niño, Paolo Miguel',
				program: 'BSCS',
				year: '2nd Year',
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
			title: 'Data Structures & Algorithms',
			section: 'B',
			units: 3,
			schedule: 'TTH · 10:30 AM - 12:00 PM',
			room: 'ICS-202',
			capacity: 40
		},
		students: [
			{
				id: '2024-0205',
				name: 'Dela Cruz, Jericho',
				program: 'BSCS',
				year: '2nd Year',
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
			title: 'Database Management Systems',
			section: 'A',
			units: 3,
			schedule: 'MWF · 01:00 PM - 02:00 PM',
			room: 'LAB-3',
			capacity: 35
		},
		students: [
			{
				id: '2024-0301',
				name: 'Alcantara, Denise',
				program: 'BSIT',
				year: '2nd Year',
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
				prelim: '1.75',
				midterm: '2.00',
				prefinal: undefined,
				final: undefined,
				grade: '1.88'
			}
		]
	},
	// Hidden unassigned classes owned by other faculty — never exposed to DEMO_FACULTY
	{
		facultyId: 'EMP-2099',
		meta: {
			code: 'NUR 201',
			title: 'Medical-Surgical Nursing I',
			section: 'A',
			units: 4,
			schedule: 'MWF · 08:00 AM - 09:30 AM',
			room: 'CON-101',
			capacity: 35
		},
		students: [
			{
				id: '2024-9001',
				name: 'Ramos, Camille',
				program: 'BSN',
				year: '2nd Year',
				prelim: '1.50'
			}
		]
	},
	{
		facultyId: 'EMP-3011',
		meta: {
			code: 'ACC 102',
			title: 'Financial Accounting & Reporting',
			section: 'B',
			units: 3,
			schedule: 'TTH · 01:30 PM - 03:00 PM',
			room: 'CBA-204',
			capacity: 40
		},
		students: [
			{
				id: '2024-9002',
				name: 'Soriano, Miguel',
				program: 'BSA',
				year: '1st Year',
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
			meta: { ...entry.meta },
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

export function getDemoAssignedClasses(store: DemoStore): AssignedClass[] {
	const result: AssignedClass[] = [];
	for (const entry of store.classes.values()) {
		if (entry.facultyId !== store.facultyId) continue;
		result.push({
			...entry.meta,
			enrolled: entry.students.length,
			gradedComplete: entry.students.filter(isStudentGradedComplete).length
		});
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
		const studid = String(row.studid ?? '').trim();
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
			prelim: p1.ok ? p1.value ?? undefined : undefined,
			midterm: p2.ok ? p2.value ?? undefined : undefined,
			prefinal: p3.ok ? p3.value ?? undefined : undefined,
			final: p4.ok ? p4.value ?? undefined : undefined
		};
	});

	const nextStudents = record.students.map(cloneStudent);
	const byId = new Map(nextStudents.map((student) => [student.id, student]));

	for (const update of normalizedRows) {
		const target = byId.get(update.studid);
		if (!target) {
			throw new RowMismatchError(
				`Student ${update.studid} is not enrolled in ${record.meta.code} · ${record.meta.section}.`
			);
		}
		target.prelim = update.prelim;
		target.midterm = update.midterm;
		target.prefinal = update.prefinal;
		target.final = update.final;
		target.grade = computeDemoComputedGrade(target);
		target.remark = target.grade ? (Number(target.grade) <= 3.0 ? 'Passed' : 'Check') : undefined;
	}

	// Commit only after all rows validate and match
	record.students = nextStudents;

	const updatedStudents = normalizedRows.map((u) => cloneStudent(byId.get(u.studid)!));
	return {
		ok: true,
		updated: updatedStudents.length,
		students: updatedStudents
	};
}
