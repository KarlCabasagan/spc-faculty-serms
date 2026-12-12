import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface DatabaseConfig {
	host: string;
	port: number;
	database: string;
	source: string;
}

export interface ParsedIniConfig {
	host?: string;
	port?: number;
	database?: string;
}

function stripQuotes(value: string): string {
	const trimmed = value.trim();
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'"))
	) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

function parsePort(raw: string | undefined): number | undefined {
	if (!raw) return undefined;
	const num = Number.parseInt(raw.trim(), 10);
	return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : undefined;
}

export function parseSrgbIni(text: string): ParsedIniConfig {
	const result: ParsedIniConfig = {};

	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) {
			continue;
		}
		const eqIndex = line.indexOf('=');
		if (eqIndex <= 0) continue;

		const key = line.slice(0, eqIndex).trim().toLowerCase();
		const value = stripQuotes(line.slice(eqIndex + 1));
		if (!value) continue;

		if (key === 'pghostname' || key === 'host' || key === 'server' || key === 'servername') {
			result.host = value;
		} else if (key === 'pgport' || key === 'port') {
			const port = parsePort(value);
			if (port !== undefined) result.port = port;
		} else if (key === 'pgdbname' || key === 'database' || key === 'dbname') {
			result.database = value;
		}
	}

	return result;
}

export function loadDatabaseConfig(cwd = process.cwd()): DatabaseConfig {
	const candidates = [
		process.env.SERMS_INI ? resolve(cwd, process.env.SERMS_INI) : null,
		join(cwd, 'config', 'srgb.ini'),
		join(cwd, 'srgb.ini')
	].filter((path): path is string => Boolean(path));

	let parsed: ParsedIniConfig = {};
	let source = 'default';

	for (const candidate of candidates) {
		if (existsSync(candidate)) {
			parsed = parseSrgbIni(readFileSync(candidate, 'utf8'));
			source = candidate;
			break;
		}
	}

	const envHost = process.env.PGHOST?.trim();
	const envPort = parsePort(process.env.PGPORT);
	const envDatabase = process.env.PGDATABASE?.trim();

	if (source === 'default' && (envHost || envPort || envDatabase)) {
		source = 'env';
	}

	return {
		host: envHost || parsed.host || '127.0.0.1',
		port: envPort ?? parsed.port ?? 5432,
		database: envDatabase || parsed.database || 'dbspc',
		source
	};
}
