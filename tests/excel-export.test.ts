import { describe, expect, it } from 'vitest';
import {
	buildExcelFilename,
	buildGradeSheetXlsx,
	SCHOOL_ADDRESS,
	SCHOOL_NAME
} from '../src/lib/excel-export';
import type { GradeSheetPayload } from '../src/lib/types';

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

function parseZipEntries(zip: Uint8Array): Map<string, Uint8Array> {
	const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
	const decoder = new TextDecoder('utf-8');
	const entries = new Map<string, Uint8Array>();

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

		entries.set(name, dataBytes);
		offset = dataStart + compressedSize;
		count += 1;
	}

	expect(count).toBe(totalEntries);
	return entries;
}

function makePayload(overrides: Partial<GradeSheetPayload> = {}): GradeSheetPayload {
	return {
		mode: 'cumulative',
		scope: 'all',
		isDraft: true,
		printedAt: new Date(2026, 11, 17, 17, 42, 45).toISOString(),
		schoolName: SCHOOL_NAME,
		schoolAddress: SCHOOL_ADDRESS,
		activeClass: {
			code: 'FAM101',
			displayCode: 'FAM101',
			title: 'Fundamentals of Analytics & Modeling',
			section: '80105',
			units: 3,
			hoursPerWeek: 3,
			schedule: 'MWF · 09:00 AM - 10:00 AM',
			room: 'CCS-201',
			capacity: 40,
			enrolled: 2,
			gradedComplete: 2,
			deanName: 'Mellanie S. Gambe, MSIT'
		},
		term: {
			sy: '2026-2027',
			sem: '1',
			semester: 'First Semester',
			label: 'First Semester · AY 2026-2027'
		},
		faculty: {
			id: 'EMP-1042',
			name: 'Peñaflor, Justino Ñ.',
			department: 'College of Computer Studies',
			username: 'jpenaflor'
		},
		rows: [
			{
				id: '2023-00010',
				name: 'Peñaflor, Ana Maria Ñ.',
				graduating: false,
				prelim: '1.7',
				midterm: '2',
				prefinal: '2.0',
				final: '1.30',
				finalGrade: '1.5',
				remark: 'Passed <Honors>'
			},
			{
				id: '2023-01127',
				name: 'Yañez, Harlyn Mae T.',
				graduating: true,
				prelim: '1.10',
				midterm: 'FA',
				prefinal: 'FA',
				final: 'FA',
				finalGrade: 'FA',
				remark: '=CMD|"/C calc"!A0'
			}
		],
		...overrides
	};
}

