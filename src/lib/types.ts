export type GradePeriodKey = 'prelim' | 'midterm' | 'prefinal' | 'final';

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
	title: string;
	section: string;
	units: number;
	schedule: string;
	room: string;
	capacity: number;
	enrolled: number;
	gradedComplete: number;
}

export interface RosterStudent {
	id: string;
	name: string;
	program: string;
	year: string;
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
}

export interface GradeCellDiff {
	period: GradePeriodKey;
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

export interface SessionPublicInfo {
	mode: 'live' | 'demo';
	faculty: FacultyUser;
	term: TermInfo;
	dbHost?: string;
	dbName?: string;
}
