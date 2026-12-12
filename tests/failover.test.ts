import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createFailoverCoordinator,
	INCUMBENCY_MARGIN_MS,
	shouldYieldToPeer
} from '../scripts/failover.mjs';

interface MockNode {
	nodeId: string;
	hostName: string;
	ip: string;
	online: boolean;
	failover: ReturnType<typeof createFailoverCoordinator>;
	announcements: Array<{ ttl: number; ips: string[] }>;
	goodbyes: number;
	queries: number;
}

class MockLanBus {
	nodes = new Map<string, MockNode>();
	httpHealthy = new Map<string, boolean>();

	createNode(
		nodeId: string,
		ip: string,
		options: {
			hostName?: string;
			online?: boolean;
			random?: () => number;
			now?: () => number;
			probeCount?: number;
			probeIntervalMs?: number;
			electionMinDelayMs?: number;
			electionJitterMs?: number;
			pollIntervalMs?: number;
			maxMissedPolls?: number;
			announceIntervalMs?: number;
			reprobeWhenOfflineMs?: number;
		} = {}
	): MockNode {
		const hostName = options.hostName ?? nodeId.toUpperCase();
		const node: MockNode = {
			nodeId,
			hostName,
			ip,
			online: options.online ?? true,
			announcements: [],
			goodbyes: 0,
			queries: 0,
			failover: null as unknown as ReturnType<typeof createFailoverCoordinator>
		};
		this.httpHealthy.set(ip, true);

		const mdns = {
			getLocalIps: () => (node.online ? [node.ip] : []),
			refreshMemberships: () => {},
			sendQuery: async () => {
				node.queries += 1;
				if (!node.online) return;
				for (const other of this.nodes.values()) {
					if (other.nodeId === node.nodeId || !other.online) continue;
					if (other.failover.isActive()) {
						node.failover.handleMdnsResponse(
							{
								id: 0,
								answers: [{ name: 'spcfaculty.local', ttl: 15, cacheFlush: true, ip: other.ip }]
							},
							{ address: other.ip, port: 5353 }
						);
					}
				}
			},
			announce: async (ttl = 15) => {
				if (!node.online) return;
				node.announcements.push({ ttl, ips: [node.ip] });
				for (const other of this.nodes.values()) {
					if (other.nodeId === node.nodeId || !other.online) continue;
					other.failover.handleMdnsResponse(
						{
							id: 0,
							answers: [{ name: 'spcfaculty.local', ttl, cacheFlush: true, ip: node.ip }]
						},
						{ address: node.ip, port: 5353 }
					);
				}
			},
			sendGoodbye: async () => {
				if (!node.online) return;
				node.goodbyes += 1;
				for (const other of this.nodes.values()) {
					if (other.nodeId === node.nodeId || !other.online) continue;
					other.failover.handleMdnsResponse(
						{
							id: 0,
							answers: [{ name: 'spcfaculty.local', ttl: 0, cacheFlush: true, ip: node.ip }]
						},
						{ address: node.ip, port: 5353 }
					);
				}
			}
		};

		node.failover = createFailoverCoordinator({
			hostname: 'spcfaculty.local',
			port: 80,
			nodeId,
			hostName,
			mdns,
			probePeer: async (targetIp) => {
				const target = Array.from(this.nodes.values()).find((n) => n.ip === targetIp);
				if (!target || !target.online || !this.httpHealthy.get(targetIp)) {
					return null;
				}
				return target.failover.getStatus();
			},
			now: options.now,
			random: options.random ?? (() => 0),
			logger: { log: () => {}, warn: () => {} },
			probeCount: options.probeCount ?? 2,
			probeIntervalMs: options.probeIntervalMs ?? 50,
			electionMinDelayMs: options.electionMinDelayMs ?? 30,
			electionJitterMs: options.electionJitterMs ?? 120,
			pollIntervalMs: options.pollIntervalMs ?? 80,
			pollTimeoutMs: 40,
			maxMissedPolls: options.maxMissedPolls ?? 2,
			announceIntervalMs: options.announceIntervalMs ?? 500,
			reprobeWhenOfflineMs: options.reprobeWhenOfflineMs ?? 100
		});

		this.nodes.set(nodeId, node);
		return node;
	}

