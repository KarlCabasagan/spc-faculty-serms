import { randomBytes } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { performance } from 'node:perf_hooks';

export const INCUMBENCY_MARGIN_MS = 5000;
const MAX_STATUS_BYTES = 16 * 1024;

/**
 * Decides whether the local active node should yield to a competing active peer.
 * Established incumbents (>= INCUMBENCY_MARGIN_MS longer uptime) always win;
 * near-simultaneous elections break ties deterministically by lexicographical nodeId.
 * @param {{ nodeId: string; activeForMs?: number | null }} self
 * @param {{ nodeId?: string; role?: string; activeForMs?: number | null } | null | undefined} peer
 * @returns {boolean}
 */
export function shouldYieldToPeer(self, peer) {
	if (!peer || peer.role !== 'active' || !peer.nodeId || peer.nodeId === self.nodeId) {
		return false;
	}

	const selfActiveFor = Math.max(0, Number(self.activeForMs ?? 0));
	const peerActiveFor = Math.max(0, Number(peer.activeForMs ?? 0));

	if (Math.abs(peerActiveFor - selfActiveFor) >= INCUMBENCY_MARGIN_MS) {
		return peerActiveFor > selfActiveFor;
	}

	return peer.nodeId < self.nodeId;
}

/**
 * Probes a peer node's `/_ha/status` endpoint over HTTP.
 * @param {string} ip
 * @param {number} port
 * @param {number} [timeoutMs=1200]
 * @returns {Promise<{
 *   ok: boolean;
 *   app?: string;
 *   nodeId?: string;
 *   hostName?: string;
 *   hostname?: string;
 *   port?: number;
 *   role?: string;
 *   activeForMs?: number;
 *   ips?: string[];
 * } | null>}
 */
export function fetchPeerStatus(ip, port, timeoutMs = 1200) {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (value = null) => {
			if (settled) return;
			settled = true;
			resolve(value);
		};

		const req = http.get(
			{
				host: ip,
				port,
				path: '/_ha/status',
				timeout: timeoutMs
			},
			(res) => {
				if (res.statusCode !== 200) {
					res.resume();
					finish(null);
					return;
				}

				/** @type {Buffer[]} */
				const chunks = [];
				let totalBytes = 0;

				res.on('data', (chunk) => {
					const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
					totalBytes += buf.length;
					if (totalBytes > MAX_STATUS_BYTES) {
						res.destroy();
						finish(null);
						return;
					}
					chunks.push(buf);
				});

				res.on('end', () => {
					try {
						const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
						if (!parsed || typeof parsed !== 'object') {
							finish(null);
							return;
						}
						finish(parsed);
					} catch {
						finish(null);
					}
				});

				res.on('error', () => finish(null));
			}
		);

		req.on('timeout', () => {
			req.destroy();
			finish(null);
		});

		req.on('error', () => finish(null));
	});
}

/**
 * Coordinates N-node non-preemptive active/standby failover over mDNS + HTTP health probes.
 * @param {{
 *   hostname?: string;
 *   port?: number;
 *   nodeId?: string;
 *   hostName?: string;
 *   mdns: {
 *     getLocalIps: () => string[];
 *     refreshMemberships: () => void;
 *     sendQuery: (opts?: { unicast?: boolean }) => Promise<void>;
 *     announce: (ttl?: number) => Promise<void>;
 *     sendGoodbye: () => Promise<void>;
 *   };
 *   probePeer?: typeof fetchPeerStatus;
 *   now?: () => number;
 *   wallNow?: () => number;
 *   random?: () => number;
 *   logger?: Pick<Console, 'log' | 'warn'>;
 *   probeCount?: number;
 *   probeIntervalMs?: number;
 *   electionMinDelayMs?: number;
 *   electionJitterMs?: number;
 *   pollIntervalMs?: number;
 *   pollTimeoutMs?: number;
 *   maxMissedPolls?: number;
 *   announceIntervalMs?: number;
 *   reprobeWhenOfflineMs?: number;
 * }} options
 */
