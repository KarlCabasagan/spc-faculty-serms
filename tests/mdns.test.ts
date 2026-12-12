import dgram from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import {
	buildMdnsAQuery,
	buildMdnsAResponse,
	CLASS_IN,
	decodeDnsName,
	encodeDnsName,
	getLanIpv4Candidates,
	parseMdnsAResponse,
	parseMdnsQuery,
	selectResponseIps,
	startMdnsResponder,
	TYPE_A,
	TYPE_ANY,
	normalizeMdnsHostname
} from '../scripts/mdns.mjs';

function buildTestQueryPacket({
	id = 0x1234,
	flags = 0x0100,
	name = 'spcfaculty.local',
	qtype = TYPE_A,
	qclass = CLASS_IN,
	unicast = false
} = {}) {
	const header = Buffer.alloc(12);
	header.writeUInt16BE(id, 0);
	header.writeUInt16BE(flags, 2);
	header.writeUInt16BE(1, 4); // qdcount = 1
	const qname = encodeDnsName(name);
	const tail = Buffer.alloc(4);
	tail.writeUInt16BE(qtype, 0);
	tail.writeUInt16BE(qclass | (unicast ? 0x8000 : 0), 2);
	return Buffer.concat([header, qname, tail]);
}

describe('mdns pure DNS & network helpers', () => {
	it('normalizes local hostnames and rejects invalid characters', () => {
		expect(normalizeMdnsHostname()).toBe('spcfaculty.local');
		expect(normalizeMdnsHostname('  SPCfaculty.LOCAL.  ')).toBe('spcfaculty.local');
		expect(normalizeMdnsHostname('spcfaculty')).toBe('spcfaculty.local');
		expect(() => normalizeMdnsHostname('bad host!')).toThrow();
		expect(() => normalizeMdnsHostname('-invalid.local')).toThrow();
	});

	it('encodes and decodes DNS names including compression pointers, rejecting cyclic/truncated buffers', () => {
		const encoded = encodeDnsName('spcfaculty.local');
		const decoded = decodeDnsName(encoded, 0);
		expect(decoded).toEqual({ name: 'spcfaculty.local', nextOffset: encoded.length });

		// Compression pointer: "sub" + pointer to offset 0 ("spcfaculty.local")
		const prefix = Buffer.from([3, 0x73, 0x75, 0x62, 0xc0, 0x00]);
		const combined = Buffer.concat([encoded, prefix]);
		const ptrDecoded = decodeDnsName(combined, encoded.length);
		expect(ptrDecoded).toEqual({
			name: 'sub.spcfaculty.local',
			nextOffset: combined.length
		});

		// Cyclic pointer: offset 0 points to offset 0
		const cyclic = Buffer.from([0xc0, 0x00]);
		expect(decodeDnsName(cyclic, 0)).toBeNull();

		// Truncated label
		const truncated = Buffer.from([5, 0x61, 0x62]);
		expect(decodeDnsName(truncated, 0)).toBeNull();
	});

	it('parses mDNS queries (A, ANY, QU bit) and rejects responses or malformed packets', () => {
		const qA = buildTestQueryPacket({ id: 0x0042, name: 'spcfaculty.local', qtype: TYPE_A, unicast: true });
		expect(parseMdnsQuery(qA)).toEqual({
			id: 0x0042,
			questions: [
				{
					name: 'spcfaculty.local',
					qtype: TYPE_A,
					qclass: CLASS_IN,
					unicastRequested: true
				}
			]
		});

		const qAny = buildTestQueryPacket({ name: 'spcfaculty.local', qtype: TYPE_ANY });
		expect(parseMdnsQuery(qAny)?.questions[0]?.qtype).toBe(TYPE_ANY);

		// Response packet (QR bit = 1) must be ignored
		const responseLike = buildTestQueryPacket({ flags: 0x8400 });
		expect(parseMdnsQuery(responseLike)).toBeNull();

		// Short buffer
		expect(parseMdnsQuery(Buffer.alloc(6))).toBeNull();
	});

	it('filters out loopback, link-local, and virtual adapters and prefers matching subnet IPs', () => {
		const fakeInterfaces = {
			Loopback: [
				{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true, mac: '', cidr: null }
			],
			'vEthernet (WSL)': [
				{ address: '172.25.16.1', netmask: '255.255.240.0', family: 'IPv4', internal: false, mac: '', cidr: null }
			],
			'Local Area Connection* 9': [
				{ address: '169.254.10.2', netmask: '255.255.0.0', family: 'IPv4', internal: false, mac: '', cidr: null }
			],
			'Wi-Fi': [
				{ address: '192.168.8.45', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }
			],
			Ethernet: [
				{ address: '10.10.2.20', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }
			]
		};

		const candidates = getLanIpv4Candidates(fakeInterfaces as unknown as NodeJS.Dict<never>);
		expect(candidates.map((c) => c.address)).toEqual(['192.168.8.45', '10.10.2.20']);

		expect(selectResponseIps('192.168.8.99', candidates)).toEqual(['192.168.8.45']);
		expect(selectResponseIps('10.10.2.50', candidates)).toEqual(['10.10.2.20']);
		expect(selectResponseIps('172.16.0.5', candidates)).toEqual(['192.168.8.45', '10.10.2.20']);
	});

	it('builds RFC 6762 A-record response and TTL=0 goodbye packet', () => {
		const packet = buildMdnsAResponse({
			hostname: 'spcfaculty.local',
			ips: ['192.168.8.45'],
			ttl: 120,
			id: 0,
			cacheFlush: true
		});
		expect(packet.readUInt16BE(2)).toBe(0x8400); // QR=1, AA=1
		expect(packet.readUInt16BE(6)).toBe(1); // ANCOUNT=1
		// Last 4 bytes are the IPv4 address
		expect(Array.from(packet.subarray(packet.length - 4))).toEqual([192, 168, 8, 45]);

		const goodbye = buildMdnsAResponse({
			hostname: 'spcfaculty.local',
			ips: ['192.168.8.45'],
			ttl: 0
		});
		// TTL sits 6 bytes before the 4-byte RDATA (2-byte RDLENGTH + 4-byte IP)
		expect(goodbye.readUInt32BE(goodbye.length - 10)).toBe(0);
	});

	it('builds mDNS A queries and parses mDNS A-record responses including compressed names and TTL=0', () => {
		const queryPacket = buildMdnsAQuery({ hostname: 'spcfaculty.local', id: 0x0042, unicast: true });
		expect(parseMdnsQuery(queryPacket)).toEqual({
			id: 0x0042,
			questions: [
				{
					name: 'spcfaculty.local',
					qtype: TYPE_A,
					qclass: CLASS_IN,
					unicastRequested: true
				}
			]
		});
		expect(parseMdnsAResponse(queryPacket)).toBeNull();

		const resp = buildMdnsAResponse({
			hostname: 'spcfaculty.local',
			ips: ['192.168.8.45', '10.10.2.20'],
			ttl: 15,
			id: 0x0042,
			cacheFlush: true
		});
		expect(parseMdnsAResponse(resp)).toEqual({
			id: 0x0042,
			answers: [
				{ name: 'spcfaculty.local', ttl: 15, cacheFlush: true, ip: '192.168.8.45' },
				{ name: 'spcfaculty.local', ttl: 15, cacheFlush: true, ip: '10.10.2.20' }
			]
		});

		// Compressed answer name + non-A TXT record skipped + TTL=0 goodbye A record
		const header = Buffer.alloc(12);
		header.writeUInt16BE(0, 0);
		header.writeUInt16BE(0x8400, 2);
		header.writeUInt16BE(1, 4); // qdcount = 1
		header.writeUInt16BE(2, 6); // ancount = 2
		const qname = encodeDnsName('spcfaculty.local');
		const qtail = Buffer.from([0x00, TYPE_A, 0x00, CLASS_IN]);
		const txtAnswer = Buffer.from([
			0xc0, 0x0c, // pointer to qname at offset 12
			0x00, 16, // TYPE_TXT
			0x00, CLASS_IN,
			0x00, 0x00, 0x00, 60, // ttl = 60
			0x00, 0x02, 0x01, 0x61 // rdlength = 2
		]);
		const goodbyeAnswer = Buffer.from([
			0xc0, 0x0c,
			0x00, TYPE_A,
			0x80, CLASS_IN, // cacheFlush = true
			0x00, 0x00, 0x00, 0x00, // ttl = 0
			0x00, 0x04, 192, 168, 8, 99
		]);
		const mixed = Buffer.concat([header, qname, qtail, txtAnswer, goodbyeAnswer]);
		expect(parseMdnsAResponse(mixed)).toEqual({
			id: 0,
			answers: [{ name: 'spcfaculty.local', ttl: 0, cacheFlush: true, ip: '192.168.8.99' }]
		});

		// Malformed / truncated buffer returns null
		expect(parseMdnsAResponse(Buffer.alloc(6))).toBeNull();
		expect(parseMdnsAResponse(mixed.subarray(0, mixed.length - 2))).toBeNull();
	});
});

