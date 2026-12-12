import dgram from 'node:dgram';
import os from 'node:os';

export const MDNS_ADDR = '224.0.0.251';
export const MDNS_PORT = 5353;
export const TYPE_A = 1;
export const TYPE_ANY = 255;
export const CLASS_IN = 1;
export const DEFAULT_TTL = 120;

const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const VIRTUAL_IFACE_PATTERN =
	/loopback|wsl|vethernet|hyper-v|vmware|virtualbox|docker|tailscale|zerotier|npcap|bluetooth/i;

/**
 * Normalizes and validates an mDNS `.local` hostname.
 * @param {string} [raw='spcfaculty.local']
 * @returns {string}
 */
export function normalizeMdnsHostname(raw = 'spcfaculty.local') {
	const cleaned = String(raw ?? '')
		.trim()
		.replace(/\.+$/, '')
		.toLowerCase();
	if (!cleaned) return 'spcfaculty.local';

	const withSuffix = cleaned.endsWith('.local') ? cleaned : `${cleaned}.local`;
	const labels = withSuffix.split('.');
	if (labels.length < 2 || labels.some((label) => !LABEL_PATTERN.test(label))) {
		throw new Error(`Invalid mDNS hostname: "${raw}"`);
	}
	return withSuffix;
}

/**
 * Encodes a DNS name into length-prefixed wire labels.
 * @param {string} name
 * @returns {Buffer}
 */
export function encodeDnsName(name) {
	const labels = name.split('.').filter(Boolean);
	const parts = [];
	for (const label of labels) {
		const bytes = Buffer.from(label, 'ascii');
		parts.push(Buffer.from([bytes.length]), bytes);
	}
	parts.push(Buffer.from([0]));
	return Buffer.concat(parts);
}

/**
 * Decodes a DNS wire name with pointer decompression and cycle/bounds protection.
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ name: string; nextOffset: number } | null}
 */
export function decodeDnsName(buf, offset) {
	const labels = [];
	const visited = new Set();
	let pos = offset;
	let jumped = false;
	let nextOffset = offset;
	let jumps = 0;

	while (pos < buf.length) {
		if (visited.has(pos)) return null;
		visited.add(pos);

		const len = buf[pos];
		if (len === 0) {
			if (!jumped) nextOffset = pos + 1;
			return { name: labels.join('.'), nextOffset };
		}

		if ((len & 0xc0) === 0xc0) {
			if (pos + 1 >= buf.length) return null;
			const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
			if (ptr >= buf.length || jumps >= 16) return null;
			if (!jumped) nextOffset = pos + 2;
			pos = ptr;
			jumped = true;
			jumps += 1;
			continue;
		}

		if ((len & 0xc0) !== 0) return null;
		pos += 1;
		if (pos + len > buf.length) return null;
		labels.push(buf.subarray(pos, pos + len).toString('ascii'));
		pos += len;
	}

	return null;
}

/**
 * Parses an incoming mDNS UDP packet as a DNS query.
 * Returns null for responses or malformed packets.
 * @param {Buffer} buf
 */
export function parseMdnsQuery(buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

	const id = buf.readUInt16BE(0);
	const flags = buf.readUInt16BE(2);
	if ((flags & 0x8000) !== 0) return null;

	const qdcount = buf.readUInt16BE(4);
	if (qdcount === 0) return null;

	let offset = 12;
	const questions = [];

	for (let i = 0; i < qdcount; i += 1) {
		const decoded = decodeDnsName(buf, offset);
		if (!decoded || decoded.nextOffset + 4 > buf.length) return null;

		const qtype = buf.readUInt16BE(decoded.nextOffset);
		const rawClass = buf.readUInt16BE(decoded.nextOffset + 2);
		offset = decoded.nextOffset + 4;

		questions.push({
			name: decoded.name,
			qtype,
			qclass: rawClass & 0x7fff,
			unicastRequested: (rawClass & 0x8000) !== 0
		});
	}

	return { id, questions };
}

/**
 * Converts a dotted-quad IPv4 string into an unsigned 32-bit integer.
 * @param {string} ip
 * @returns {number | null}
 */
export function ipv4ToInt(ip) {
	const parts = String(ip).trim().split('.');
	if (parts.length !== 4) return null;
	let value = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (octet < 0 || octet > 255) return null;
		value = (value * 256) + octet;
	}
	return value >>> 0;
}

