import {
	buildGradeSheetFilename,
	buildTemplateDisplayRows,
	CERTIFIED_BY_LABEL,
	DRAFT_COPY_LABEL,
	formatTemplateHoursPerWeek,
	formatTemplatePrintedAt,
	formatTemplateSemester,
	NOTHING_FOLLOWS_LABEL,
	OFFICE_TITLE,
	PAGE_HEIGHT_PT,
	PAGE_WIDTH_PT,
	paginateTemplateRows,
	REPORT_TITLE,
	ROWS_PER_PAGE,
	SCHOOL_ADDRESS,
	SCHOOL_NAME,
	TEMPLATE_LAYOUT,
	type TemplateDisplayRow
} from './grade-sheet-template';
import { getSpcSealJpegBytes, SPC_SEAL_HEIGHT_PX, SPC_SEAL_WIDTH_PX } from './spc-seal-jpeg';
import type { AssignedClass, GradeSheetMode, GradeSheetPayload, GradeSheetScope, TermInfo } from './types';

type PdfFontKey = 'F1' | 'F2' | 'F3' | 'F4';

// Standard Helvetica / Arial advance widths (1/1000 em) for exact centering.
const REGULAR_WIDTHS: Record<string, number> = {
	' ': 278,
	'!': 278,
	'"': 355,
	'#': 556,
	$: 556,
	'%': 889,
	'&': 667,
	"'": 191,
	'(': 333,
	')': 333,
	'*': 389,
	'+': 584,
	',': 278,
	'-': 333,
	'.': 278,
	'/': 278,
	'0': 556,
	'1': 556,
	'2': 556,
	'3': 556,
	'4': 556,
	'5': 556,
	'6': 556,
	'7': 556,
	'8': 556,
	'9': 556,
	':': 278,
	';': 278,
	'<': 584,
	'=': 584,
	'>': 584,
	'?': 556,
	'@': 1015,
	A: 667,
	B: 667,
	C: 722,
	D: 722,
	E: 667,
	F: 611,
	G: 778,
	H: 722,
	I: 278,
	J: 500,
	K: 667,
	L: 556,
	M: 833,
	N: 722,
	O: 778,
	P: 667,
	Q: 778,
	R: 722,
	S: 667,
	T: 611,
	U: 722,
	V: 667,
	W: 944,
	X: 667,
	Y: 667,
	Z: 611,
	'[': 278,
	'\\': 278,
	']': 278,
	'^': 469,
	_: 556,
	'`': 333,
	a: 556,
	b: 556,
	c: 500,
	d: 556,
	e: 556,
	f: 278,
	g: 556,
	h: 556,
	i: 222,
	j: 222,
	k: 500,
	l: 222,
	m: 833,
	n: 556,
	o: 556,
	p: 556,
	q: 556,
	r: 333,
	s: 500,
	t: 278,
	u: 556,
	v: 500,
	w: 722,
	x: 500,
	y: 500,
	z: 500,
	Ñ: 722,
	ñ: 556
};

const BOLD_WIDTHS: Record<string, number> = {
	...REGULAR_WIDTHS,
	"'": 238,
	':': 333,
	';': 333,
	A: 722,
	B: 722,
	J: 556,
	K: 722,
	L: 611,
	b: 611,
	c: 556,
	d: 611,
	f: 333,
	g: 611,
	h: 611,
	i: 278,
	j: 278,
	k: 556,
	l: 278,
	m: 889,
	n: 611,
	o: 611,
	p: 611,
	q: 611,
	r: 389,
	s: 556,
	t: 333,
	u: 611,
	v: 556,
	w: 778,
	x: 556,
	y: 556,
	ñ: 611
};

const WINANSI_SPECIALS: Record<number, number> = {
	0x2013: 0x96, // en dash
	0x2014: 0x97, // em dash
	0x2018: 0x91, // left single quote
	0x2019: 0x92, // right single quote
	0x201c: 0x93, // left double quote
	0x201d: 0x94, // right double quote
	0x2022: 0x95, // bullet
	0x2026: 0x85 // ellipsis
};

function fmt(n: number): string {
	return Number(n.toFixed(2)).toString();
}

function pdfY(topDownY: number): number {
	return PAGE_HEIGHT_PT - topDownY;
}

function measureTextWidth(text: string, font: PdfFontKey, sizePt: number): number {
	const table = font === 'F2' || font === 'F3' ? BOLD_WIDTHS : REGULAR_WIDTHS;
	let sum = 0;
	for (const ch of text) {
		sum += table[ch] ?? 556;
	}
	return (sum / 1000) * sizePt;
}

