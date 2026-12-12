import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { FacultyUser, SessionPublicInfo, TermInfo } from '../types';
import type { DemoStore } from './demo';

export const SESSION_COOKIE_NAME = 'faculty_serms_sid';
export const SESSION_TTL_MS = 60 * 60 * 1000;

export interface SessionRecord {
	id: string;
	mode: 'live' | 'demo';
	faculty: FacultyUser;
	term: TermInfo;
	pool: Pool | null;
	demoState?: DemoStore;
	dbHost?: string;
	dbName?: string;
	createdAt: number;
	lastAccessedAt: number;
	expiresAt: number;
}

export interface CreateSessionInput {
	mode: 'live' | 'demo';
	faculty: FacultyUser;
	term: TermInfo;
	pool: Pool | null;
	demoState?: DemoStore;
	dbHost?: string;
	dbName?: string;
}

const sessions = new Map<string, SessionRecord>();
let sweepTimer: ReturnType<typeof setInterval> | null = null;

function ensureSweepTimer(): void {
	if (sweepTimer) return;
	sweepTimer = setInterval(() => {
		pruneExpiredSessions();
	}, 5 * 60 * 1000);
	sweepTimer.unref?.();
}

function closePoolQuietly(pool: Pool | null): void {
	if (pool) {
		void pool.end().catch(() => {});
	}
}

export function pruneExpiredSessions(now = Date.now()): number {
	let pruned = 0;
	for (const [id, record] of sessions) {
		if (record.expiresAt <= now) {
			sessions.delete(id);
			closePoolQuietly(record.pool);
			pruned += 1;
		}
	}
	return pruned;
}

export function createSession(input: CreateSessionInput, now = Date.now()): SessionRecord {
	pruneExpiredSessions(now);
	ensureSweepTimer();

	const id = randomBytes(24).toString('base64url');
	const record: SessionRecord = {
		id,
		mode: input.mode,
		faculty: input.faculty,
		term: input.term,
		pool: input.pool,
		demoState: input.demoState,
		dbHost: input.dbHost,
		dbName: input.dbName,
		createdAt: now,
		lastAccessedAt: now,
		expiresAt: now + SESSION_TTL_MS
	};
	sessions.set(id, record);
	return record;
}

export function getSession(id: string | undefined, now = Date.now()): SessionRecord | null {
	if (!id) return null;
	const record = sessions.get(id);
	if (!record) return null;

	if (record.expiresAt <= now) {
		sessions.delete(id);
		closePoolQuietly(record.pool);
		return null;
	}

	record.lastAccessedAt = now;
	record.expiresAt = now + SESSION_TTL_MS;
	return record;
}

export async function destroySession(id: string | undefined): Promise<void> {
	if (!id) return;
	const record = sessions.get(id);
	if (!record) return;
	sessions.delete(id);
	if (record.pool) {
		await record.pool.end().catch(() => {});
	}
}

export async function destroyAllSessions(): Promise<void> {
	const current = Array.from(sessions.values());
	sessions.clear();
	await Promise.all(
		current.map((record) => (record.pool ? record.pool.end().catch(() => {}) : Promise.resolve()))
	);
}

export function toPublicSessionInfo(session: SessionRecord): SessionPublicInfo {
	const info: SessionPublicInfo = {
		mode: session.mode,
		faculty: session.faculty,
		term: session.term
	};
	if (session.dbHost) info.dbHost = session.dbHost;
	if (session.dbName) info.dbName = session.dbName;
	return info;
}

export function cookieOptions(url: URL) {
	return {
		path: '/',
		httpOnly: true,
		sameSite: 'lax' as const,
		secure: url.protocol === 'https:',
		maxAge: Math.floor(SESSION_TTL_MS / 1000)
	};
}