	async stopAll() {
		for (const node of this.nodes.values()) {
			await node.failover.stop();
		}
	}
}

describe('shouldYieldToPeer', () => {
	it('always lets established incumbent win regardless of nodeId', () => {
		expect(
			shouldYieldToPeer(
				{ nodeId: 'aaa-newcomer', activeForMs: 500 },
				{ nodeId: 'zzz-incumbent', role: 'active', activeForMs: 500 + INCUMBENCY_MARGIN_MS }
			)
		).toBe(true);

		expect(
			shouldYieldToPeer(
				{ nodeId: 'zzz-incumbent', activeForMs: 500 + INCUMBENCY_MARGIN_MS },
				{ nodeId: 'aaa-newcomer', role: 'active', activeForMs: 500 }
			)
		).toBe(false);
	});

	it('breaks simultaneous split-brain ties deterministically and symmetrically by nodeId', () => {
		const a = { nodeId: 'pc-alpha-1', role: 'active' as const, activeForMs: 1200 };
		const b = { nodeId: 'pc-beta-2', role: 'active' as const, activeForMs: 1500 };

		expect(shouldYieldToPeer(a, b)).toBe(false);
		expect(shouldYieldToPeer(b, a)).toBe(true);
	});

	it('ignores self or non-active peers', () => {
		expect(
			shouldYieldToPeer(
				{ nodeId: 'pc-1', activeForMs: 0 },
				{ nodeId: 'pc-1', role: 'active', activeForMs: 99_999 }
			)
		).toBe(false);
		expect(
			shouldYieldToPeer(
				{ nodeId: 'pc-1', activeForMs: 0 },
				{ nodeId: 'pc-0', role: 'standby', activeForMs: 99_999 }
			)
		).toBe(false);
	});
});

