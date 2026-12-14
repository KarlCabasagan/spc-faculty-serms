export type GradePeriodKey = 'prelim' | 'midterm' | 'prefinal' | 'final';
export type EditableFieldKey = GradePeriodKey | 'remark';
export type PeriodLocks = Record<GradePeriodKey, boolean>;
export type LockScope = 'all' | 'graduating';
export type GradeSheetMode = 'raw' | 'cumulative';
export type GradeSheetScope = 'all' | 'graduating';

export interface TermInfo {
	sy: string;
	sem: string;
	semester: string;
	label: string;
}

export interface FacultyUser {
	id: string;
	name: string;
	department: string;
	username: string;
}

export interface AssignedClass {
	code: string;
	displayCode?: string;
	title: string;
	section: string;
	units: number;
	hoursPerWeek?: number;
	schedule: string;
	room: string;
	capacity: number;
	enrolled: number;
	gradedComplete: number;
	deptCollege?: string;
	deanName?: string;
	locked?: boolean;
	lockGraduating?: boolean;
	periodLocks?: PeriodLocks;
}

export interface RosterStudent {
	id: string;
	name: string;
	program: string;
	year: string;
	graduating?: boolean;
	registered?: boolean;
	prelim?: string;
	midterm?: string;
	prefinal?: string;
	final?: string;
	grade?: string;
	remark?: string;
}

export interface GradeRowUpdate {
	studid: string;
	prelim1: string | null;
	prelim2: string | null;
	prelim3: string | null;
	prelim4: string | null;
	remarks?: string | null;
}

export interface GradeCellDiff {
	period: EditableFieldKey;
	label: string;
	before: string | null;
	after: string | null;
}

export interface DirtyStudentRow {
	studid: string;
	studentName: string;
	changes: GradeCellDiff[];
	payload: GradeRowUpdate;
}

export interface BatchSaveResponse {
	ok: true;
	updated: number;
	students: RosterStudent[];
}

export interface CumulativeGradeRow {
	id: string;
	name: string;
	graduating: boolean;
	prelim: string;
	midterm: string;
	prefinal: string;
	finalGrade: string;
	remark: string;
}

export interface GradeSheetRow {
	id: string;
	name: string;
	graduating: boolean;
	prelim: string;
	midterm: string;
	prefinal: string;
	final: string;
	finalGrade: string;
	remark: string;
}

export interface GradeSheetPayload {
	mode: GradeSheetMode;
	scope: GradeSheetScope;
	isDraft: boolean;
	printedAt: string;
	schoolName: string;
	schoolAddress: string;
	activeClass: AssignedClass;
	term: TermInfo;
	faculty: FacultyUser;
	rows: GradeSheetRow[];
}

export interface LockSectionResponse {
	ok: true;
	code: string;
	section: string;
	locked: boolean;
	lockGraduating: boolean;
}

export interface SessionPublicInfo {
	mode: 'live' | 'demo';
	faculty: FacultyUser;
	term: TermInfo;
	dbHost?: string;
	dbName?: string;
}