function encodePdfWinAnsiLiteral(raw: string): string {
	let out = '(';
	for (const ch of raw) {
		const code = ch.charCodeAt(0);
		if (code === 0x28 || code === 0x29 || code === 0x5c) {
			out += '\\' + ch;
		} else if (code >= 0x20 && code <= 0x7e) {
			out += ch;
		} else if (code >= 0xa0 && code <= 0xff) {
			out += '\\' + code.toString(8).padStart(3, '0');
		} else if (WINANSI_SPECIALS[code] !== undefined) {
			out += '\\' + WINANSI_SPECIALS[code].toString(8).padStart(3, '0');
		} else if (code < 0x20) {
			out += ' ';
		} else {
			out += '?';
		}
	}
	return out + ')';
}

class PageCommandBuilder {
	private cmds: string[] = [];

	line(x1: number, y1Top: number, x2: number, y2Top: number, widthPt = TEMPLATE_LAYOUT.strokeWidthPt) {
		this.cmds.push(
			`${fmt(widthPt)} w ${fmt(x1)} ${fmt(pdfY(y1Top))} m ${fmt(x2)} ${fmt(pdfY(y2Top))} l S`
		);
	}

	text(text: string, x: number, baselineTop: number, font: PdfFontKey, sizePt: number) {
		if (!text) return;
		this.cmds.push(
			`BT /${font} ${fmt(sizePt)} Tf 1 0 0 1 ${fmt(x)} ${fmt(pdfY(baselineTop))} Tm ${encodePdfWinAnsiLiteral(text)} Tj ET`
		);
	}

	textCentered(
		text: string,
		xLeft: number,
		xRight: number,
		baselineTop: number,
		font: PdfFontKey,
		sizePt: number
	) {
		if (!text) return;
		const width = measureTextWidth(text, font, sizePt);
		const x = xLeft + (xRight - xLeft - width) / 2;
		this.text(text, x, baselineTop, font, sizePt);
	}

	textClipped(
		text: string,
		x: number,
		baselineTop: number,
		font: PdfFontKey,
		sizePt: number,
		clipLeft: number,
		clipTop: number,
		clipRight: number,
		clipBottom: number
	) {
		if (!text) return;
		const w = Math.max(1, clipRight - clipLeft);
		const h = Math.max(1, clipBottom - clipTop);
		this.cmds.push(
			`q ${fmt(clipLeft)} ${fmt(pdfY(clipBottom))} ${fmt(w)} ${fmt(h)} re W n`
		);
		this.text(text, x, baselineTop, font, sizePt);
		this.cmds.push('Q');
	}

	image(name: string, x: number, yTop: number, widthPt: number, heightPt: number) {
		const yBottomPdf = pdfY(yTop + heightPt);
		this.cmds.push(
			`q ${fmt(widthPt)} 0 0 ${fmt(heightPt)} ${fmt(x)} ${fmt(yBottomPdf)} cm /${name} Do Q`
		);
	}

	build(): string {
		return '0 0 0 RG 0 0 0 rg 0 J 0 j\n' + this.cmds.join('\n') + '\n';
	}
}

