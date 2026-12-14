import type { AssignedClass, FacultyUser, RosterStudent, TermInfo } from './types';

export const SCHOOL_NAME = "St. Peter's College";
export const SCHOOL_ADDRESS = 'Sabayle St., Iligan City, 9200 Lanao del Norte';

const TABLE_HEADERS = [
	'#',
	'Student ID',
	'Student Name',
	'Program',
	'Year',
	'Prelim',
	'Midterm',
	'Semi-final',
	'Final',
	'Grade',
	'Remarks'
] as const;

const COL_WIDTHS = [6, 15, 32, 18, 12, 11, 11, 12, 11, 11, 28] as const;

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i += 1) {
		let c = i;
		for (let bit = 0; bit < 8; bit += 1) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i += 1) {
		crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
	return value
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function colRef(index: number): string {
	let n = index + 1;
	let label = '';
	while (n > 0) {
		const rem = (n - 1) % 26;
		label = String.fromCharCode(65 + rem) + label;
		n = Math.floor((n - 1) / 26);
	}
	return label;
}

function inlineStrCell(rowNum: number, colIdx: number, value: string, styleIdx: number): string {
	const ref = `${colRef(colIdx)}${rowNum}`;
	return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function numberCell(rowNum: number, colIdx: number, value: number, styleIdx: number): string {
	const ref = `${colRef(colIdx)}${rowNum}`;
	return `<c r="${ref}" t="n" s="${styleIdx}"><v>${value}</v></c>`;
}

function sanitizeFileSegment(raw: string): string {
	return String(raw ?? '')
		.trim()
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '') || 'NA';
}

export function buildExcelFilename(
	activeClass: Pick<AssignedClass, 'code' | 'section'>,
	term: Pick<TermInfo, 'sy' | 'sem'>
): string {
	const code = sanitizeFileSegment(activeClass.code);
	const section = sanitizeFileSegment(activeClass.section);
	const sy = sanitizeFileSegment(term.sy);
	const sem = sanitizeFileSegment(term.sem);
	return `${code}_${section}_AY${sy}_Sem${sem}_Grades.xlsx`;
}

function buildContentTypesXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		'<Default Extension="xml" ContentType="application/xml"/>' +
		'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
		'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
		'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
		'</Types>'
	);
}

function buildRootRelsXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
		'</Relationships>'
	);
}

function buildWorkbookRelsXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
		'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
		'</Relationships>'
	);
}

function buildWorkbookXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<sheets><sheet name="Grades" sheetId="1" r:id="rId1"/></sheets>' +
		'</workbook>'
	);
}

function buildStylesXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		'<fonts count="4">' +
		'<font><sz val="11"/><name val="Calibri"/></font>' +
		'<font><b/><sz val="13"/><name val="Calibri"/></font>' +
		'<font><i/><sz val="10"/><name val="Calibri"/></font>' +
		'<font><b/><sz val="11"/><name val="Calibri"/></font>' +
		'</fonts>' +
		'<fills count="3">' +
		'<fill><patternFill patternType="none"/></fill>' +
		'<fill><patternFill patternType="gray125"/></fill>' +
		'<fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill>' +
		'</fills>' +
		'<borders count="2">' +
		'<border><left/><right/><top/><bottom/><diagonal/></border>' +
		'<border>' +
		'<left style="thin"><color rgb="FFD1D5DB"/></left>' +
		'<right style="thin"><color rgb="FFD1D5DB"/></right>' +
		'<top style="thin"><color rgb="FFD1D5DB"/></top>' +
		'<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>' +
		'<diagonal/>' +
		'</border>' +
		'</borders>' +
		'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
		'<cellXfs count="7">' +
		'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
		'<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
		'<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
		'<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
		'<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
		'<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>' +
		'<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
		'</cellXfs>' +
		'</styleSheet>'
	);
}

function buildWorksheetXml(params: {
	activeClass: AssignedClass;
	term: TermInfo;
	faculty: FacultyUser;
	students: RosterStudent[];
}): string {
	const { activeClass, term, faculty, students } = params;
	const displayCode = activeClass.displayCode?.trim() || activeClass.code;

	const colsXml = COL_WIDTHS.map(
		(width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
	).join('');

	const rows: string[] = [
		`<row r="1">${inlineStrCell(1, 0, SCHOOL_NAME, 1)}</row>`,
		`<row r="2">${inlineStrCell(2, 0, SCHOOL_ADDRESS, 2)}</row>`,
		`<row r="3">${inlineStrCell(3, 0, `Grade Sheet — ${displayCode} · Section ${activeClass.section} (${activeClass.title})`, 3)}</row>`,
		`<row r="4">${inlineStrCell(4, 0, `Term: ${term.label} | Instructor: ${faculty.name} | Units: ${activeClass.units}`, 0)}</row>`,
		'<row r="5"/>',
		`<row r="6">${TABLE_HEADERS.map((label, idx) => inlineStrCell(6, idx, label, 4)).join('')}</row>`
	];

	for (let i = 0; i < students.length; i += 1) {
		const s = students[i];
		const rowNum = 7 + i;
		const cells = [
			numberCell(rowNum, 0, i + 1, 6),
			inlineStrCell(rowNum, 1, s.id, 5),
			inlineStrCell(rowNum, 2, s.name, 5),
			inlineStrCell(rowNum, 3, s.program || '', 5),
			inlineStrCell(rowNum, 4, s.year || '', 6),
			inlineStrCell(rowNum, 5, s.prelim ?? '', 6),
			inlineStrCell(rowNum, 6, s.midterm ?? '', 6),
			inlineStrCell(rowNum, 7, s.prefinal ?? '', 6),
			inlineStrCell(rowNum, 8, s.final ?? '', 6),
			inlineStrCell(rowNum, 9, s.grade ?? '', 6),
			inlineStrCell(rowNum, 10, s.remark ?? '', 5)
		];
		rows.push(`<row r="${rowNum}">${cells.join('')}</row>`);
	}

	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		`<cols>${colsXml}</cols>` +
		`<sheetData>${rows.join('')}</sheetData>` +
		'</worksheet>'
	);
}