describe('excel-export', () => {
	it('exports exact template school constants and safe .xlsx filenames', () => {
		expect(SCHOOL_NAME).toBe("St. Peter's College");
		expect(SCHOOL_ADDRESS).toBe('Sabayle St, Iligan City, 9200 Lanao del Norte');
		expect(buildExcelFilename({ code: 'CS 201', section: 'A' }, { sy: '2025-2026', sem: '2' })).toBe(
			'CS-201_A_AY2025-2026_Sem2_Grades.xlsx'
		);
		expect(
			buildExcelFilename(
				{ code: 'IT/301:Lab', section: 'B 1' },
				{ sy: '2025-2026', sem: 'S' },
				'raw',
				'graduating'
			)
		).toBe('IT-301-Lab_B-1_AY2025-2026_SemS_Raw_Graduating_Grades.xlsx');
	});

	it('generates a valid PKZIP OOXML .xlsx archive with embedded SPC seal JPEG drawing and verified CRCs', () => {
		const bytes = buildGradeSheetXlsx(makePayload());
		expect(bytes).toBeInstanceOf(Uint8Array);
		expect(bytes[0]).toBe(0x50);
		expect(bytes[1]).toBe(0x4b);

		const entries = parseZipEntries(bytes);
		expect(Array.from(entries.keys()).sort()).toEqual([
			'[Content_Types].xml',
			'_rels/.rels',
			'xl/_rels/workbook.xml.rels',
			'xl/drawings/_rels/drawing1.xml.rels',
			'xl/drawings/drawing1.xml',
			'xl/media/image1.jpeg',
			'xl/styles.xml',
			'xl/workbook.xml',
			'xl/worksheets/_rels/sheet1.xml.rels',
			'xl/worksheets/sheet1.xml'
		]);

		const sealBytes = entries.get('xl/media/image1.jpeg')!;
		expect(sealBytes[0]).toBe(0xff);
		expect(sealBytes[1]).toBe(0xd8);

		const decoder = new TextDecoder('utf-8');
		expect(decoder.decode(entries.get('[Content_Types].xml'))).toContain('drawing+xml');
		expect(decoder.decode(entries.get('xl/drawings/drawing1.xml'))).toContain('r:embed="rId1"');
		expect(decoder.decode(entries.get('xl/styles.xml'))).toContain('name val="Arial"');
	});

	it('reproduces template-grades.pdf content, UTF-8 Ñ, Legal page setup, and formula-safe inlineStr', () => {
		const bytes = buildGradeSheetXlsx(makePayload());
		const entries = parseZipEntries(bytes);
		const sheetXml = new TextDecoder('utf-8').decode(entries.get('xl/worksheets/sheet1.xml'));

		// Header & Registrar band
		expect(sheetXml).toContain("St. Peter&apos;s College");
		expect(sheetXml).toContain('Sabayle St, Iligan City, 9200 Lanao del Norte');
		expect(sheetXml).toContain('Report of Grades');
		expect(sheetXml).toContain('Semester :');
		expect(sheetXml).toContain('1st Sem');
		expect(sheetXml).toContain('School Year:');
		expect(sheetXml).toContain('2026-2027');
		expect(sheetXml).toContain('DRAFT COPY');
		expect(sheetXml).toContain('OFFICE OF THE REGISTRAR');

		// Course metadata & table headers
		expect(sheetXml).toContain('COURSE NO.:');
		expect(sheetXml).toContain('FAM101');
		expect(sheetXml).toContain('DESCRIPTIVE TITLE:');
		expect(sheetXml).toContain('Fundamentals of Analytics &amp; Modeling');
		expect(sheetXml).toContain('SECTION:');
		expect(sheetXml).toContain('80105');
		expect(sheetXml).toContain('CREDIT UNITS:');
		expect(sheetXml).toContain('HOURS/WEEK:');
		expect(sheetXml).toContain('Name of Student');
		expect(sheetXml).toContain('CUMULATIVE GRADE');
		expect(sheetXml).toContain('Prelim');
		expect(sheetXml).toContain('MTerm');
		expect(sheetXml).toContain('PreFin');
		expect(sheetXml).toContain('Final\nGrade');
		expect(sheetXml).toContain('Remarks');

		// Rows: UTF-8 Ñ, cumulative decimals, formula-safe remarks
		expect(sheetXml).toContain('2023-00010 PEÑAFLOR, ANA MARIA Ñ.');
		expect(sheetXml).toContain('2023-01127 YAÑEZ, HARLYN MAE T.');
		expect(sheetXml).toContain('>1.70<');
		expect(sheetXml).toContain('>2.0<');
		expect(sheetXml).toContain('>1.50<');
		expect(sheetXml).toContain('>FA<');
		expect(sheetXml).toContain('Passed &lt;Honors&gt;');
		expect(sheetXml).toContain('=CMD|&quot;/C calc&quot;!A0');
		expect(sheetXml).not.toContain('<f>');

		// Footer & Signatories + Legal paperSize="5"
		expect(sheetXml).toContain('***** NOTHING FOLLOWS *****');
		expect(sheetXml).toContain('ABOVE GRADES CERTIFIED BY:');
		expect(sheetXml).toContain('PEÑAFLOR, JUSTINO Ñ.');
		expect(sheetXml).toContain('MELLANIE S. GAMBE, MSIT');
		expect(sheetXml).toContain('INSTRUCTOR');
		expect(sheetXml).toContain('DEAN');
		expect(sheetXml).toContain('Date/Time Printed  12/17/2026 05:42:45 pm');
		expect(sheetXml).toContain('Page No. : 1');
		expect(sheetXml).toContain('Received by:');
		expect(sheetXml).toContain("Registrar&apos;s Staff");
		expect(sheetXml).toContain('paperSize="5"');
		expect(sheetXml).toContain('<drawing r:id="rId1"/>');
	});

	it('omits DRAFT COPY when official and switches headers cleanly in Raw Score mode', () => {
		const bytes = buildGradeSheetXlsx(makePayload({ mode: 'raw', isDraft: false }));
		const entries = parseZipEntries(bytes);
		const sheetXml = new TextDecoder('utf-8').decode(entries.get('xl/worksheets/sheet1.xml'));

		expect(sheetXml).not.toContain('DRAFT COPY');
		expect(sheetXml).toContain('INSTRUCTOR RAW GRADE');
		expect(sheetXml).toContain('>1.30<');
	});
});
