import { json, redirect } from '@sveltejs/kit';
import { destroySession, SESSION_COOKIE_NAME } from '#lib/server/session';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ cookies, locals, request }) => {
	const sid = locals.session?.id ?? cookies.get(SESSION_COOKIE_NAME);
	await destroySession(sid);
	locals.session = null;
	cookies.delete(SESSION_COOKIE_NAME, { path: '/' });

	if (request.headers.get('accept')?.includes('application/json')) {
		return json({ ok: true });
	}
	redirect(303, '/login');
};
