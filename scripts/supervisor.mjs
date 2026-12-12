import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDir, '..');
const serverScript = join(scriptsDir, 'server.mjs');
const logsDir = join(repoRoot, 'logs');
const logPath = join(logsDir, 'server.log');
const rotatedLogPath = join(logsDir, 'server.log.1');

const MAX_LOG_BYTES = 5 * 1024 * 1024;
const BACKOFF_STEPS_MS = [2000, 5000, 15000, 30000];
const HEALTHY_RUN_MS = 60 * 1000;

fs.mkdirSync(logsDir, { recursive: true });

let logSize = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;

/**
 * Appends a Buffer or string to `logs/server.log`, rotating to `.1` above 5 MB.
 * @param {Buffer | string} chunk
 */
function writeLog(chunk) {
	const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
	try {
		if (logSize + buf.length > MAX_LOG_BYTES && fs.existsSync(logPath)) {
			fs.renameSync(logPath, rotatedLogPath);
			logSize = 0;
		}
		fs.appendFileSync(logPath, buf);
		logSize += buf.length;
	} catch {
		// avoid crashing supervisor on transient log I/O error
	}
}

/** @param {string} msg */
function logSupervisor(msg) {
	writeLog(`[${new Date().toISOString()}] [supervisor] ${msg}\n`);
}

let stopping = false;
/** @type {import('node:child_process').ChildProcess | null} */
let child = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let restartTimer = null;
let backoffIndex = 0;
let startedAt = 0;

function launchChild() {
	if (stopping) return;
	startedAt = Date.now();

	const proc = spawn(process.execPath, [serverScript], {
		cwd: repoRoot,
		env: process.env,
		windowsHide: true,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	child = proc;

	proc.stdout?.on('data', (chunk) => writeLog(chunk));
	proc.stderr?.on('data', (chunk) => writeLog(chunk));

	proc.on('error', (err) => {
		logSupervisor(`Failed to start server.mjs: ${err.message}`);
	});

	proc.on('exit', (code, signal) => {
		if (child === proc) child = null;
		if (stopping) {
			process.exit(0);
			return;
		}

		const uptimeMs = Date.now() - startedAt;
		if (uptimeMs >= HEALTHY_RUN_MS) {
			backoffIndex = 0;
		}

		const delayMs = BACKOFF_STEPS_MS[Math.min(backoffIndex, BACKOFF_STEPS_MS.length - 1)];
		backoffIndex = Math.min(backoffIndex + 1, BACKOFF_STEPS_MS.length - 1);
		logSupervisor(
			`server.mjs exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}) after ${Math.round(uptimeMs / 1000)}s; restarting in ${delayMs / 1000}s.`
		);

		restartTimer = setTimeout(() => {
			restartTimer = null;
			launchChild();
		}, delayMs);
	});
}

/** @param {NodeJS.Signals} signal */
function shutdown(signal) {
	if (stopping) return;
	stopping = true;
	if (restartTimer) {
		clearTimeout(restartTimer);
		restartTimer = null;
	}

	if (!child || child.exitCode !== null) {
		logSupervisor(`Supervisor stopped (${signal}).`);
		process.exit(0);
		return;
	}

	logSupervisor(`Stopping server.mjs (${signal})...`);
	const forceExitTimer = setTimeout(() => {
		try {
			child?.kill('SIGKILL');
		} catch {
			// ignore
		}
		process.exit(0);
	}, 3500);
	forceExitTimer.unref?.();

	try {
		child.kill(signal);
	} catch {
		process.exit(0);
	}
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

logSupervisor('Supervisor starting server.mjs...');
launchChild();