/**
 * Checks whether two IPv4 addresses share the same subnet under netmask.
 * @param {string} ipA
 * @param {string} netmask
 * @param {string} ipB
 * @returns {boolean}
 */
export function isSameSubnet(ipA, netmask, ipB) {
	const a = ipv4ToInt(ipA);
	const mask = ipv4ToInt(netmask);
	const b = ipv4ToInt(ipB);
	if (a === null || mask === null || b === null) return false;
	return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

/**
 * Extracts active physical/LAN IPv4 interfaces, excluding loopback, link-local, and virtual adapters.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [interfaces]
 */
export function getLanIpv4Candidates(interfaces = os.networkInterfaces()) {
	const candidates = [];
	for (const [interfaceName, addrs] of Object.entries(interfaces ?? {})) {
		if (!addrs || VIRTUAL_IFACE_PATTERN.test(interfaceName)) continue;
		for (const info of addrs) {
			if (!info || info.internal) continue;
			if (String(info.family) !== 'IPv4' && Number(info.family) !== 4) continue;
			if (info.address.startsWith('127.') || info.address.startsWith('169.254.')) continue;
			candidates.push({
				address: info.address,
				netmask: info.netmask || '255.255.255.0',
				interfaceName
			});
		}
	}
	return candidates;
}

/**
 * Picks the best IPv4 addresses to advertise for a querier's source IP.
 * @param {string} remoteAddress
 * @param {Array<{ address: string; netmask: string }>} candidates
 * @returns {string[]}
 */
export function selectResponseIps(remoteAddress, candidates) {
	const sameSubnet = candidates
		.filter((c) => isSameSubnet(c.address, c.netmask, remoteAddress))
		.map((c) => c.address);
	const source = sameSubnet.length > 0 ? sameSubnet : candidates.map((c) => c.address);
	return Array.from(new Set(source));
}

/**
 * Builds an RFC 6762 DNS A-record response buffer.
 * @param {{ hostname: string; ips: string[]; ttl?: number; id?: number; cacheFlush?: boolean }} params
 * @returns {Buffer}
 */
export function buildMdnsAResponse({
	hostname,
	ips,
	ttl = DEFAULT_TTL,
	id = 0,
	cacheFlush = true
}) {
	const validIps = ips
		.map((ip) => ({ ip, octets: ip.split('.').map(Number) }))
		.filter(({ octets }) => octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255));

	const header = Buffer.alloc(12);
	header.writeUInt16BE(id & 0xffff, 0);
	header.writeUInt16BE(0x8400, 2); // QR=1, AA=1
	header.writeUInt16BE(0, 4);
	header.writeUInt16BE(validIps.length, 6);

	const encodedName = encodeDnsName(hostname);
	const rrClass = CLASS_IN | (cacheFlush ? 0x8000 : 0);
	/** @type {Uint8Array[]} */
	const records = [header];

	for (const { octets } of validIps) {
		const meta = Buffer.alloc(14);
		meta.writeUInt16BE(TYPE_A, 0);
		meta.writeUInt16BE(rrClass, 2);
		meta.writeUInt32BE(ttl >>> 0, 4);
		meta.writeUInt16BE(4, 8);
		meta[10] = octets[0];
		meta[11] = octets[1];
		meta[12] = octets[2];
		meta[13] = octets[3];
		records.push(encodedName, meta);
	}

	return Buffer.concat(records);
}

/**
 * Starts a non-fatal RFC 6762 mDNS responder advertising a `.local` hostname for this PC.
 * @param {{
 *   hostname?: string;
 *   enabled?: boolean;
 *   port?: number;
 *   mdnsPort?: number;
 *   bindAddress?: string;
 *   multicast?: boolean;
 *   logger?: Pick<Console, 'log' | 'warn'>;
 *   getInterfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
 * }} [options]
 */
