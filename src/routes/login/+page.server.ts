import { fail, redirect } from '@sveltejs/kit';
import { loadDatabaseConfig } from '#lib/server/config';
import { checkDatabaseReachability } from '#lib/server/db-status';
import { createDemoStore, DEMO_FACULTY, DEMO_TERM } from '#lib/server/demo';
import { AppDomainError } from '#lib/server/errors';
import { authenticateLiveFaculty } from '#lib/server/faculty-db';
import {
	cookieOptions,
	createSession,
	destroySession,
	SESSION_COOKIE_NAME
} from '#lib/server/session';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (locals.session) {
		redirect(303, '/');
	}
	const config = loadDatabaseConfig();
	const status = await checkDatabaseReachability(config.host, config.port);
	return {
		serverOnline: status.online,
		checkedAt: status.checkedAt
	};
};

export const actions: Actions = {
	live: async ({ request, cookies, url }) => {
		const data = await request.formData();
		const username = String(data.get('username') ?? '').trim();
		const password = String(data.get('password') ?? '');

		if (!username || !password) {
			return fail(400, {
				error: 'Enter both your campus PostgreSQL username and password.',
				username
			});
		}

		const config = loadDatabaseConfig();
		try {
			const { pool, faculty, term } = await authenticateLiveFaculty(config, {
				username,
				password
			});

			await destroySession(cookies.get(SESSION_COOKIE_NAME));
			const session = createSession({
				mode: 'live',
				faculty,
				term,
				pool,
				dbHost: config.host,
				dbName: config.database
			});
			cookies.set(SESSION_COOKIE_NAME, session.id, cookieOptions(url));
		} catch (error) {
			if (error instanceof AppDomainError) {
				return fail(error.status, { error: error.message, username });
			}
			return fail(500, { error: 'Sign-in failed unexpectedly.', username });
		}

		redirect(303, '/');
	},

	demo: async ({ cookies, url }) => {
		await destroySession(cookies.get(SESSION_COOKIE_NAME));
		const session = createSession({
			mode: 'demo',
			faculty: DEMO_FACULTY,
			term: DEMO_TERM,
			pool: null,
			demoState: createDemoStore()
		});
		cookies.set(SESSION_COOKIE_NAME, session.id, cookieOptions(url));
		redirect(303, '/');
	}
};
