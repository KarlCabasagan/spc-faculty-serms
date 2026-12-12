import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	checkDatabaseReachability,
	resetDatabaseReachabilityCache
} from '../src/lib/server/db-status';

describe('db-status reachability probe', () => {
	afterEach(() => {
		resetDatabaseReachabilityCache();
	});

	it('returns online: true when a TCP server accepts connections', async () => {
		const server = createServer((socket) => {
			socket.end();
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

		try {
			const addr = server.address();
			if (!addr || typeof addr === 'string') {
				throw new Error('Expected TCP address');
			}

			const status = await checkDatabaseReachability('127.0.0.1', addr.port);
			expect(status.online).toBe(true);
			expect(Number.isNaN(Date.parse(status.checkedAt))).toBe(false);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it('returns online: false when the target TCP port is closed', async () => {
		const server = createServer();
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
		const addr = server.address();
		if (!addr || typeof addr === 'string') {
			server.close();
			throw new Error('Expected TCP address');
		}
		const closedPort = addr.port;
		await new Promise<void>((resolve) => server.close(() => resolve()));

		const status = await checkDatabaseReachability('127.0.0.1', closedPort, { timeoutMs: 400 });
		expect(status.online).toBe(false);
		expect(Number.isNaN(Date.parse(status.checkedAt))).toBe(false);
	});

	it('returns online: false when probe times out', async () => {
		const slowProbe = vi.fn(
			() =>
				new Promise<boolean>(() => {
					// intentionally never settles to exercise timeout guard
				})
		);

		const status = await checkDatabaseReachability('192.168.8.10', 5432, {
			timeoutMs: 30,
			probe: slowProbe
		});

		expect(status.online).toBe(false);
		expect(slowProbe).toHaveBeenCalledTimes(1);
	});

	it('caches results within TTL, deduplicates in-flight probes, and supports bypassCache', async () => {
		let resolveProbe!: (value: boolean) => void;
		const probe = vi.fn(
			() =>
				new Promise<boolean>((resolve) => {
					resolveProbe = resolve;
				})
		);

		const firstPromise = checkDatabaseReachability('192.168.8.10', 5432, {
			cacheTtlMs: 5000,
			probe
		});
		const secondPromise = checkDatabaseReachability('192.168.8.10', 5432, {
			cacheTtlMs: 5000,
			probe
		});

		resolveProbe(true);
		const [first, second] = await Promise.all([firstPromise, secondPromise]);

		expect(first.online).toBe(true);
		expect(second).toEqual(first);
		expect(probe).toHaveBeenCalledTimes(1);

		const cached = await checkDatabaseReachability('192.168.8.10', 5432, {
			cacheTtlMs: 5000,
			probe
		});
		expect(cached).toEqual(first);
		expect(probe).toHaveBeenCalledTimes(1);

		const freshProbe = vi.fn(async () => false);
		const bypassed = await checkDatabaseReachability('192.168.8.10', 5432, {
			cacheTtlMs: 5000,
			bypassCache: true,
			probe: freshProbe
		});
		expect(bypassed.online).toBe(false);
		expect(freshProbe).toHaveBeenCalledTimes(1);
	});
});
