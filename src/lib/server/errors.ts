export class AppDomainError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = new.target.name;
		this.status = status;
	}
}

export class NonFacultyAccountError extends AppDomainError {
	constructor(message = 'This account is not registered as an active faculty member.') {
		super(403, message);
	}
}

export class ForbiddenSubjectError extends AppDomainError {
	constructor(message = 'This class is not assigned to the signed-in faculty account.') {
		super(403, message);
	}
}

export class InvalidGradeInputError extends AppDomainError {
	constructor(message = 'Invalid numeric grade input.') {
		super(400, message);
	}
}

export class RowMismatchError extends AppDomainError {
	constructor(message = 'One or more student grade rows no longer match this class. Nothing was saved.') {
		super(409, message);
	}
}

export class SectionLockedError extends AppDomainError {
	constructor(message = 'This section is locked and can no longer be edited.') {
		super(409, message);
	}
}

export class DatabaseAuthError extends AppDomainError {
	constructor(message = 'Invalid PostgreSQL username or password.') {
		super(401, message);
	}
}

export class DatabaseUnreachableError extends AppDomainError {
	constructor(message = 'Unable to reach the campus PostgreSQL database server.') {
		super(503, message);
	}
}
