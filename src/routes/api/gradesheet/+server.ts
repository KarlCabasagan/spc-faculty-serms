import { json } from '@sveltejs/kit';
import { getGradeSheetData } from '#lib/server/faculty-db';
import { apiErrorResponse, unauthorizedResponse } from '#lib/server/http';
import type { GradeSheetMode, GradeSheetScope } from '#lib/types';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.session) return unauthorizedResponse();

	const code = url.searchParams.get('code')?.trim() ?? '';
	const section = url.searchParams.get('section')?.trim() ?? '';
	const rawMode = url.searchParams.get('mode')?.trim() || 'raw';
	const rawScope = url.searchParams.get('scope')?.trim() || 'all';

	if (!code || !section) {
		return json({ error: 'Query parameters code and section are required.' }, { status: 400 });
	}
	if (rawMode !== 'raw' && rawMode !== 'cumulative') {
		return json({ error: 'Query parameter mode must be "raw" or "cumulative".' }, { status: 400 });
	}
	if (rawScope !== 'all' && rawScope !== 'graduating') {
		return json(
			{ error: 'Query parameter scope must be "all" or "graduating".' },
			{ status: 400 }
		);
	}

	try {
		const payload = await getGradeSheetData(
			locals.session,
			code,
			section,
			rawMode as GradeSheetMode,
			rawScope as GradeSheetScope
		);
		return json(payload);
	} catch (error) {
		return apiErrorResponse(error);
	}
};
