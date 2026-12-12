import { BufferReader } from 'pg-protocol/dist/buffer-reader.js';

export interface QueryableClient {
	query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }>;
}

const PATCHED_FLAG = Symbol.for('faculty-serms.pg-encoding.patched');

let singleByteMode = false;
let activeDecoder: (buf: Uint8Array) => string = (buf) => Buffer.from(buf).toString('utf8');

const origString = BufferReader.prototype.string;
const origCString = BufferReader.prototype.cstring;

function createSingleByteDecoder(encoding: string): (buf: Uint8Array) => string {
	const normalized = encoding.trim().toUpperCase();
	if (normalized === 'UTF8' || normalized === 'UTF-8') {
		return (buf) => Buffer.from(buf).toString('utf8');
	}
	const label = normalized === 'WIN1252' || normalized === 'WINDOWS-1252' ? 'windows-1252' : 'iso-8859-1';
	try {
		const decoder = new TextDecoder(label);
		return (buf) => decoder.decode(buf);
	} catch {
		return (buf) => Buffer.from(buf).toString('latin1');
	}
}

export function decodeSingleByteBuffer(buf: Uint8Array | Buffer, encoding = 'LATIN1'): string {
	return createSingleByteDecoder(encoding)(buf);
}

export function resetEncodingMode(): void {
	singleByteMode = false;
	activeDecoder = (buf) => Buffer.from(buf).toString('utf8');
}

export function installEncodingPatch(): void {
	const proto = BufferReader.prototype as BufferReader & { [PATCHED_FLAG]?: boolean };
	if (proto[PATCHED_FLAG]) return;

	proto[PATCHED_FLAG] = true;

	BufferReader.prototype.string = function patchedString(this: BufferReader, length: number): string {
		if (!singleByteMode) {
			return origString.call(this, length);
		}
		const reader = this as unknown as { buffer: Buffer; offset: number };
		const slice = reader.buffer.subarray(reader.offset, reader.offset + length);
		reader.offset += length;
		return activeDecoder(slice);
	};

	BufferReader.prototype.cstring = function patchedCString(this: BufferReader): string {
		if (!singleByteMode) {
			return origCString.call(this);
		}
		const reader = this as unknown as { buffer: Buffer; offset: number };
		const start = reader.offset;
		const end = reader.buffer.indexOf(0, start);
		const sliceEnd = end === -1 ? reader.buffer.length : end;
		reader.offset = end === -1 ? reader.buffer.length : end + 1;
		return activeDecoder(reader.buffer.subarray(start, sliceEnd));
	};
}

export async function configureClientEncoding(client: QueryableClient): Promise<string> {
	installEncodingPatch();

	const res = await client.query('SHOW server_encoding');
	const serverEncoding = String(res.rows[0]?.server_encoding ?? '')
		.trim()
		.toUpperCase();

	if (!serverEncoding || serverEncoding === 'UTF8' || serverEncoding === 'UTF-8') {
		resetEncodingMode();
		return 'UTF8';
	}

	const clientEncoding = serverEncoding === 'WIN1252' ? 'WIN1252' : 'LATIN1';
	await client.query(`SET client_encoding TO '${clientEncoding}'`);
	activeDecoder = createSingleByteDecoder(clientEncoding);
	singleByteMode = true;
	return clientEncoding;
}
