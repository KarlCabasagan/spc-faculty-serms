import http from 'node:http';
import os from 'node:os';
import process from 'node:process';
import { createFailoverCoordinator } from './failover.mjs';
import { startMdnsResponder } from './mdns.mjs';

// Must be set BEFORE dynamically importing ../build/handler.js because
// @sveltejs/adapter-node reads PROTOCOL_HEADER / HOST_HEADER at module evaluation time.
// Without PROTOCOL_HEADER, adapter-node defaults protocol to "https", breaking CSRF and
// Secure cookies over plain HTTP on the campus LAN.
process.env.PROTOCOL_HEADER = process.env.PROTOCOL_HEADER || 'x-forwarded-proto';
if (process.env.TRUST_PROXY === '1') {
	process.env.HOST_HEADER = process.env.HOST_HEADER || 'x-forwarded-host';
}

const { handler } = await import('../build/handler.js');

const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const trustProxy = process.env.TRUST_PROXY === '1';
const haEnabled = process.env.HA_ENABLED !== '0';

/** @type {ReturnType<typeof startMdnsResponder>} */
let mdns = null;
/** @type {ReturnType<typeof createFailoverCoordinator> | null} */
let failover = null;

function getHaStatusPayload() {
	if (failover) {
		return failover.getStatus();
	}
	return {
		ok: true,
		app: 'faculty-serms',
		nodeId: os.hostname().toLowerCase(),
		hostName: os.hostname(),
		hostname: process.env.MDNS_HOSTNAME || 'spcfaculty.local',
		port,
		role: 'standalone',
		activeForMs: 0,
		activeSince: null,
		startedAt: Date.now(),
		activePeer: null,
		ips: mdns ? mdns.getLocalIps() : []
	};
}

const server = http.createServer((req, res) => {
	if (req.method === 'GET' && (req.url === '/_ha/status' || req.url?.startsWith('/_ha/status?'))) {
		res.writeHead(200, {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff'
		});
		res.end(JSON.stringify(getHaStatusPayload()));
		return;
	}

	const socketProto = 'encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http';
	if (!trustProxy || !req.headers['x-forwarded-proto']) {
		req.headers['x-forwarded-proto'] = socketProto;
	}

	handler(req, res, () => {
		res.statusCode = 404;
		res.end('Not found');
	});
});

let shuttingDown = false;
function shutdown(signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	server.closeIdleConnections?.();
	const stopHa = (async () => {
		if (failover) {
			await failover.stop().catch(() => {});
		}
		if (mdns) {
			await mdns.close().catch(() => {});
		}
	})();
	server.close(async () => {
		await stopHa;
		process.emit('sveltekit:shutdown', signal);
		process.exit(0);
	});
	setTimeout(() => {
		server.closeAllConnections?.();
		process.exit(0);
	}, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen({ host, port }, () => {
	console.log(`Listening on http://${host}:${port}`);
	mdns = startMdnsResponder({
		port,
		announceOnStart: !haEnabled,
		isActive: () => (failover ? failover.isActive() : true),
		onResponse: (parsed, rinfo) => failover?.handleMdnsResponse(parsed, rinfo)
	});

	if (haEnabled && mdns) {
		const responder = mdns;
		void responder.ready.then((boundPort) => {
			if (shuttingDown || boundPort <= 0) return;
			failover = createFailoverCoordinator({
				hostname: responder.hostname,
				port,
				mdns: responder
			});
			failover.start();
		});
	}
});