export function startMdnsResponder(options = {}) {
	const rawHostname = options.hostname ?? process.env.MDNS_HOSTNAME ?? 'spcfaculty.local';
	const enabled = options.enabled ?? process.env.MDNS_ENABLED !== '0';
	const loweredRaw = String(rawHostname ?? '').trim().toLowerCase();
	if (!enabled || loweredRaw === 'off' || loweredRaw === 'none') {
		return null;
	}

	const hostname = normalizeMdnsHostname(rawHostname);
	const httpPort = Number(options.port ?? 80);
	const mdnsPort = options.mdnsPort ?? MDNS_PORT;
	const multicast = options.multicast ?? true;
	const logger = options.logger ?? console;
	const getInterfaces = options.getInterfaces ?? os.networkInterfaces;

	const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
	let isListening = false;
	let closed = false;

	/** @type {(port: number) => void} */
	let resolveReady = () => {};
	/** @type {Promise<number>} */
	const ready = new Promise((resolve) => {
		resolveReady = resolve;
	});

	socket.on('error', (err) => {
		logger.warn?.(`mDNS responder disabled (${err.message})`);
		resolveReady(0);
		if (!closed) {
			closed = true;
			isListening = false;
			try {
				socket.close();
			} catch {
				// ignore socket close errors
			}
		}
	});

	socket.on('message', (msg, rinfo) => {
		if (closed) return;
		const query = parseMdnsQuery(msg);
		if (!query) return;

		const matching = query.questions.find(
			(q) =>
				q.name.toLowerCase() === hostname &&
				q.qclass === CLASS_IN &&
				(q.qtype === TYPE_A || q.qtype === TYPE_ANY)
		);
		if (!matching) return;

		const ips = selectResponseIps(rinfo.address, getLanIpv4Candidates(getInterfaces()));
		if (ips.length === 0) return;

		const isLegacyUnicast = rinfo.port !== mdnsPort;
		const sendUnicast = isLegacyUnicast || matching.unicastRequested || !multicast;
		const reply = buildMdnsAResponse({
			hostname,
			ips,
			ttl: DEFAULT_TTL,
			id: isLegacyUnicast ? query.id : 0,
			cacheFlush: !isLegacyUnicast
		});

		const targetPort = isLegacyUnicast ? rinfo.port : mdnsPort;
		const targetHost = sendUnicast ? rinfo.address : MDNS_ADDR;
		socket.send(reply, targetPort, targetHost, () => {
			// Ignore transient UDP send failures
		});
	});

	socket.on('listening', () => {
		isListening = true;
		const addr = socket.address();
		const boundPort = typeof addr === 'object' && addr ? addr.port : mdnsPort;

		if (multicast) {
			try {
				socket.setMulticastTTL(255);
				socket.setMulticastLoopback(true);
			} catch {
				// ignore socket option failures on restricted interfaces
			}

			const candidates = getLanIpv4Candidates(getInterfaces());
			let joined = false;
			for (const candidate of candidates) {
				try {
					socket.addMembership(MDNS_ADDR, candidate.address);
					joined = true;
				} catch {
					// interface may not support multicast membership
				}
			}
			if (!joined) {
				try {
					socket.addMembership(MDNS_ADDR);
				} catch {
					// non-fatal
				}
			}

			const ips = Array.from(new Set(candidates.map((c) => c.address)));
			if (ips.length > 0) {
				const announce = buildMdnsAResponse({ hostname, ips, ttl: DEFAULT_TTL });
				socket.send(announce, mdnsPort, MDNS_ADDR, () => {});
			}
		}

		const suffix = httpPort === 80 ? '' : `:${httpPort}`;
		logger.log?.(`mDNS responder active: http://${hostname}${suffix}`);
		resolveReady(boundPort);
	});

	try {
		if (options.bindAddress) {
			socket.bind(mdnsPort, options.bindAddress);
		} else {
			socket.bind(mdnsPort);
		}
	} catch (err) {
		logger.warn?.(`mDNS responder disabled (${err instanceof Error ? err.message : String(err)})`);
		closed = true;
		resolveReady(0);
	}

	async function close() {
		if (closed) return;
		closed = true;

		if (isListening && multicast) {
			const ips = Array.from(new Set(getLanIpv4Candidates(getInterfaces()).map((c) => c.address)));
			if (ips.length > 0) {
				const goodbye = buildMdnsAResponse({ hostname, ips, ttl: 0 });
				await /** @type {Promise<void>} */ (
					new Promise((resolve) => {
						const timer = setTimeout(() => resolve(), 150);
						timer.unref?.();
						socket.send(goodbye, mdnsPort, MDNS_ADDR, () => {
							clearTimeout(timer);
							resolve();
						});
					})
				);
			}
		}

		if (isListening) {
			isListening = false;
			await /** @type {Promise<void>} */ (
				new Promise((resolve) => {
					try {
						socket.close(() => resolve());
					} catch {
						resolve();
					}
				})
			);
		} else {
			try {
				socket.close();
			} catch {
				// already closed
			}
		}
	}

	return {
		hostname,
		socket,
		ready,
		close
	};
}