describe('createFailoverCoordinator N-node cluster behavior', () => {
	const buses: MockLanBus[] = [];

	afterEach(async () => {
		vi.useRealTimers();
		while (buses.length > 0) {
			const bus = buses.pop();
			if (bus) await bus.stopAll();
		}
	});

	it('promotes a lone node to active after probe window and broadcasts announcements', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		const pc1 = bus.createNode('pc-1', '192.168.8.11');
		pc1.failover.start();
		expect(pc1.failover.getStatus().role).toBe('probing');

		await vi.advanceTimersByTimeAsync(150);
		expect(pc1.failover.getStatus().role).toBe('active');
		expect(pc1.failover.isActive()).toBe(true);
		expect(pc1.queries).toBe(2);
		expect(pc1.announcements.length).toBeGreaterThanOrEqual(1);
	});

	it('supports N-node clusters (3 PCs) where new joiners stay standby and respect active host', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		const pc1 = bus.createNode('pc-1', '192.168.8.11');
		pc1.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		expect(pc1.failover.getStatus().role).toBe('active');

		const pc2 = bus.createNode('pc-2', '192.168.8.12', { random: () => 0.1 });
		const pc3 = bus.createNode('pc-3', '192.168.8.13', { random: () => 0.9 });
		pc2.failover.start();
		pc3.failover.start();

		await vi.advanceTimersByTimeAsync(150);
		expect(pc2.failover.getStatus().role).toBe('standby');
		expect(pc2.failover.getStatus().activePeer?.nodeId).toBe('pc-1');
		expect(pc3.failover.getStatus().role).toBe('standby');
		expect(pc3.failover.getStatus().activePeer?.nodeId).toBe('pc-1');
	});

	it('fails over cleanly to exactly one standby on graceful shutdown and stays non-preemptive when original PC returns', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		const pc1 = bus.createNode('pc-1', '192.168.8.11');
		const pc2 = bus.createNode('pc-2', '192.168.8.12', { random: () => 0.0 });
		const pc3 = bus.createNode('pc-3', '192.168.8.13', { random: () => 0.8 });

		pc1.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		pc2.failover.start();
		pc3.failover.start();
		await vi.advanceTimersByTimeAsync(150);

		expect(pc1.failover.isActive()).toBe(true);
		expect(pc2.failover.getStatus().role).toBe('standby');
		expect(pc3.failover.getStatus().role).toBe('standby');

		// PC 1 shuts down gracefully -> sends TTL=0 goodbye
		await pc1.failover.stop();
		expect(pc1.goodbyes).toBe(1);

		// Wait long enough for staggered election
		await vi.advanceTimersByTimeAsync(400);

		const activeRoles = [pc2.failover.isActive(), pc3.failover.isActive()].filter(Boolean);
		expect(activeRoles).toHaveLength(1);
		expect(pc2.failover.isActive()).toBe(true);
		expect(pc3.failover.getStatus().role).toBe('standby');
		expect(pc3.failover.getStatus().activePeer?.nodeId).toBe('pc-2');

		// Original PC 1 boots back up ("and vice versa") -> must stay standby and NOT steal active role
		const pc1Rebooted = bus.createNode('pc-1-reboot', '192.168.8.11');
		pc1Rebooted.failover.start();
		await vi.advanceTimersByTimeAsync(200);
		expect(pc2.failover.isActive()).toBe(true);
		expect(pc1Rebooted.failover.getStatus().role).toBe('standby');
		expect(pc1Rebooted.failover.getStatus().activePeer?.nodeId).toBe('pc-2');
	});

	it('promotes standby automatically after sudden power loss (missed HTTP health polls)', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		const pc1 = bus.createNode('pc-1', '192.168.8.11');
		const pc2 = bus.createNode('pc-2', '192.168.8.12', { random: () => 0 });

		pc1.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		pc2.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		expect(pc2.failover.getStatus().role).toBe('standby');

		// Simulate sudden power loss on PC 1 (no goodbye packet sent)
		pc1.online = false;
		bus.httpHealthy.set(pc1.ip, false);

		// 2 missed polls (160ms) + election delay (30ms) + 2 probe intervals (100ms)
		await vi.advanceTimersByTimeAsync(450);
		expect(pc2.failover.isActive()).toBe(true);
		expect(pc2.announcements.length).toBeGreaterThanOrEqual(1);
	});

	it('resolves split-brain deterministically: loser yields, sends own goodbye, winner stays active', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		let clock = 10_000;
		const pcA = bus.createNode('pc-alpha', '192.168.8.21', { now: () => clock });
		const pcB = bus.createNode('pc-zeta', '192.168.8.22', { now: () => clock });

		// Simulate partition where both promoted simultaneously
		pcA.online = false;
		pcB.online = false;
		// Make both online separately by isolating announcements during promotion
		pcA.online = true;
		pcB.online = false;
		pcA.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		expect(pcA.failover.isActive()).toBe(true);

		clock += 100; // within INCUMBENCY_MARGIN_MS
		pcA.online = false;
		pcB.online = true;
		pcB.failover.start();
		await vi.advanceTimersByTimeAsync(150);
		expect(pcB.failover.isActive()).toBe(true);

		// Network heals: both online, pcA announces -> pcA wins by nodeId, pcB yields
		pcA.online = true;
		pcB.failover.handleMdnsResponse(
			{ id: 0, answers: [{ name: 'spcfaculty.local', ttl: 15, cacheFlush: true, ip: pcA.ip }] },
			{ address: pcA.ip, port: 5353 }
		);

		await vi.advanceTimersByTimeAsync(50);
		expect(pcA.failover.isActive()).toBe(true);
		expect(pcB.failover.getStatus().role).toBe('standby');
		expect(pcB.goodbyes).toBe(1);
	});

	it('refuses to promote when offline (0 LAN IPs) and promotes once network comes up', async () => {
		vi.useFakeTimers();
		const bus = new MockLanBus();
		buses.push(bus);

		const pc1 = bus.createNode('pc-1', '192.168.8.11', { online: false });
		pc1.failover.start();

		await vi.advanceTimersByTimeAsync(250);
		expect(pc1.failover.getStatus().role).toBe('probing');
		expect(pc1.failover.isActive()).toBe(false);

		pc1.online = true;
		await vi.advanceTimersByTimeAsync(250);
		expect(pc1.failover.getStatus().role).toBe('active');
	});
});