function buildPageStream(
	payload: GradeSheetPayload,
	pageRows: TemplateDisplayRow[],
	pageNumber: number,
	isLastPage: boolean
): string {
	const b = new PageCommandBuilder();
	const L = TEMPLATE_LAYOUT;
	const left = L.marginLeftPt;
	const right = L.rightEdgePt;
	const isRaw = payload.mode === 'raw';

	// Header seal
	b.image('Im1', L.seal.xPt, L.seal.yPt, L.seal.widthPt, L.seal.heightPt);

	// Header left-of-center school letterhead
	const schoolName = (payload.schoolName || SCHOOL_NAME).trim();
	const schoolAddress = (payload.schoolAddress || SCHOOL_ADDRESS).trim();
	b.text(schoolName, 114.12, 51.96, 'F2', 10);
	b.text(schoolAddress, 114.12, 66.72, 'F1', 10);
	if (payload.isDraft) {
		b.text(DRAFT_COPY_LABEL, 114.12, 100.8, 'F3', 16);
	}

	// Header right document info
	b.text(REPORT_TITLE, 438.48, 53.88, 'F2', 12);
	b.text('Semester :', 438, 69.6, 'F1', 10);
	b.text(formatTemplateSemester(payload.term), 497.88, 69.84, 'F1', 10);
	b.text('School Year:', 437.88, 83.04, 'F1', 10);
	b.text(payload.term.sy, 497.88, 83.04, 'F1', 10);

	// OFFICE OF THE REGISTRAR horizontal band
	b.line(left, 103.92, right, 103.92);
	b.textCentered(OFFICE_TITLE, left, right, 117.12, 'F3', 12);
	b.line(left, 121.08, right, 121.08);

	// Course metadata (unbordered, 2 rows)
	const courseNo = payload.activeClass.displayCode?.trim() || payload.activeClass.code;
	b.text('COURSE NO.:', left, 134.28, 'F1', 10);
	b.textClipped(courseNo, 107.88, 134.28, 'F1', 10, 106, 123, 180, 138);
	b.text('DESCRIPTIVE TITLE:', 182.88, 134.28, 'F1', 10);
	b.textClipped(payload.activeClass.title, 285, 134.28, 'F1', 10, 283, 123, right, 138);

	b.text('SECTION:', left, 147.36, 'F1', 10);
	b.textClipped(payload.activeClass.section, 107.88, 147.36, 'F1', 10, 106, 136, 224, 151);
	b.text('CREDIT UNITS:', 227.88, 147.36, 'F1', 10);
	b.text(String(payload.activeClass.units), 306, 147.36, 'F1', 10);
	b.text('HOURS/WEEK:', 377.88, 147.36, 'F1', 10);
	const hoursText = formatTemplateHoursPerWeek(payload.activeClass);
	if (hoursText) {
		b.text(hoursText, 456, 147.36, 'F1', 10);
	}

	// Table header box (y = 153.00 .. 183.00)
	const tTop = L.table.topPt;
	const tHeadBot = L.table.headerBottomPt;
	const nameRight = L.table.nameRightPt;
	const remarksLeft = L.table.remarksLeftPt;

	b.line(left, tTop, right, tTop);
	b.line(left, tHeadBot, right, tHeadBot);
	b.line(left, tTop, left, tHeadBot);
	b.line(nameRight, tTop, nameRight, tHeadBot);
	b.line(remarksLeft, tTop, remarksLeft, tHeadBot);
	b.line(right, tTop, right, tHeadBot);

	b.text('Name of Student', 62.28, 169.44, 'F3', 9);
	b.text('Remarks', 426, 170.76, 'F3', 9);

	if (isRaw) {
		const cols = L.table.raw;
		b.line(nameRight, L.table.subHeaderRulePt, remarksLeft, L.table.subHeaderRulePt);
		b.textCentered('INSTRUCTOR RAW GRADE', nameRight, remarksLeft, 163.2, 'F3', 9);
		b.textCentered('Prelim', nameRight, cols.prelimRightPt, 178.92, 'F3', 9);
		b.textCentered('MTerm', cols.prelimRightPt, cols.mtermRightPt, 178.92, 'F3', 9);
		b.textCentered('PreFin', cols.mtermRightPt, cols.prefinRightPt, 178.92, 'F3', 9);
		b.textCentered('Final', cols.prefinRightPt, cols.finalRightPt, 178.92, 'F3', 9);
	} else {
		const cols = L.table.cumulative;
		b.line(nameRight, L.table.subHeaderRulePt, cols.prefinRightPt, L.table.subHeaderRulePt);
		b.line(cols.prefinRightPt, tTop, cols.prefinRightPt, tHeadBot);
		b.textCentered('CUMULATIVE GRADE', nameRight, cols.prefinRightPt, 163.2, 'F3', 9);
		b.textCentered('Prelim', nameRight, cols.prelimRightPt, 178.92, 'F3', 9);
		b.textCentered('MTerm', cols.prelimRightPt, cols.mtermRightPt, 178.92, 'F3', 9);
		b.textCentered('PreFin', cols.mtermRightPt, cols.prefinRightPt, 178.92, 'F3', 9);
		b.textCentered('Final', cols.prefinRightPt, remarksLeft, 163.2, 'F3', 9);
		b.textCentered('Grade', cols.prefinRightPt, remarksLeft, 177.6, 'F3', 9);
	}

	// Table body rows
	const bodyDividers = isRaw
		? [
				left,
				nameRight,
				L.table.raw.prelimRightPt,
				L.table.raw.mtermRightPt,
				L.table.raw.prefinRightPt,
				remarksLeft,
				right
			]
		: [
				left,
				nameRight,
				L.table.cumulative.prelimRightPt,
				L.table.cumulative.mtermRightPt,
				L.table.cumulative.prefinRightPt,
				remarksLeft,
				right
			];

	let cursorY: number = tHeadBot;
	if (pageRows.length === 0) {
		const emptyHeight = 22;
		const rowBottom = cursorY + emptyHeight;
		b.line(left, rowBottom, right, rowBottom);
		b.line(left, cursorY, left, rowBottom);
		b.line(right, cursorY, right, rowBottom);
		const emptyText =
			payload.scope === 'graduating'
				? 'No graduating students enrolled in this section.'
				: 'No enrolled students found in this section.';
		b.textCentered(emptyText, left, right, rowBottom - 7.5, 'F4', 9);
		cursorY = rowBottom;
	} else {
		for (let i = 0; i < pageRows.length; i += 1) {
			const row = pageRows[i];
			const rowHeight = i === 0 ? L.table.firstRowHeightPt : L.table.rowHeightPt;
			const rowTop = cursorY;
			const rowBottom = rowTop + rowHeight;
			const baseline = rowBottom - 4.44;

			b.line(left, rowBottom, right, rowBottom);
			for (const vx of bodyDividers) {
				b.line(vx, rowTop, vx, rowBottom);
			}

			b.text(String(row.rowNumber), 41.04, baseline, 'F1', 9);
			b.textClipped(row.studentLine, 57.24, baseline, 'F1', 9, 56, rowTop, nameRight - 2, rowBottom);

			if (isRaw) {
				const cols = L.table.raw;
				b.textCentered(row.col1, nameRight, cols.prelimRightPt, baseline, 'F1', 9);
				b.textCentered(row.col2, cols.prelimRightPt, cols.mtermRightPt, baseline, 'F1', 9);
				b.textCentered(row.col3, cols.mtermRightPt, cols.prefinRightPt, baseline, 'F1', 9);
				b.textCentered(row.col4, cols.prefinRightPt, cols.finalRightPt, baseline, 'F1', 9);
			} else {
				const cols = L.table.cumulative;
				// Match template-grades.pdf exact horizontal grade placement:
				// Prelim left-padded at 272.28; MTerm, PreFin, Final Grade centered in their columns.
				b.text(row.col1, 272.28, baseline, 'F1', 9);
				b.textCentered(row.col2, cols.prelimRightPt, cols.mtermRightPt, baseline, 'F1', 9);
				b.textCentered(row.col3, cols.mtermRightPt, cols.prefinRightPt, baseline, 'F1', 9);
				b.textCentered(row.col4, cols.prefinRightPt, remarksLeft, baseline, 'F1', 9);
			}

			if (row.remark) {
				b.textClipped(row.remark, 426, baseline, 'F1', 9, remarksLeft + 2, rowTop, right - 2, rowBottom);
			}

			cursorY = rowBottom;
		}
	}

	if (isLastPage) {
		b.text(NOTHING_FOLLOWS_LABEL, left, cursorY + 11.76, 'F1', 9);
	}

	// Bottom-pinned Signatory & Footer Block (exact Legal page coordinates)
	const F = L.footer;
	b.line(left, F.topRulePt, right, F.topRulePt);
	b.text(CERTIFIED_BY_LABEL, 37.92, F.certifiedBaselinePt, 'F1', 10);

	const instructorName = (payload.faculty.name || '').trim().toUpperCase();
	const deanName = (payload.activeClass.deanName || '').trim().toUpperCase();

	b.textCentered(instructorName, F.instructorLineLeftPt, F.instructorLineRightPt, F.signatoryNameBaselinePt, 'F1', 10);
	b.line(F.instructorLineLeftPt, F.signatoryRulePt, F.instructorLineRightPt, F.signatoryRulePt);
	b.textCentered('INSTRUCTOR', F.instructorLineLeftPt, F.instructorLineRightPt, F.signatoryRoleBaselinePt, 'F1', 10);

	if (deanName) {
		b.textCentered(deanName, F.deanLineLeftPt, F.deanLineRightPt, F.signatoryNameBaselinePt, 'F1', 10);
	}
	b.line(F.deanLineLeftPt, F.signatoryRulePt, F.deanLineRightPt, F.signatoryRulePt);
	b.textCentered('DEAN', F.deanLineLeftPt, F.deanLineRightPt, F.signatoryRoleBaselinePt, 'F1', 10);

	b.text('Date/Time Printed', 34.8, F.printedBaselinePt, 'F4', 10);
	b.text(formatTemplatePrintedAt(payload.printedAt), 119.76, F.printedBaselinePt, 'F4', 10);
	b.text(`Page No. : ${pageNumber}`, 34.8, F.pageNoBaselinePt, 'F4', 10);

	b.text('Received by:', F.receivedByXPt, F.receivedByBaselinePt, 'F1', 10);
	b.line(F.receivedLineLeftPt, F.receivedRulePt, F.receivedLineRightPt, F.receivedRulePt);
	b.textCentered(
		"Registrar's Staff",
		F.receivedLineLeftPt,
		F.receivedLineRightPt,
		F.receivedLabelBaselinePt,
		'F1',
		10
	);
	b.line(F.dateLineLeftPt, F.receivedRulePt, F.dateLineRightPt, F.receivedRulePt);
	b.textCentered('Date', F.dateLineLeftPt, F.dateLineRightPt, F.receivedLabelBaselinePt, 'F1', 10);

	return b.build();
}

