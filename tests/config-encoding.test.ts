import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BufferReader } from 'pg-protocol/dist/buffer-reader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDatabaseConfig, parseSrgbIni } from '../src/lib/server/config';
import {
	configureClientEncoding,
	decodeSingleByteBuffer,
	installEncodingPatch,
	resetEncodingMode
} from '../src/lib/server/pg-encoding';

describe('parseSrgbIni', () => {
	it('parses [settings] pghostname, pgport, pgdbname and ignores comments', () => {
		const ini = [
			'; campus server config',
			'[settings]',
			'pghostname=192.168.8.10',
			'pgport=5432',
			'pgdbname=dbspc',
			'# end'
		].join('\n');

		expect(parseSrgbIni(ini)).toEqual({
			host: '192.168.8.10',
			port: 5432,
			database: 'dbspc'
		});
	});

	it('supports generic host/port/database keys and quoted values', () => {
		const ini = ['[database]', 'host="10.0.0.5"', 'port=5433', "dbname='serms_live'"].join('\n');

		expect(parseSrgbIni(ini)).toEqual({
			host: '10.0.0.5',
			port: 5433,
			database: 'serms_live'
		});
	});
});

describe('loadDatabaseConfig', () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		delete process.env.SERMS_INI;
		delete process.env.PGHOST;
		delete process.env.PGPORT;
		delete process.env.PGDATABASE;
		for (const dir of tempDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('loads SERMS_INI path and applies PGHOST, PGPORT, PGDATABASE overrides', () => {
		const dir = mkdtempSync(join(tmpdir(), 'serms-cfg-'));
		tempDirs.push(dir);
		const iniPath = join(dir, 'custom.ini');
		writeFileSync(iniPath, '[settings]\npghostname=192.168.8.10\npgport=5432\npgdbname=dbspc\n');

		process.env.SERMS_INI = iniPath;
		expect(loadDatabaseConfig()).toMatchObject({
			host: '192.168.8.10',
			port: 5432,
			database: 'dbspc',
			source: iniPath
		});

		process.env.PGHOST = '127.0.0.1';
		process.env.PGPORT = '5434';
		process.env.PGDATABASE = 'campus_test';
		expect(loadDatabaseConfig()).toMatchObject({
			host: '127.0.0.1',
			port: 5434,
			database: 'campus_test',
			source: iniPath
		});
	});

	it('falls back to ./config/srgb.ini or ./srgb.ini inside cwd', () => {
		const dir = mkdtempSync(join(tmpdir(), 'serms-cwd-'));
		tempDirs.push(dir);
		const iniPath = join(dir, 'srgb.ini');
		writeFileSync(iniPath, '[settings]\npghostname=10.10.10.2\npgport=5432\npgdbname=faculty_db\n');

		expect(loadDatabaseConfig(dir)).toMatchObject({
			host: '10.10.10.2',
			port: 5432,
			database: 'faculty_db',
			source: iniPath
		});
	});
});

describe('pg-encoding', () => {
	afterEach(() => {
		resetEncodingMode();
	});

	it('decodes single-byte Latin-1 / WIN1252 buffers including Ñ (0xD1) and ñ (0xF1)', () => {
		const buf = Buffer.from([0x50, 0x45, 0xd1, 0x41, 0x20, 0x6e, 0x69, 0xf1, 0x6f]); // PEÑA niño
		expect(decodeSingleByteBuffer(buf, 'LATIN1')).toBe('PEÑA niño');
		expect(decodeSingleByteBuffer(buf, 'SQL_ASCII')).toBe('PEÑA niño');
		expect(decodeSingleByteBuffer(buf, 'WIN1252')).toBe('PEÑA niño');
	});

	it('patches BufferReader string and cstring cleanly for SQL_ASCII servers', async () => {
		const mockClient = {
			query: vi.fn(async (sql: string) => {
				if (sql.toLowerCase().includes('show server_encoding')) {
					return { rows: [{ server_encoding: 'SQL_ASCII' }] };
				}
				return { rows: [] };
			})
		};

		installEncodingPatch();
		installEncodingPatch(); // idempotent

		const selected = await configureClientEncoding(mockClient);
		expect(selected).toBe('LATIN1');
		expect(mockClient.query).toHaveBeenCalledWith("SET client_encoding TO 'LATIN1'");

		const reader = new BufferReader();
		const bytes = Buffer.from([0x41, 0xd1, 0x4f, 0x00, 0x50, 0x45, 0xd1, 0x41]); // "AÑO\0PEÑA"
		reader.setBuffer(0, bytes);
		expect(reader.cstring()).toBe('AÑO');
		expect(reader.string(4)).toBe('PEÑA');
	});

	it('keeps UTF-8 decoding when server_encoding is UTF8', async () => {
		const mockClient = {
			query: vi.fn(async () => ({ rows: [{ server_encoding: 'UTF8' }] }))
		};

		const selected = await configureClientEncoding(mockClient);
		expect(selected).toBe('UTF8');

		const reader = new BufferReader();
		const utf8Bytes = Buffer.from('PEÑA', 'utf8');
		reader.setBuffer(0, utf8Bytes);
		expect(reader.string(utf8Bytes.length)).toBe('PEÑA');
	});
});