export function createFailoverCoordinator(options) {
	const hostname = String(options.hostname ?? 'spcfaculty.local').toLowerCase();
	const port = Number(options.port ?? 80);
	const hostName = options.hostName ?? os.hostname();
	const nodeId =
		options.nodeId ?? `${hostName.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${randomBytes(4).toString('hex')}`;
	const mdns = options.mdns;
	const probePeer = options.probePeer ?? fetchPeerStatus;
	const now = options.now ?? (() => performance.now());
	const wallNow = options.wallNow ?? (() => Date.now());
	const random = options.random ?? Math.random;
	const logger = options.logger ?? console;

	const probeCount = Math.max(1, options.probeCount ?? 3);
	const probeIntervalMs = Math.max(10, options.probeIntervalMs ?? 600);
	const electionMinDelayMs = Math.max(0, options.electionMinDelayMs ?? 300);
	const electionJitterMs = Math.max(0, options.electionJitterMs ?? 1500);
	const pollIntervalMs = Math.max(20, options.pollIntervalMs ?? 2000);
	const pollTimeoutMs = Math.max(20, options.pollTimeoutMs ?? 1200);
	const maxMissedPolls = Math.max(1, options.maxMissedPolls ?? 2);
	const announceIntervalMs = Math.max(50, options.announceIntervalMs ?? 10000);
	const reprobeWhenOfflineMs = Math.max(50, options.reprobeWhenOfflineMs ?? 3000);

	const startedAt = wallNow();
	/** @type {'probing' | 'active' | 'standby' | 'stopped'} */
	let role = 'probing';
	let stopped = false;
	/** @type {number | null} */
	let activeSinceMono = null;
	/** @type {number | null} */
	let activeSince = null;
	/** @type {{ ip: string; nodeId: string; hostName: string } | null} */
	let activePeer = null;
	let missedPolls = 0;

	/** @type {Set<ReturnType<typeof setTimeout>>} */
	const timers = new Set();
	/** @type {ReturnType<typeof setInterval> | null} */
	let activeInterval = null;
	/** @type {ReturnType<typeof setInterval> | null} */
	let standbyInterval = null;
	/** @type {Set<string>} */
	const probingIps = new Set();

	function clearAllTimers() {
		for (const timer of timers) {
			clearTimeout(timer);
		}
		timers.clear();
		if (activeInterval) {
			clearInterval(activeInterval);
			activeInterval = null;
		}
		if (standbyInterval) {
			clearInterval(standbyInterval);
			standbyInterval = null;
		}
	}

	/**
	 * @param {() => void} fn
	 * @param {number} delayMs
	 */
	function scheduleTimeout(fn, delayMs) {
		const timer = setTimeout(() => {
			timers.delete(timer);
			if (!stopped) fn();
		}, delayMs);
		timer.unref?.();
		timers.add(timer);
		return timer;
	}

	function getActiveForMs() {
		if (role !== 'active' || activeSinceMono === null) return 0;
		return Math.max(0, Math.round(now() - activeSinceMono));
	}

	/**
	 * @param {unknown} peer
	 * @returns {peer is { ok: true; app: string; nodeId: string; hostName: string; hostname: string; role: string; activeForMs?: number }}
	 */
	function isValidActivePeerStatus(peer) {
		if (!peer || typeof peer !== 'object') return false;
		const p = /** @type {Record<string, unknown>} */ (peer);
		return (
			p.ok === true &&
			p.app === 'faculty-serms' &&
			typeof p.hostname === 'string' &&
			p.hostname.toLowerCase() === hostname &&
			typeof p.nodeId === 'string' &&
			p.nodeId.length > 0 &&
			p.nodeId !== nodeId &&
			p.role === 'active'
		);
	}

	function promoteToActive() {
		if (stopped) return;
		if (mdns.getLocalIps().length === 0) {
			startProbing(reprobeWhenOfflineMs);
			return;
		}

		clearAllTimers();
		role = 'active';
		activeSinceMono = now();
		activeSince = wallNow();
		activePeer = null;
		missedPolls = 0;

		const suffix = port === 80 ? '' : `:${port}`;
		logger.log?.(`Failover role: ACTIVE (${hostName}) — serving http://${hostname}${suffix}`);

		void mdns.announce();
		scheduleTimeout(() => {
			if (role === 'active') void mdns.announce();
		}, Math.min(400, Math.floor(probeIntervalMs)));
		scheduleTimeout(() => {
			if (role === 'active') void mdns.announce();
		}, Math.min(1000, probeIntervalMs * 2));

		activeInterval = setInterval(() => {
			if (stopped || role !== 'active') return;
			mdns.refreshMemberships();
			if (mdns.getLocalIps().length === 0) {
				logger.warn?.('LAN interface offline; stepping down from ACTIVE to probing.');
				startProbing(reprobeWhenOfflineMs);
				return;
			}
			void mdns.announce();
		}, announceIntervalMs);
		activeInterval.unref?.();
	}

	/**
	 * @param {{ ip: string; nodeId: string; hostName: string }} peer
	 */
	function enterStandby(peer) {
		if (stopped) return;
		const peerChanged =
			role !== 'standby' ||
			!activePeer ||
			activePeer.ip !== peer.ip ||
			activePeer.nodeId !== peer.nodeId;

		clearAllTimers();
		role = 'standby';
		activeSinceMono = null;
		activeSince = null;
		activePeer = {
			ip: peer.ip,
			nodeId: peer.nodeId,
			hostName: peer.hostName || peer.ip
		};
		missedPolls = 0;

		if (peerChanged) {
			logger.log?.(
				`Failover role: STANDBY (${hostName}) — active host is ${activePeer.hostName} (${activePeer.ip})`
			);
		}

		standbyInterval = setInterval(() => {
			if (stopped || role !== 'standby' || !activePeer) return;
			const target = activePeer;
			mdns.refreshMemberships();

			void probePeer(target.ip, port, pollTimeoutMs).then((status) => {
				if (stopped || role !== 'standby' || !activePeer || activePeer.ip !== target.ip) return;
				if (isValidActivePeerStatus(status)) {
					activePeer = {
						ip: target.ip,
						nodeId: status.nodeId,
						hostName: typeof status.hostName === 'string' && status.hostName ? status.hostName : target.hostName
					};
					missedPolls = 0;
					return;
				}

				missedPolls += 1;
				if (missedPolls >= maxMissedPolls) {
					logger.warn?.(
						`Active host ${target.hostName} (${target.ip}) unreachable; starting failover election.`
					);
					const jitter = electionMinDelayMs + Math.floor(random() * electionJitterMs);
					startProbing(jitter);
				}
			});
		}, pollIntervalMs);
		standbyInterval.unref?.();
	}

	/**
	 * @param {number} [initialDelayMs=0]
	 */
	function startProbing(initialDelayMs = 0) {
		if (stopped) return;
		clearAllTimers();
		role = 'probing';
		activeSinceMono = null;
		activeSince = null;
		activePeer = null;
		missedPolls = 0;

		const runProbeCycle = () => {
			if (stopped || role !== 'probing') return;
			mdns.refreshMemberships();
			if (mdns.getLocalIps().length === 0) {
				scheduleTimeout(() => startProbing(0), reprobeWhenOfflineMs);
				return;
			}

			let sent = 0;
			const sendNext = () => {
				if (stopped || role !== 'probing') return;
				if (mdns.getLocalIps().length === 0) {
					scheduleTimeout(() => startProbing(0), reprobeWhenOfflineMs);
					return;
				}
				if (sent < probeCount) {
					sent += 1;
					void mdns.sendQuery();
					scheduleTimeout(sendNext, probeIntervalMs);
				} else {
					promoteToActive();
				}
			};
			sendNext();
		};

		if (initialDelayMs > 0) {
			scheduleTimeout(runProbeCycle, initialDelayMs);
		} else {
			runProbeCycle();
		}
	}

	/**
	 * Handles incoming parsed mDNS A-record responses from LAN peers.
	 * @param {{ id: number; answers: Array<{ name: string; ttl: number; cacheFlush: boolean; ip: string }> }} parsed
	 * @param {{ address: string; port: number }} _rinfo
	 */
	function handleMdnsResponse(parsed, _rinfo) {
		if (stopped || !parsed || !Array.isArray(parsed.answers)) return;
		const localIps = new Set(mdns.getLocalIps());

		for (const answer of parsed.answers) {
			if (answer.name.toLowerCase() !== hostname) continue;
			if (!answer.ip || localIps.has(answer.ip)) continue;

			if (answer.ttl === 0) {
				if (role === 'standby' && activePeer && activePeer.ip === answer.ip) {
					logger.log?.(
						`Active host ${activePeer.hostName} (${answer.ip}) announced shutdown; starting election.`
					);
					const jitter = electionMinDelayMs + Math.floor(random() * electionJitterMs);
					startProbing(jitter);
				}
				continue;
			}

			if (probingIps.has(answer.ip)) continue;
			probingIps.add(answer.ip);
			const candidateIp = answer.ip;

			void probePeer(candidateIp, port, pollTimeoutMs)
				.then((peer) => {
					if (stopped || !isValidActivePeerStatus(peer)) return;

					const peerInfo = {
						ip: candidateIp,
						nodeId: peer.nodeId,
						hostName: typeof peer.hostName === 'string' && peer.hostName ? peer.hostName : candidateIp
					};

					if (role === 'probing') {
						enterStandby(peerInfo);
					} else if (role === 'standby') {
						enterStandby(peerInfo);
					} else if (role === 'active') {
						if (shouldYieldToPeer({ nodeId, activeForMs: getActiveForMs() }, peer)) {
							logger.warn?.(
								`Split-brain resolved: yielding to active host ${peerInfo.hostName} (${peerInfo.ip}).`
							);
							void mdns.sendGoodbye();
							enterStandby(peerInfo);
						} else {
							void mdns.announce();
						}
					}
				})
				.finally(() => {
					probingIps.delete(candidateIp);
				});
		}
	}

	function start() {
		if (stopped) return;
		startProbing(0);
	}

	async function stop() {
		if (stopped) return;
		const wasActive = role === 'active';
		stopped = true;
		clearAllTimers();
		if (wasActive) {
			await mdns.sendGoodbye().catch(() => {});
		}
		role = 'stopped';
		activeSinceMono = null;
		activeSince = null;
		activePeer = null;
	}

	function getStatus() {
		return {
			ok: true,
			app: 'faculty-serms',
			nodeId,
			hostName,
			hostname,
			port,
			role,
			activeForMs: getActiveForMs(),
			activeSince,
			startedAt,
			activePeer,
			ips: mdns.getLocalIps()
		};
	}

	return {
		nodeId,
		hostName,
		start,
		stop,
		isActive: () => role === 'active',
		getStatus,
		handleMdnsResponse
	};
}
