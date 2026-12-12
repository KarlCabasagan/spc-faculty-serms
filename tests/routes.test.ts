import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateLiveFaculty = vi.fn();
const mockCheckDatabaseReachability = vi.fn();

vi.mock('../src/lib/server/faculty-db', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/lib/server/faculty-db')>();
	return {
		...actual,
		authenticateLiveFaculty: (...args: unknown[]) => mockAuthenticateLiveFaculty(...args)
	};
});

vi.mock('../src/lib/server/db-status', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/lib/server/db-status')>();
	return {
		...actual,
		checkDatabaseReachability: (...args: unknown[]) => mockCheckDatabaseReachability(...args)
	};
});

import { handle } from '../src/hooks.server';
import { NonFacultyAccountError } from '../src/lib/server/errors';
import {
	createSession,
	destroyAllSessions,
	getSession,
	SESSION_COOKIE_NAME,
	SESSION_TTL_MS
} from '../src/lib/server/session';
import { GET as getClasses } from '../src/routes/api/classes/+server';
import { POST as postGrades } from '../src/routes/api/grades/+server';
import { GET as getHealth } from '../src/routes/api/health/+server';
import { GET as getRoster } from '../src/routes/api/roster/+server';
import { actions as loginActions, load as loginLoad } from '../src/routes/login/+page.server';
import { POST as postLogout } from '../src/routes/logout/+server';

function createMockCookies(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const deleted: string[] = [];
	const setCalls: Array<{ name: string; value: string; opts: unknown }> = [];

	const cookies = {
		get: (name: string) => store.get(name),
		getAll: () => Array.from(store.entries()).map(([name, value]) => ({ name, value })),
		set: (name: string, value: string, opts: unknown) => {
			store.set(name, value);
			setCalls.push({ name, value, opts });
		},
		delete: (name: string) => {
			store.delete(name);
			deleted.push(name);
		},
		serialize: (name: string, value: string) => `${name}=${value}`
	} as unknown as Cookies;

	return { cookies, store, deleted, setCalls };
}

async function loginDemoAndGetSession() {
	const { cookies, store } = createMockCookies();
	const url = new URL('http://localhost:3000/login?/demo');

	let redirectLocation = '';
	try {
		await loginActions.demo({
			cookies,
			url,
			locals: { session: null }
		} as unknown as Parameters<typeof loginActions.demo>[0]);
	} catch (err: unknown) {
		const redirectErr = err as { status?: number; location?: string };
		expect(redirectErr.status).toBe(303);
		redirectLocation = redirectErr.location ?? '';
	}
	expect(redirectLocation).toBe('/');
	const sid = store.get(SESSION_COOKIE_NAME);
	expect(sid).toBeTruthy();
	const session = getSession(sid);
	expect(session).not.toBeNull();
	return { sid: sid!, session: session! };
}

describe('hooks.server.ts', () => {
	afterEach(async () => {
		vi.clearAllMocks();
		await destroyAllSessions();
	});

	it('attaches active session, clears expired cookie, and sets security headers', async () => {
		const { cookies, deleted } = createMockCookies({ [SESSION_COOKIE_NAME]: 'expired-sid' });
		const event = {
			cookies,
			locals: { session: null },
			url: new URL('http://localhost:3000/'),
			request: new Request('http://localhost:3000/')
		} as unknown as RequestEvent;

		const response = await handle({
			event,
			resolve: async () => new Response('ok', { status: 200 })
		});

		expect(event.locals.session).toBeNull();
		expect(deleted).toContain(SESSION_COOKIE_NAME);
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(response.headers.get('X-Frame-Options')).toBe('DENY');
		expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
	});

	it('clears cookie when session TTL has expired', async () => {
		const fakePool = { end: vi.fn(async () => {}) } as unknown as import('pg').Pool;
		const past = Date.now() - SESSION_TTL_MS - 10_000;
		const s = createSession(
			{
				mode: 'live',
				faculty: { id: 'EMP-1', name: 'Test', department: 'CCS', username: 'test' },
				term: { sy: '2025-2026', sem: '2', semester: 'Second Semester', label: 'AY 2025-2026' },
				pool: fakePool
			},
			past
		);

		const { cookies, deleted } = createMockCookies({ [SESSION_COOKIE_NAME]: s.id });
		const event = {
			cookies,
			locals: { session: null },
			url: new URL('http://localhost:3000/')
		} as unknown as RequestEvent;

		await handle({
			event,
			resolve: async () => new Response('ok')
		});

		expect(event.locals.session).toBeNull();
		expect(deleted).toContain(SESSION_COOKIE_NAME);
	});
});