function asciiBytes(str: string): Uint8Array {
	const bytes = new Uint8Array(str.length);
	for (let i = 0; i < str.length; i += 1) {
		bytes[i] = str.charCodeAt(i) & 0xff;
	}
	return bytes;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const chunk of chunks) total += chunk.length;
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

export function buildPdfFilename(
	activeClass: Pick<AssignedClass, 'code' | 'section'>,
	term: Pick<TermInfo, 'sy' | 'sem'>,
	mode?: GradeSheetMode,
	scope?: GradeSheetScope
): string {
	return buildGradeSheetFilename(activeClass, term, 'pdf', mode, scope);
}

export function buildGradeSheetPdf(payload: GradeSheetPayload): Uint8Array {
	const displayRows = buildTemplateDisplayRows(payload);
	const pages = paginateTemplateRows(displayRows, ROWS_PER_PAGE);
	const sealJpeg = getSpcSealJpegBytes();

	const objects: Uint8Array[] = [];
	const pushTextObj = (body: string) => {
		const id = objects.length + 1;
		objects.push(asciiBytes(`${id} 0 obj\n${body}\nendobj\n`));
		return id;
	};
	const pushBinaryStreamObj = (dict: string, streamBytes: Uint8Array) => {
		const id = objects.length + 1;
		objects.push(
			concatBytes([
				asciiBytes(`${id} 0 obj\n${dict}\nstream\n`),
				streamBytes,
				asciiBytes('\nendstream\nendobj\n')
			])
		);
		return id;
	};

	// Reserve object slots 1 (Catalog) and 2 (Pages) — populated after page IDs are known.
	objects.push(new Uint8Array(0));
	objects.push(new Uint8Array(0));

	// Objects 3..6: Built-in Helvetica family (metric-identical to Arial) with WinAnsiEncoding
	const f1Id = pushTextObj(
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
	);
	const f2Id = pushTextObj(
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique /Encoding /WinAnsiEncoding >>'
	);
	const f3Id = pushTextObj(
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
	);
	const f4Id = pushTextObj(
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>'
	);

	// Object 7: Embedded SPC Seal JPEG image XObject
	const imgId = pushBinaryStreamObj(
		`<< /Type /XObject /Subtype /Image /Width ${SPC_SEAL_WIDTH_PX} /Height ${SPC_SEAL_HEIGHT_PX} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${sealJpeg.length} >>`,
		sealJpeg
	);

	const pageIds: number[] = [];
	for (const page of pages) {
		const streamText = buildPageStream(payload, page.rows, page.pageNumber, page.isLastPage);
		const streamBytes = asciiBytes(streamText);
		const contentId = pushBinaryStreamObj(`<< /Length ${streamBytes.length} >>`, streamBytes);
		const pageId = pushTextObj(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH_PT} ${PAGE_HEIGHT_PT}] /Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >> /XObject << /Im1 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
		);
		pageIds.push(pageId);
	}

	objects[0] = asciiBytes('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
	objects[1] = asciiBytes(
		`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`
	);

	const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
	const chunks: Uint8Array[] = [header];
	const offsets: number[] = [0];
	let byteOffset = header.length;

	for (const objBytes of objects) {
		offsets.push(byteOffset);
		chunks.push(objBytes);
		byteOffset += objBytes.length;
	}

	const xrefOffset = byteOffset;
	let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i <= objects.length; i += 1) {
		xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
	}
	xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	chunks.push(asciiBytes(xref));

	return concatBytes(chunks);
}
