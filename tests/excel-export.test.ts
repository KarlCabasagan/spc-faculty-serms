import { describe, expect, it } from 'vitest';
import {
	buildClassGradesXlsx,
	buildExcelFilename,
	SCHOOL_ADDRESS,
	SCHOOL_NAME
} from '../src/lib/excel-export';
import type { AssignedClass, FacultyUser, RosterStudent, TermInfo } from '../src/lib/types';

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i += 1) {
		crc ^= bytes[i];
		for (let bit = 0; bit < 8; bit += 1) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function parseZipEntries(zip: Uint8Array): Map<string, string> {
	const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
	const decoder = new TextDecoder('utf-8');
	const entries = new Map<string, string>();

	// Verify End of Central Directory signature near the end
	const eocdOffset = zip.byteLength - 22;
	expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
	const totalEntries = view.getUint16(eocdOffset + 10, true);
	const centralDirSize = view.getUint32(eocdOffset + 12, true);
	const centralDirOffset = view.getUint32(eocdOffset + 16, true);
	expect(centralDirOffset + centralDirSize).toBe(eocdOffset);

	let offset = 0;
	let count = 0;
	while (offset < centralDirOffset) {
		expect(view.getUint32(offset, true)).toBe(0x04034b50);
		const compression = view.getUint16(offset + 8, true);
		expect(compression).toBe(0);
		const expectedCrc = view.getUint32(offset + 14, true);
		const compressedSize = view.getUint32(offset + 18, true);
		const uncompressedSize = view.getUint32(offset + 22, true);
		expect(compressedSize).toBe(uncompressedSize);
		const nameLen = view.getUint16(offset + 26, true);
		const extraLen = view.getUint16(offset + 28, true);

		const nameStart = offset + 30;
		const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
		const dataStart = nameStart + nameLen + extraLen;
		const dataBytes = zip.subarray(dataStart, dataStart + compressedSize);
		expect(crc32(dataBytes)).toBe(expectedCrc);

		entries.set(name, decoder.decode(dataBytes));
		offset = dataStart + compressedSize;
		count += 1;
	}

	expect(count).toBe(totalEntries);
	return entries;
}

describe('excel-export', () => {
	const activeClass: AssignedClass = {
		code: 'CS 201',
		displayCode: 'CS 201',
		title: 'Data Structures & Algorithms',
		section: 'A',
		units: 3,
		schedule: 'MWF · 09:00 AM - 10:00 AM',
		room: 'ICS-201',
		capacity: 40,
		enrolled: 2,
		gradedComplete: 2
	};

	const term: TermInfo = {
		sy: '2025-2026',
		sem: '2',
		semester: 'Second Semester',
		label: 'Second Semester · AY 2025-2026'
	};

	const faculty: FacultyUser = {
		id: 'EMP-1042',
		name: 'Peñaflor, Justino Ñ.',
		department: 'College of Computer Studies',
		username: 'jpenaflor'
	};

	const students: RosterStudent[] = [
		{
			id: '2024-0102',
			name: 'Peñaflor, Ana Maria Ñ.',
			program: 'BSCS & IT',
			year: '2nd Year',
			prelim: '1.50',
			midterm: '1.75',
			prefinal: '1.50',
			final: '1.25',
			grade: '1.50',
			remark: 'Passed <Honors>'
		},
		{
			id: '2024-0118',
			name: 'Castañeda, Clarisse',
			program: 'BSCS',
			year: '2nd Year',
			prelim: '2.00',
			midterm: 'FA',
			prefinal: undefined,
			final: undefined,
			grade: 'FA',
			remark: '=CMD|"/C calc"!A0'
		}
	];

	it('exports school constants and builds a filesystem-safe .xlsx filename', () => {
		expect(SCHOOL_NAME).toBe("St. Peter's College");
		expect(SCHOOL_ADDRESS).toBe('Sabayle St., Iligan City, 9200 Lanao del Norte');
		expect(buildExcelFilename(activeClass, term)).toBe('CS-201_A_AY2025-2026_Sem2_Grades.xlsx');
		expect(
			buildExcelFilename({ code: 'IT/301:Lab', section: 'B 1' }, { sy: '2025-2026', sem: 'S' })
		).toBe('IT-301-Lab_B-1_AY2025-2026_SemS_Grades.xlsx');
	});

	it('generates a valid PKZIP OOXML .xlsx archive with all 6 XML parts and verified CRCs', () => {
		const bytes = buildClassGradesXlsx({ activeClass, term, faculty, students });
		expect(bytes).toBeInstanceOf(Uint8Array);
		expect(bytes[0]).toBe(0x50); // P
		expect(bytes[1]).toBe(0x4b); // K
		expect(bytes[2]).toBe(0x03);
		expect(bytes[3]).toBe(0x04);

		const entries = parseZipEntries(bytes);
		expect(Array.from(entries.keys()).sort()).toEqual([
			'[Content_Types].xml',
			'_rels/.rels',
			'xl/_rels/workbook.xml.rels',
			'xl/styles.xml',
			'xl/workbook.xml',
			'xl/worksheets/sheet1.xml'
		]);

		expect(entries.get('[Content_Types].xml')).toContain('worksheet+xml');
		expect(entries.get('xl/workbook.xml')).toContain('r:id="rId1"');
		expect(entries.get('xl/styles.xml')).toContain('gray125');
	});

	it('preserves UTF-8 Ñ/ñ, escapes XML chars, includes FA/Remarks, and uses formula-safe inlineStr', () => {
		const bytes = buildClassGradesXlsx({ activeClass, term, faculty, students });
		const entries = parseZipEntries(bytes);
		const sheetXml = entries.get('xl/worksheets/sheet1.xml') ?? '';

		// Header rows 1-4 + table header row 6
		expect(sheetXml).toContain("St. Peter&apos;s College");
		expect(sheetXml).toContain('Sabayle St., Iligan City, 9200 Lanao del Norte');
		expect(sheetXml).toContain('Data Structures &amp; Algorithms');
		expect(sheetXml).toContain('Peñaflor, Justino Ñ.');
		expect(sheetXml).toContain('Semi-final');
		expect(sheetXml).toContain('Remarks');

		// Row numbers as numeric cells
		expect(sheetXml).toContain('<c r="A7" t="n"');
		expect(sheetXml).toContain('<v>1</v>');
		expect(sheetXml).toContain('<c r="A8" t="n"');
		expect(sheetXml).toContain('<v>2</v>');

		// UTF-8 Ñ/ñ and XML special characters escaped cleanly
		expect(sheetXml).toContain('Peñaflor, Ana Maria Ñ.');
		expect(sheetXml).toContain('BSCS &amp; IT');
		expect(sheetXml).toContain('Passed &lt;Honors&gt;');
		expect(sheetXml).toContain('Castañeda, Clarisse');

		// FA grade and formula-starting remark stored strictly as inlineStr (never <f>)
		expect(sheetXml).toContain('>FA<');
		expect(sheetXml).toContain('t="inlineStr"');
		expect(sheetXml).toContain('=CMD|&quot;/C calc&quot;!A0');
		expect(sheetXml).not.toContain('<f>');
	});
});