function buildZipStore(files: Array<{ name: string; content: string }>): Uint8Array {
	const encoder = new TextEncoder();
	const now = new Date();
	const dosTime =
		((now.getHours() & 0x1f) << 11) |
		((now.getMinutes() & 0x3f) << 5) |
		((now.getSeconds() >> 1) & 0x1f);
	const dosDate =
		((Math.max(1980, now.getFullYear()) - 1980) << 9) |
		(((now.getMonth() + 1) & 0x0f) << 5) |
		(now.getDate() & 0x1f);

	const encoded = files.map((file) => {
		const nameBytes = encoder.encode(file.name);
		const dataBytes = encoder.encode(file.content);
		return {
			nameBytes,
			dataBytes,
			crc: crc32(dataBytes),
			offset: 0
		};
	});

	let localTotal = 0;
	let centralTotal = 0;
	for (const entry of encoded) {
		entry.offset = localTotal;
		localTotal += 30 + entry.nameBytes.length + entry.dataBytes.length;
		centralTotal += 46 + entry.nameBytes.length;
	}

	const output = new Uint8Array(localTotal + centralTotal + 22);
	const view = new DataView(output.buffer);

	// Local file headers + uncompressed data
	let pos = 0;
	for (const entry of encoded) {
		view.setUint32(pos, 0x04034b50, true);
		view.setUint16(pos + 4, 20, true); // version needed
		view.setUint16(pos + 6, 0x0800, true); // UTF-8 flag
		view.setUint16(pos + 8, 0, true); // STORE
		view.setUint16(pos + 10, dosTime, true);
		view.setUint16(pos + 12, dosDate, true);
		view.setUint32(pos + 14, entry.crc, true);
		view.setUint32(pos + 18, entry.dataBytes.length, true);
		view.setUint32(pos + 22, entry.dataBytes.length, true);
		view.setUint16(pos + 26, entry.nameBytes.length, true);
		view.setUint16(pos + 28, 0, true);
		output.set(entry.nameBytes, pos + 30);
		pos += 30 + entry.nameBytes.length;
		output.set(entry.dataBytes, pos);
		pos += entry.dataBytes.length;
	}

	// Central directory headers
	const centralStart = pos;
	for (const entry of encoded) {
		view.setUint32(pos, 0x02014b50, true);
		view.setUint16(pos + 4, 20, true); // version made by
		view.setUint16(pos + 6, 20, true); // version needed
		view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
		view.setUint16(pos + 10, 0, true); // STORE
		view.setUint16(pos + 12, dosTime, true);
		view.setUint16(pos + 14, dosDate, true);
		view.setUint32(pos + 16, entry.crc, true);
		view.setUint32(pos + 20, entry.dataBytes.length, true);
		view.setUint32(pos + 24, entry.dataBytes.length, true);
		view.setUint16(pos + 28, entry.nameBytes.length, true);
		view.setUint16(pos + 30, 0, true); // extra length
		view.setUint16(pos + 32, 0, true); // comment length
		view.setUint16(pos + 34, 0, true); // disk start
		view.setUint16(pos + 36, 0, true); // internal attrs
		view.setUint32(pos + 38, 0, true); // external attrs
		view.setUint32(pos + 42, entry.offset, true);
		output.set(entry.nameBytes, pos + 46);
		pos += 46 + entry.nameBytes.length;
	}

	// End of central directory
	view.setUint32(pos, 0x06054b50, true);
	view.setUint16(pos + 4, 0, true);
	view.setUint16(pos + 6, 0, true);
	view.setUint16(pos + 8, encoded.length, true);
	view.setUint16(pos + 10, encoded.length, true);
	view.setUint32(pos + 12, centralTotal, true);
	view.setUint32(pos + 16, centralStart, true);
	view.setUint16(pos + 20, 0, true);

	return output;
}

export function buildClassGradesXlsx(params: {
	activeClass: AssignedClass;
	term: TermInfo;
	faculty: FacultyUser;
	students: RosterStudent[];
}): Uint8Array {
	return buildZipStore([
		{ name: '[Content_Types].xml', content: buildContentTypesXml() },
		{ name: '_rels/.rels', content: buildRootRelsXml() },
		{ name: 'xl/_rels/workbook.xml.rels', content: buildWorkbookRelsXml() },
		{ name: 'xl/workbook.xml', content: buildWorkbookXml() },
		{ name: 'xl/styles.xml', content: buildStylesXml() },
		{ name: 'xl/worksheets/sheet1.xml', content: buildWorksheetXml(params) }
	]);
}
