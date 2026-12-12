import { json } from '@sveltejs/kit';
import { getClassRoster } from '#lib/server/faculty-db';
import { apiErrorResponse, unauthorizedResponse } from '#lib/server/http';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.session) return unauthorizedResponse();

	const code = url.searchParams.get('code')?.trim() ?? '';
	const section = url.searchParams.get('section')?.trim() ?? '';
	if (!code || !section) {
		return json({ error: 'Query parameters code and section are required.' }, { status: 400 });
	}

	try {
		const students = await getClassRoster(locals.session, code, section);
		return json({ code, section, students });
	} catch (error) {
		return apiErrorResponse(error);
	}
};
