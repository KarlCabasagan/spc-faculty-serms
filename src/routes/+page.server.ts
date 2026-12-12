import { redirect } from '@sveltejs/kit';
import { getAssignedClasses, getClassRoster } from '#lib/server/faculty-db';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.session) {
		redirect(303, '/login');
	}

	const classes = await getAssignedClasses(locals.session);
	const initialRoster =
		classes.length > 0
			? await getClassRoster(locals.session, classes[0].code, classes[0].section)
			: [];

	return {
		faculty: locals.session.faculty,
		term: locals.session.term,
		mode: locals.session.mode,
		classes,
		initialRoster
	};
};
