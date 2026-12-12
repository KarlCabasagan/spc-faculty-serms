import { json } from '@sveltejs/kit';
import { getAssignedClasses } from '#lib/server/faculty-db';
import { apiErrorResponse, unauthorizedResponse } from '#lib/server/http';
import { toPublicSessionInfo } from '#lib/server/session';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.session) return unauthorizedResponse();

	try {
		const classes = await getAssignedClasses(locals.session);
		return json({
			classes,
			session: toPublicSessionInfo(locals.session)
		});
	} catch (error) {
		return apiErrorResponse(error);
	}
};
