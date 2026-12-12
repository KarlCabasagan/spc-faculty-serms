import { json } from '@sveltejs/kit';
import { AppDomainError } from './errors';

export function unauthorizedResponse() {
	return json({ error: 'Authentication required.' }, { status: 401 });
}

export function apiErrorResponse(error: unknown) {
	if (error instanceof AppDomainError) {
		return json({ error: error.message }, { status: error.status });
	}
	return json({ error: 'Unexpected server error.' }, { status: 500 });
}
