import net from 'node:net';

export interface ServerStatus {
	online: boolean;
	checkedAt: string;
}

export interface ReachabilityCheckOptions {
	timeoutMs?: number;
	cacheTtlMs?: number;
	bypassCache?: boolean;
	probe?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
}

const DEFAULT_TIMEOUT_MS = 1200;
const DEFAULT_CACHE_TTL_MS = 5000;

interface CacheEntry {
	status: ServerStatus;
	expiresAt: number;
}

const statusCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<ServerStatus>>();

function probeTcpPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const socket = net.createConnection({ host, port });

		const finish = (online: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.removeAllListeners();
			socket.destroy();
			resolve(online);
		};

		const timer = setTimeout(() => finish(false), timeoutMs);
		timer.unref?.();

		socket.once('connect', () => finish(true));
		socket.once('error', () => finish(false));
		socket.once('timeout', () => finish(false));
	});
}

async function runProbeWithTimeout(
	probe: (host: string, port: number, timeoutMs: number) => Promise<boolean>,
	host: string,
	port: number,
	timeoutMs: number
): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const timeoutPromise = new Promise<boolean>((resolve) => {
			timer = setTimeout(() => resolve(false), timeoutMs);
			timer.unref?.();
		});
		return await Promise.race([
			probe(host, port, timeoutMs).catch(() => false),
			timeoutPromise
		]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

export async function checkDatabaseReachability(
	host: string,
	port: number,
	options: ReachabilityCheckOptions = {}
): Promise<ServerStatus> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
	const cacheKey = `${host}:${port}`;
	const now = Date.now();

	if (!options.bypassCache) {
		const cached = statusCache.get(cacheKey);
		if (cached && cached.expiresAt > now) {
			return cached.status;
		}
		const pending = inFlight.get(cacheKey);
		if (pending) {
			return pending;
		}
	}

	const probeFn = options.probe ?? probeTcpPort;
	const task = runProbeWithTimeout(probeFn, host, port, timeoutMs)
		.then((online): ServerStatus => {
			const status: ServerStatus = {
				online,
				checkedAt: new Date().toISOString()
			};
			if (cacheTtlMs > 0) {
				statusCache.set(cacheKey, {
					status,
					expiresAt: Date.now() + cacheTtlMs
				});
			}
			return status;
		})
		.finally(() => {
			if (inFlight.get(cacheKey) === task) {
				inFlight.delete(cacheKey);
			}
		});

	if (!options.bypassCache) {
		inFlight.set(cacheKey, task);
	}

	return task;
}

export function resetDatabaseReachabilityCache(): void {
	statusCache.clear();
	inFlight.clear();
}
