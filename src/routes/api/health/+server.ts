import { json } from '@sveltejs/kit';
import { loadDatabaseConfig } from '#lib/server/config';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => {
	const config = loadDatabaseConfig();
	return json({
		ok: true,
		authenticated: Boolean(locals.session),
		mode: locals.session?.mode ?? null,
		dbHost: config.host,
		dbPort: config.port,
		dbName: config.database,
		timestamp: new Date().toISOString()
	});
};
