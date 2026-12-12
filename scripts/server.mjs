import http from 'node:http';
import process from 'node:process';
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

const server = http.createServer((req, res) => {
	const socketProto = 'encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http';
	if (!trustProxy || !req.headers['x-forwarded-proto']) {
		req.headers['x-forwarded-proto'] = socketProto;
	}

	handler(req, res, () => {
		res.statusCode = 404;
		res.end('Not found');
	});
});

let mdns = null;
let shuttingDown = false;
function shutdown(signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	server.closeIdleConnections?.();
	const stopMdns = mdns ? mdns.close().catch(() => {}) : Promise.resolve();
	server.close(async () => {
		await stopMdns;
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
	mdns = startMdnsResponder({ port });
});
