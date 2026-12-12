import { json } from '@sveltejs/kit';
import { loadDatabaseConfig } from '#lib/server/config';
import { checkDatabaseReachability } from '#lib/server/db-status';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const config = loadDatabaseConfig();
	const server = await checkDatabaseReachability(config.host, config.port);
	return json({
		ok: true,
		authenticated: Boolean(locals.session),
		mode: locals.session?.mode ?? null,
		serverOnline: server.online,
		timestamp: new Date().toISOString()
	});
};