describe('startMdnsResponder live UDP loop', () => {
	const cleanups: Array<() => Promise<void>> = [];

	afterEach(async () => {
		while (cleanups.length > 0) {
			const fn = cleanups.pop();
			if (fn) await fn();
		}
	});

	it('answers A queries for spcfaculty.local with the department PC LAN IPv4 address', async () => {
		const mdns = startMdnsResponder({
			hostname: 'spcfaculty.local',
			port: 80,
			mdnsPort: 0,
			bindAddress: '127.0.0.1',
			multicast: false,
			logger: { log: () => {}, warn: () => {} },
			getInterfaces: () =>
				({
					'Wi-Fi': [
						{
							address: '192.168.8.45',
							netmask: '255.255.255.0',
							family: 'IPv4',
							internal: false,
							mac: '00:00:00:00:00:00',
							cidr: '192.168.8.45/24'
						}
					]
				}) as unknown as ReturnType<typeof import('node:os').networkInterfaces>
		});
		expect(mdns).not.toBeNull();
		cleanups.push(() => mdns!.close());

		const assignedPort = await mdns!.ready;
		expect(assignedPort).toBeGreaterThan(0);

		const client = dgram.createSocket('udp4');
		cleanups.push(
			() =>
				new Promise<void>((resolve) => {
					try {
						client.close(() => resolve());
					} catch {
						resolve();
					}
				})
		);

		const response = await new Promise<Buffer>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('Timed out waiting for mDNS reply')), 2000);
			client.once('message', (msg) => {
				clearTimeout(timer);
				resolve(msg);
			});
			client.once('error', (err) => {
				clearTimeout(timer);
				reject(err);
			});

			const query = buildTestQueryPacket({
				id: 0x2468,
				name: 'spcfaculty.local',
				qtype: TYPE_A
			});
			client.send(query, assignedPort, '127.0.0.1');
		});

		expect(response.readUInt16BE(0)).toBe(0x2468);
		expect(response.readUInt16BE(2)).toBe(0x8400);
		expect(response.readUInt16BE(6)).toBe(1);
		expect(Array.from(response.subarray(response.length - 4))).toEqual([192, 168, 8, 45]);
	});

	it('suppresses query replies when inactive, invokes onResponse for incoming responses, and replies once active', async () => {
		let active = false;
		const seenResponses: Array<{ answers: Array<{ ip: string; ttl: number }>; fromPort: number }> = [];

		const mdns = startMdnsResponder({
			hostname: 'spcfaculty.local',
			port: 80,
			mdnsPort: 0,
			bindAddress: '127.0.0.1',
			multicast: false,
			announceOnStart: false,
			isActive: () => active,
			onResponse: (parsed, rinfo) => {
				seenResponses.push({ answers: parsed.answers, fromPort: rinfo.port });
			},
			logger: { log: () => {}, warn: () => {} },
			getInterfaces: () =>
				({
					'Wi-Fi': [
						{
							address: '192.168.8.45',
							netmask: '255.255.255.0',
							family: 'IPv4',
							internal: false,
							mac: '00:00:00:00:00:00',
							cidr: '192.168.8.45/24'
						}
					]
				}) as unknown as ReturnType<typeof import('node:os').networkInterfaces>
		});
		expect(mdns).not.toBeNull();
		cleanups.push(() => mdns!.close());

		const assignedPort = await mdns!.ready;
		expect(assignedPort).toBeGreaterThan(0);
		expect(mdns!.getLocalIps()).toEqual(['192.168.8.45']);
		expect(() => mdns!.refreshMemberships()).not.toThrow();

		const client = dgram.createSocket('udp4');
		cleanups.push(
			() =>
				new Promise<void>((resolve) => {
					try {
						client.close(() => resolve());
					} catch {
						resolve();
					}
				})
		);

		// While inactive, queries must NOT be answered
		let receivedWhileInactive = false;
		client.on('message', () => {
			receivedWhileInactive = true;
		});
		client.send(buildMdnsAQuery({ hostname: 'spcfaculty.local', id: 1 }), assignedPort, '127.0.0.1');
		await new Promise((r) => setTimeout(r, 120));
		expect(receivedWhileInactive).toBe(false);

		// Incoming DNS response must still be delivered to onResponse while inactive
		const peerPacket = buildMdnsAResponse({
			hostname: 'spcfaculty.local',
			ips: ['192.168.8.88'],
			ttl: 15
		});
		client.send(peerPacket, assignedPort, '127.0.0.1');
		await new Promise((r) => setTimeout(r, 80));
		expect(seenResponses).toHaveLength(1);
		expect(seenResponses[0]?.answers[0]).toMatchObject({
			ip: '192.168.8.88',
			ttl: 15
		});

		// Once active, queries ARE answered
		active = true;
		const reply = await new Promise<Buffer>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('Timed out waiting for active reply')), 1500);
			client.once('message', (msg) => {
				clearTimeout(timer);
				resolve(msg);
			});
			client.send(buildMdnsAQuery({ hostname: 'spcfaculty.local', id: 0x7777 }), assignedPort, '127.0.0.1');
		});
		expect(parseMdnsAResponse(reply)?.answers[0]?.ip).toBe('192.168.8.45');
	});
});
