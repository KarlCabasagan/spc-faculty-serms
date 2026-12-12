import type { Handle } from '@sveltejs/kit/hooks';
import { getSession, SESSION_COOKIE_NAME } from '#lib/server/session';

export const handle: Handle = async ({ event, resolve }) => {
	const sid = event.cookies.get(SESSION_COOKIE_NAME);
	const session = getSession(sid);
	event.locals.session = session;

	if (sid && !session) {
		event.cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
	}

	const response = await resolve(event);
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	return response;
};