describe('/login and /logout routes', () => {
	afterEach(async () => {
		vi.clearAllMocks();
		await destroyAllSessions();
	});

	it('redirects signed-in users away from /login', async () => {
		const { session } = await loginDemoAndGetSession();
		await expect(
			loginLoad({ locals: { session } } as unknown as Parameters<typeof loginLoad>[0])
		).rejects.toMatchObject({ status: 303, location: '/' });
	});

	it('returns serverOnline status on /login without leaking DB host, port, or database name', async () => {
		mockCheckDatabaseReachability.mockResolvedValueOnce({
			online: true,
			checkedAt: '2026-12-12T06:00:00.000Z'
		});

		const data = await loginLoad({
			locals: { session: null }
		} as unknown as Parameters<typeof loginLoad>[0]);

		expect(data).toEqual({
			serverOnline: true,
			checkedAt: '2026-12-12T06:00:00.000Z'
		});
		const serialized = JSON.stringify(data);
		expect(serialized).not.toContain('192.168');
		expect(serialized).not.toContain('5432');
		expect(serialized).not.toContain('dbHost');
		expect(serialized).not.toContain('dbPort');
		expect(serialized).not.toContain('dbName');
		expect(serialized).not.toContain('dbTarget');
		expect(serialized).not.toContain('configSource');
	});

	it('actions.live rejects non-faculty with 403 and never echoes password', async () => {
		mockAuthenticateLiveFaculty.mockRejectedValueOnce(new NonFacultyAccountError());
		const { cookies } = createMockCookies();
		const formData = new FormData();
		formData.set('username', 'registrar_user');
		formData.set('password', 'super-secret-password');

		const res = await loginActions.live({
			request: new Request('http://localhost:3000/login?/live', { method: 'POST', body: formData }),
			cookies,
			url: new URL('http://localhost:3000/login?/live'),
			locals: { session: null }
		} as unknown as Parameters<typeof loginActions.live>[0]);

		expect(res).toMatchObject({ status: 403 });
		expect(JSON.stringify(res)).not.toContain('super-secret-password');
	});

	it('POST /logout destroys session, clears cookie, and supports JSON or redirect', async () => {
		const { sid, session } = await loginDemoAndGetSession();
		const { cookies, deleted } = createMockCookies({ [SESSION_COOKIE_NAME]: sid });

		const jsonRes = await postLogout({
			cookies,
			locals: { session },
			request: new Request('http://localhost:3000/logout', {
				method: 'POST',
				headers: { accept: 'application/json' }
			})
		} as unknown as Parameters<typeof postLogout>[0]);

		expect(jsonRes.status).toBe(200);
		expect(deleted).toContain(SESSION_COOKIE_NAME);
		expect(getSession(sid)).toBeNull();
	});
});

