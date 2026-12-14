import { json } from '@sveltejs/kit';
import { lockAssignedClass } from '#lib/server/faculty-db';
import { apiErrorResponse, unauthorizedResponse } from '#lib/server/http';
import type { LockScope } from '#lib/types';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.session) return unauthorizedResponse();

	let body: { code?: unknown; section?: unknown; scope?: unknown };
	try {
		body = (await request.json()) as { code?: unknown; section?: unknown; scope?: unknown };
	} catch {
		return json({ error: 'Request body must be valid JSON.' }, { status: 400 });
	}

	const code = typeof body?.code === 'string' ? body.code.trim() : '';
	const section = typeof body?.section === 'string' ? body.section.trim() : '';
	const scope = body?.scope === 'all' || body?.scope === 'graduating' ? (body.scope as LockScope) : null;

	if (!code || !section || !scope) {
		return json(
			{ error: 'Body must include code, section, and scope ("all" or "graduating").' },
			{ status: 400 }
		);
	}

	try {
		const result = await lockAssignedClass(locals.session, code, section, scope);
		return json(result);
	} catch (error) {
		return apiErrorResponse(error);
	}
};