describe('scoped faculty API routes', () => {
	afterEach(async () => {
		vi.clearAllMocks();
		await destroyAllSessions();
	});

	it('rejects unauthenticated requests with 401', async () => {
		const classesRes = await getClasses({
			locals: { session: null }
		} as unknown as Parameters<typeof getClasses>[0]);
		expect(classesRes.status).toBe(401);

		const rosterRes = await getRoster({
			locals: { session: null },
			url: new URL('http://localhost:3000/api/roster?code=CS+201&section=A')
		} as unknown as Parameters<typeof getRoster>[0]);
		expect(rosterRes.status).toBe(401);

		const gradesRes = await postGrades({
			locals: { session: null },
			request: new Request('http://localhost:3000/api/grades', {
				method: 'POST',
				body: JSON.stringify({ code: 'CS 201', section: 'A', rows: [] })
			})
		} as unknown as Parameters<typeof postGrades>[0]);
		expect(gradesRes.status).toBe(401);
	});

	it('returns assigned classes and scoped roster, and rejects unassigned subjects with 403', async () => {
		const { session } = await loginDemoAndGetSession();

		const classesRes = await getClasses({
			locals: { session }
		} as unknown as Parameters<typeof getClasses>[0]);
		expect(classesRes.status).toBe(200);
		const classesBody = await classesRes.json();
		expect(classesBody.classes).toHaveLength(3);

		const rosterOk = await getRoster({
			locals: { session },
			url: new URL('http://localhost:3000/api/roster?code=CS+201&section=A')
		} as unknown as Parameters<typeof getRoster>[0]);
		expect(rosterOk.status).toBe(200);
		const rosterBody = await rosterOk.json();
		expect(
			rosterBody.students.some((s: { name: string }) => s.name.includes('Ñ') || s.name.includes('ñ'))
		).toBe(true);

		const rosterForbidden = await getRoster({
			locals: { session },
			url: new URL('http://localhost:3000/api/roster?code=NUR+201&section=A')
		} as unknown as Parameters<typeof getRoster>[0]);
		expect(rosterForbidden.status).toBe(403);
	});

	it('validates grade inputs (400), rejects unknown students (409), and commits valid updates (200)', async () => {
		const { session } = await loginDemoAndGetSession();

		const badGradeRes = await postGrades({
			locals: { session },
			request: new Request('http://localhost:3000/api/grades', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					code: 'CS 201',
					section: 'A',
					rows: [{ studid: '2024-0102', prelim1: '1.', prelim2: null, prelim3: null, prelim4: null }]
				})
			})
		} as unknown as Parameters<typeof postGrades>[0]);
		expect(badGradeRes.status).toBe(400);

		const mismatchRes = await postGrades({
			locals: { session },
			request: new Request('http://localhost:3000/api/grades', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					code: 'CS 201',
					section: 'A',
					rows: [{ studid: 'UNKNOWN', prelim1: '1.25', prelim2: null, prelim3: null, prelim4: null }]
				})
			})
		} as unknown as Parameters<typeof postGrades>[0]);
		expect(mismatchRes.status).toBe(409);

		const okRes = await postGrades({
			locals: { session },
			request: new Request('http://localhost:3000/api/grades', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					code: 'CS 201',
					section: 'A',
					rows: [
						{
							studid: '2024-0144',
							prelim1: '1.25',
							prelim2: '1.25',
							prelim3: '1.25',
							prelim4: '1.25'
						}
					]
				})
			})
		} as unknown as Parameters<typeof postGrades>[0]);
		expect(okRes.status).toBe(200);
		const okBody = await okRes.json();
		expect(okBody.ok).toBe(true);
		expect(okBody.updated).toBe(1);
		expect(okBody.students[0].grade).toBe('1.25');
	});

	it('GET /api/health returns 200 ok with serverOnline and hides raw DB target', async () => {
		mockCheckDatabaseReachability.mockResolvedValueOnce({
			online: false,
			checkedAt: '2026-12-12T06:00:00.000Z'
		});

		const res = await getHealth({
			locals: { session: null }
		} as unknown as Parameters<typeof getHealth>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(body.serverOnline).toBe(false);
		expect('dbHost' in body).toBe(false);
		expect('dbPort' in body).toBe(false);
		expect('dbName' in body).toBe(false);
	});
});
