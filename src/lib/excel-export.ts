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
	REPORT_TITLE,
	SCHOOL_ADDRESS,
	SCHOOL_NAME
} from './grade-sheet-template';
import { getSpcSealJpegBytes } from './spc-seal-jpeg';
import type { AssignedClass, GradeSheetMode, GradeSheetPayload, GradeSheetScope, TermInfo } from './types';

export { SCHOOL_ADDRESS, SCHOOL_NAME };

// 9-column layout A..I matching the exact horizontal proportions of template-grades.pdf (7.5in Legal width).
// A (#) + B:C (ID + Name) = Name of Student; D (Prelim), E (MTerm), F (PreFin), G (Final Grade/Final); H:I (Remarks).
const COL_WIDTHS = [4.8, 13.5, 29, 9.2, 9.2, 9.2, 9.5, 13.5, 15.5] as const;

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

function emptyStyledCell(rowNum: number, colIdx: number, styleIdx: number): string {
	const ref = `${colRef(colIdx)}${rowNum}`;
	return `<c r="${ref}" s="${styleIdx}"/>`;
}

function numberCell(rowNum: number, colIdx: number, value: number, styleIdx: number): string {
	const ref = `${colRef(colIdx)}${rowNum}`;
	return `<c r="${ref}" t="n" s="${styleIdx}"><v>${value}</v></c>`;
}

export function buildExcelFilename(
	activeClass: Pick<AssignedClass, 'code' | 'section'>,
	term: Pick<TermInfo, 'sy' | 'sem'>,
	mode?: GradeSheetMode,
	scope?: GradeSheetScope
): string {
	return buildGradeSheetFilename(activeClass, term, 'xlsx', mode, scope);
}

function buildContentTypesXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		'<Default Extension="xml" ContentType="application/xml"/>' +
		'<Default Extension="jpeg" ContentType="image/jpeg"/>' +
		'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
		'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
		'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
		'<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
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

function buildWorksheetRelsXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>' +
		'</Relationships>'
	);
}

function buildDrawingRelsXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.jpeg"/>' +
		'</Relationships>'
	);
}

function buildDrawingXml(): string {
	// 51pt x 50.28pt -> 647700 EMU x 638556 EMU (1pt = 12700 EMU), matching template-grades.pdf seal rect.
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<xdr:oneCellAnchor>' +
		'<xdr:from><xdr:col>0</xdr:col><xdr:colOff>12700</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>25400</xdr:rowOff></xdr:from>' +
		'<xdr:ext cx="647700" cy="638556"/>' +
		'<xdr:pic>' +
		'<xdr:nvPicPr>' +
		'<xdr:cNvPr id="2" name="SPC Seal"/>' +
		'<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>' +
		'</xdr:nvPicPr>' +
		'<xdr:blipFill>' +
		'<a:blip r:embed="rId1"/>' +
		'<a:stretch><a:fillRect/></a:stretch>' +
		'</xdr:blipFill>' +
		'<xdr:spPr>' +
		'<a:xfrm><a:off x="0" y="0"/><a:ext cx="647700" cy="638556"/></a:xfrm>' +
		'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
		'</xdr:spPr>' +
		'</xdr:pic>' +
		'<xdr:clientData/>' +
		'</xdr:oneCellAnchor>' +
		'</xdr:wsDr>'
	);
}

function buildWorkbookXml(): string {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<sheets><sheet name="Report of Grades" sheetId="1" r:id="rId1"/></sheets>' +
		'</workbook>'
	);
}

// Style indices (must stay in sync with <cellXfs> below)
const S = {
	REGULAR_10: 0,
	SCHOOL_NAME: 1, // Arial 10pt Bold Italic, left
	REPORT_TITLE: 2, // Arial 12pt Bold Italic, left
	DRAFT_COPY: 3, // Arial 16pt Bold, left bottom
	REGISTRAR_BAND: 4, // Arial 12pt Bold, center, top+bottom thin black
	TH_BOX_LEFT_INDENT: 5, // Arial 9pt Bold, left indent 2, vcenter, top+left
	TH_TOP: 6, // top only (merged header interior)
	TH_TOP_RIGHT: 7, // top+right
	TH_BOT_LEFT: 8, // bottom+left
	TH_BOT: 9, // bottom only
	TH_BOT_RIGHT: 10, // bottom+right
	TH_GROUP_CENTER_LEFT: 11, // Arial 9pt Bold, center, top+bottom+left
	TH_GROUP_CENTER_MID: 12, // Arial 9pt Bold, center, top+bottom
	TH_GROUP_CENTER_RIGHT: 13, // Arial 9pt Bold, center, top+bottom+right
	TH_FINAL_TOP: 14, // Arial 9pt Bold, center wrap, top+left+right
	TH_FINAL_BOT: 15, // bottom+left+right
	TH_REMARKS_TOP_LEFT: 16, // Arial 9pt Bold, left indent 1, vcenter, top+left
	TD_ROW_NUM: 17, // Arial 9pt Regular, left indent 1, top+bottom+left (no right border)
	TD_NAME_LEFT: 18, // Arial 9pt Regular, left, top+bottom (merged B:C left)
	TD_NAME_RIGHT: 19, // Arial 9pt Regular, left, top+bottom+right (merged B:C right)
	TD_PRELIM: 20, // Arial 9pt Regular, left indent 1, full box
	TD_GRADE_CENTER: 21, // Arial 9pt Regular, center, full box
	TD_REMARK_LEFT: 22, // Arial 9pt Regular, left indent 1, top+bottom+left
	TD_REMARK_RIGHT: 23, // top+bottom+right
	NOTHING_FOLLOWS: 24, // Arial 9pt Regular, left, no border
	FOOTER_TOP_RULE: 25, // Arial 10pt Regular, left, top border only
	SIGNATORY_NAME: 26, // Arial 10pt Regular, center, bottom border
	SIGNATORY_ROLE: 27, // Arial 10pt Regular, center, no border
	ITALIC_10: 28, // Arial 10pt Italic, left
	RECEIVED_BY: 29, // Arial 10pt Regular, right
	EMPTY_ROW_MSG: 30, // Arial 9pt Italic, center, top+bottom+left
	META_CENTER_10: 31 // Arial 10pt Regular, center
} as const;

function thinEdge(side: 'left' | 'right' | 'top' | 'bottom'): string {
	return `<${side} style="thin"><color rgb="FF000000"/></${side}>`;
}

function borderXml(edges: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean }): string {
	return (
		'<border>' +
		(edges.left ? thinEdge('left') : '<left/>') +
		(edges.right ? thinEdge('right') : '<right/>') +
		(edges.top ? thinEdge('top') : '<top/>') +
		(edges.bottom ? thinEdge('bottom') : '<bottom/>') +
		'<diagonal/>' +
		'</border>'
	);
}

function buildStylesXml(): string {
	const fonts = [
		'<font><sz val="10"/><color rgb="FF000000"/><name val="Arial"/></font>', // 0
		'<font><b/><i/><sz val="10"/><color rgb="FF000000"/><name val="Arial"/></font>', // 1
		'<font><b/><i/><sz val="12"/><color rgb="FF000000"/><name val="Arial"/></font>', // 2
		'<font><b/><sz val="16"/><color rgb="FF000000"/><name val="Arial"/></font>', // 3
		'<font><b/><sz val="12"/><color rgb="FF000000"/><name val="Arial"/></font>', // 4
		'<font><b/><sz val="9"/><color rgb="FF000000"/><name val="Arial"/></font>', // 5
		'<font><sz val="9"/><color rgb="FF000000"/><name val="Arial"/></font>', // 6
		'<font><i/><sz val="10"/><color rgb="FF000000"/><name val="Arial"/></font>', // 7
		'<font><i/><sz val="9"/><color rgb="FF000000"/><name val="Arial"/></font>' // 8
	];

	const borders = [
		borderXml({}), // 0 none
		borderXml({ top: true, bottom: true }), // 1 top+bottom
		borderXml({ left: true, right: true, top: true, bottom: true }), // 2 full box
		borderXml({ left: true, top: true, bottom: true }), // 3 top+bottom+left
		borderXml({ right: true, top: true, bottom: true }), // 4 top+bottom+right
		borderXml({ top: true }), // 5 top only
		borderXml({ bottom: true }), // 6 bottom only
		borderXml({ top: true, left: true }), // 7 top+left
		borderXml({ top: true, right: true }), // 8 top+right
		borderXml({ bottom: true, left: true }), // 9 bottom+left
		borderXml({ bottom: true, right: true }), // 10 bottom+right
		borderXml({ top: true, left: true, right: true }), // 11 top+left+right
		borderXml({ bottom: true, left: true, right: true }) // 12 bottom+left+right
	];

	const xf = (
		fontId: number,
		borderId: number,
		align?: string
	): string => {
		const attrs = [
			'numFmtId="0"',
			`fontId="${fontId}"`,
			'fillId="0"',
			`borderId="${borderId}"`,
			'xfId="0"',
			'applyFont="1"',
			borderId > 0 ? 'applyBorder="1"' : '',
			align ? 'applyAlignment="1"' : ''
		]
			.filter(Boolean)
			.join(' ');
		return align ? `<xf ${attrs}><alignment ${align}/></xf>` : `<xf ${attrs}/>`;
	};

	const xfs = [
		xf(0, 0, 'vertical="center"'), // 0 REGULAR_10
		xf(1, 0, 'horizontal="left" vertical="center"'), // 1 SCHOOL_NAME
		xf(2, 0, 'horizontal="left" vertical="center"'), // 2 REPORT_TITLE
		xf(3, 0, 'horizontal="left" vertical="bottom"'), // 3 DRAFT_COPY
		xf(4, 1, 'horizontal="center" vertical="center"'), // 4 REGISTRAR_BAND
		xf(5, 7, 'horizontal="left" vertical="center" indent="2"'), // 5 TH_BOX_LEFT_INDENT
		xf(5, 5), // 6 TH_TOP
		xf(5, 8), // 7 TH_TOP_RIGHT
		xf(5, 9), // 8 TH_BOT_LEFT
		xf(5, 6), // 9 TH_BOT
		xf(5, 10), // 10 TH_BOT_RIGHT
		xf(5, 3, 'horizontal="center" vertical="center"'), // 11 TH_GROUP_CENTER_LEFT
		xf(5, 1, 'horizontal="center" vertical="center"'), // 12 TH_GROUP_CENTER_MID
		xf(5, 4, 'horizontal="center" vertical="center"'), // 13 TH_GROUP_CENTER_RIGHT
		xf(5, 11, 'horizontal="center" vertical="center" wrapText="1"'), // 14 TH_FINAL_TOP
		xf(5, 12, 'horizontal="center" vertical="center"'), // 15 TH_FINAL_BOT
		xf(5, 7, 'horizontal="left" vertical="center" indent="1"'), // 16 TH_REMARKS_TOP_LEFT
		xf(6, 3, 'horizontal="left" vertical="center" indent="1"'), // 17 TD_ROW_NUM
		xf(6, 1, 'horizontal="left" vertical="center"'), // 18 TD_NAME_LEFT
		xf(6, 4, 'horizontal="left" vertical="center"'), // 19 TD_NAME_RIGHT
		xf(6, 2, 'horizontal="left" vertical="center" indent="1"'), // 20 TD_PRELIM
		xf(6, 2, 'horizontal="center" vertical="center"'), // 21 TD_GRADE_CENTER
		xf(6, 3, 'horizontal="left" vertical="center" indent="1"'), // 22 TD_REMARK_LEFT
		xf(6, 4, 'horizontal="left" vertical="center"'), // 23 TD_REMARK_RIGHT
		xf(6, 0, 'horizontal="left" vertical="center"'), // 24 NOTHING_FOLLOWS
		xf(0, 5, 'horizontal="left" vertical="bottom"'), // 25 FOOTER_TOP_RULE
		xf(0, 6, 'horizontal="center" vertical="bottom"'), // 26 SIGNATORY_NAME
		xf(0, 0, 'horizontal="center" vertical="top"'), // 27 SIGNATORY_ROLE
		xf(7, 0, 'horizontal="left" vertical="center"'), // 28 ITALIC_10
		xf(0, 0, 'horizontal="right" vertical="bottom"'), // 29 RECEIVED_BY
		xf(8, 3, 'horizontal="center" vertical="center"'), // 30 EMPTY_ROW_MSG
		xf(0, 0, 'horizontal="center" vertical="center"') // 31 META_CENTER_10
	];

	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		`<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
		'<fills count="2">' +
		'<fill><patternFill patternType="none"/></fill>' +
		'<fill><patternFill patternType="gray125"/></fill>' +
		'</fills>' +
		`<borders count="${borders.length}">${borders.join('')}</borders>` +
		'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
		`<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
		'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
		'</styleSheet>'
	);
}

function buildWorksheetXml(payload: GradeSheetPayload): string {
	const isRaw = payload.mode === 'raw';
	const schoolName = (payload.schoolName || SCHOOL_NAME).trim();
	const schoolAddress = (payload.schoolAddress || SCHOOL_ADDRESS).trim();
	const courseNo = payload.activeClass.displayCode?.trim() || payload.activeClass.code;
	const hoursText = formatTemplateHoursPerWeek(payload.activeClass);
	const displayRows = buildTemplateDisplayRows(payload);

	const colsXml = COL_WIDTHS.map(
		(width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
	).join('');

	const rows: string[] = [];
	const merges: string[] = [];

	// Row 1: St. Peter's College | Report of Grades (seal sits over A1:B4)
	rows.push(
		`<row r="1" ht="16" customHeight="1">` +
			inlineStrCell(1, 2, schoolName, S.SCHOOL_NAME) +
			inlineStrCell(1, 7, REPORT_TITLE, S.REPORT_TITLE) +
			'</row>'
	);
	merges.push('C1:G1', 'H1:I1');

	// Row 2: Address | Semester : 1st Sem
	rows.push(
		`<row r="2" ht="14.5" customHeight="1">` +
			inlineStrCell(2, 2, schoolAddress, S.REGULAR_10) +
			inlineStrCell(2, 7, 'Semester :', S.REGULAR_10) +
			inlineStrCell(2, 8, formatTemplateSemester(payload.term), S.REGULAR_10) +
			'</row>'
	);
	merges.push('C2:G2');

	// Row 3: School Year: 2026-2027
	rows.push(
		`<row r="3" ht="14.5" customHeight="1">` +
			inlineStrCell(3, 7, 'School Year:', S.REGULAR_10) +
			inlineStrCell(3, 8, payload.term.sy, S.REGULAR_10) +
			'</row>'
	);

	// Row 4: DRAFT COPY (black bold 16pt in header left when unlocked)
	rows.push(
		`<row r="4" ht="22" customHeight="1">` +
			(payload.isDraft ? inlineStrCell(4, 2, DRAFT_COPY_LABEL, S.DRAFT_COPY) : '') +
			'</row>'
	);
	merges.push('C4:G4');

	// Row 5: OFFICE OF THE REGISTRAR band (top+bottom thin black rules across A5:I5)
	const registrarCells = [inlineStrCell(5, 0, OFFICE_TITLE, S.REGISTRAR_BAND)];
	for (let c = 1; c < 9; c += 1) {
		registrarCells.push(emptyStyledCell(5, c, S.REGISTRAR_BAND));
	}
	rows.push(`<row r="5" ht="18" customHeight="1">${registrarCells.join('')}</row>`);
	merges.push('A5:I5');

	// Row 6: COURSE NO. & DESCRIPTIVE TITLE (unbordered)
	rows.push(
		`<row r="6" ht="15" customHeight="1">` +
			inlineStrCell(6, 0, `COURSE NO.:  ${courseNo}`, S.REGULAR_10) +
			inlineStrCell(6, 2, `DESCRIPTIVE TITLE:  ${payload.activeClass.title}`, S.REGULAR_10) +
			'</row>'
	);
	merges.push('A6:B6', 'C6:I6');

	// Row 7: SECTION, CREDIT UNITS, HOURS/WEEK (unbordered)
	rows.push(
		`<row r="7" ht="15" customHeight="1">` +
			inlineStrCell(7, 0, `SECTION:  ${payload.activeClass.section}`, S.REGULAR_10) +
			inlineStrCell(7, 2, `CREDIT UNITS:  ${payload.activeClass.units}`, S.META_CENTER_10) +
			inlineStrCell(7, 5, `HOURS/WEEK:${hoursText ? `  ${hoursText}` : ''}`, S.REGULAR_10) +
			'</row>'
	);
	merges.push('A7:B7', 'C7:E7', 'F7:I7');

	// Rows 8-9: Table Header (exact 2-row merged structure with pure white background)
	if (isRaw) {
		rows.push(
			`<row r="8" ht="15.5" customHeight="1">` +
				inlineStrCell(8, 0, 'Name of Student', S.TH_BOX_LEFT_INDENT) +
				emptyStyledCell(8, 1, S.TH_TOP) +
				emptyStyledCell(8, 2, S.TH_TOP_RIGHT) +
				inlineStrCell(8, 3, 'INSTRUCTOR RAW GRADE', S.TH_GROUP_CENTER_LEFT) +
				emptyStyledCell(8, 4, S.TH_GROUP_CENTER_MID) +
				emptyStyledCell(8, 5, S.TH_GROUP_CENTER_MID) +
				emptyStyledCell(8, 6, S.TH_GROUP_CENTER_RIGHT) +
				inlineStrCell(8, 7, 'Remarks', S.TH_REMARKS_TOP_LEFT) +
				emptyStyledCell(8, 8, S.TH_TOP_RIGHT) +
				'</row>'
		);
		rows.push(
			`<row r="9" ht="15" customHeight="1">` +
				emptyStyledCell(9, 0, S.TH_BOT_LEFT) +
				emptyStyledCell(9, 1, S.TH_BOT) +
				emptyStyledCell(9, 2, S.TH_BOT_RIGHT) +
				inlineStrCell(9, 3, 'Prelim', S.TH_GROUP_CENTER_LEFT) +
				inlineStrCell(9, 4, 'MTerm', S.TH_GROUP_CENTER_MID) +
				inlineStrCell(9, 5, 'PreFin', S.TH_GROUP_CENTER_MID) +
				inlineStrCell(9, 6, 'Final', S.TH_GROUP_CENTER_RIGHT) +
				emptyStyledCell(9, 7, S.TH_BOT_LEFT) +
				emptyStyledCell(9, 8, S.TH_BOT_RIGHT) +
				'</row>'
		);
		merges.push('A8:C9', 'D8:G8', 'H8:I9');
	} else {
		rows.push(
			`<row r="8" ht="15.5" customHeight="1">` +
				inlineStrCell(8, 0, 'Name of Student', S.TH_BOX_LEFT_INDENT) +
				emptyStyledCell(8, 1, S.TH_TOP) +
				emptyStyledCell(8, 2, S.TH_TOP_RIGHT) +
				inlineStrCell(8, 3, 'CUMULATIVE GRADE', S.TH_GROUP_CENTER_LEFT) +
				emptyStyledCell(8, 4, S.TH_GROUP_CENTER_MID) +
				emptyStyledCell(8, 5, S.TH_GROUP_CENTER_RIGHT) +
				inlineStrCell(8, 6, 'Final\nGrade', S.TH_FINAL_TOP) +
				inlineStrCell(8, 7, 'Remarks', S.TH_REMARKS_TOP_LEFT) +
				emptyStyledCell(8, 8, S.TH_TOP_RIGHT) +
				'</row>'
		);
		rows.push(
			`<row r="9" ht="15" customHeight="1">` +
				emptyStyledCell(9, 0, S.TH_BOT_LEFT) +
				emptyStyledCell(9, 1, S.TH_BOT) +
				emptyStyledCell(9, 2, S.TH_BOT_RIGHT) +
				inlineStrCell(9, 3, 'Prelim', S.TH_GROUP_CENTER_LEFT) +
				inlineStrCell(9, 4, 'MTerm', S.TH_GROUP_CENTER_MID) +
				inlineStrCell(9, 5, 'PreFin', S.TH_GROUP_CENTER_RIGHT) +
				emptyStyledCell(9, 6, S.TH_FINAL_BOT) +
				emptyStyledCell(9, 7, S.TH_BOT_LEFT) +
				emptyStyledCell(9, 8, S.TH_BOT_RIGHT) +
				'</row>'
		);
		merges.push('A8:C9', 'D8:F8', 'G8:G9', 'H8:I9');
	}

	// Table Body Rows (start at row 10)
	let nextRow = 10;
	if (displayRows.length === 0) {
		const emptyMsg =
			payload.scope === 'graduating'
				? 'No graduating students enrolled in this section.'
				: 'No enrolled students found in this section.';
		const emptyCells = [inlineStrCell(nextRow, 0, emptyMsg, S.EMPTY_ROW_MSG)];
		for (let c = 1; c < 8; c += 1) {
			emptyCells.push(emptyStyledCell(nextRow, c, S.TD_NAME_LEFT));
		}
		emptyCells.push(emptyStyledCell(nextRow, 8, S.TD_NAME_RIGHT));
		rows.push(`<row r="${nextRow}" ht="20" customHeight="1">${emptyCells.join('')}</row>`);
		merges.push(`A${nextRow}:I${nextRow}`);
		nextRow += 1;
	} else {
		for (const row of displayRows) {
			const r = nextRow;
			const prelimStyle = isRaw ? S.TD_GRADE_CENTER : S.TD_PRELIM;
			const cells = [
				numberCell(r, 0, row.rowNumber, S.TD_ROW_NUM),
				inlineStrCell(r, 1, row.studentLine, S.TD_NAME_LEFT),
				emptyStyledCell(r, 2, S.TD_NAME_RIGHT),
				inlineStrCell(r, 3, row.col1, prelimStyle),
				inlineStrCell(r, 4, row.col2, S.TD_GRADE_CENTER),
				inlineStrCell(r, 5, row.col3, S.TD_GRADE_CENTER),
				inlineStrCell(r, 6, row.col4, S.TD_GRADE_CENTER),
				inlineStrCell(r, 7, row.remark, S.TD_REMARK_LEFT),
				emptyStyledCell(r, 8, S.TD_REMARK_RIGHT)
			];
			rows.push(`<row r="${r}" ht="15.6" customHeight="1">${cells.join('')}</row>`);
			merges.push(`B${r}:C${r}`, `H${r}:I${r}`);
			nextRow += 1;
		}
	}

	// ***** NOTHING FOLLOWS ***** (outside table, left-aligned)
	const nfRow = nextRow;
	rows.push(
		`<row r="${nfRow}" ht="16" customHeight="1">${inlineStrCell(nfRow, 0, NOTHING_FOLLOWS_LABEL, S.NOTHING_FOLLOWS)}</row>`
	);
	merges.push(`A${nfRow}:C${nfRow}`);
	nextRow += 1;

	// Spacer rows before signatory block (pad toward bottom of Legal sheet when roster is short)
	const minFooterStartRow = 48;
	const spacerTarget = Math.max(nextRow + 1, minFooterStartRow);
	while (nextRow < spacerTarget) {
		rows.push(`<row r="${nextRow}" ht="15.6" customHeight="1"/>`);
		nextRow += 1;
	}

	// Signatory top horizontal rule + ABOVE GRADES CERTIFIED BY:
	const certRow = nextRow;
	const certCells = [inlineStrCell(certRow, 0, CERTIFIED_BY_LABEL, S.FOOTER_TOP_RULE)];
	for (let c = 1; c < 9; c += 1) {
		certCells.push(emptyStyledCell(certRow, c, S.FOOTER_TOP_RULE));
	}
	rows.push(`<row r="${certRow}" ht="18" customHeight="1">${certCells.join('')}</row>`);
	merges.push(`A${certRow}:D${certRow}`);
	nextRow += 1;

	// Signature blank space
	rows.push(`<row r="${nextRow}" ht="18" customHeight="1"/>`);
	nextRow += 1;

	// Instructor & Dean names over signature lines
	const sigNameRow = nextRow;
	const instructorName = (payload.faculty.name || '').trim().toUpperCase();
	const deanName = (payload.activeClass.deanName || '').trim().toUpperCase();
	rows.push(
		`<row r="${sigNameRow}" ht="15" customHeight="1">` +
			inlineStrCell(sigNameRow, 1, instructorName, S.SIGNATORY_NAME) +
			emptyStyledCell(sigNameRow, 2, S.SIGNATORY_NAME) +
			inlineStrCell(sigNameRow, 4, deanName, S.SIGNATORY_NAME) +
			emptyStyledCell(sigNameRow, 5, S.SIGNATORY_NAME) +
			emptyStyledCell(sigNameRow, 6, S.SIGNATORY_NAME) +
			emptyStyledCell(sigNameRow, 7, S.SIGNATORY_NAME) +
			'</row>'
	);
	merges.push(`B${sigNameRow}:C${sigNameRow}`, `E${sigNameRow}:H${sigNameRow}`);
	nextRow += 1;

	// INSTRUCTOR & DEAN labels
	const sigRoleRow = nextRow;
	rows.push(
		`<row r="${sigRoleRow}" ht="15" customHeight="1">` +
			inlineStrCell(sigRoleRow, 1, 'INSTRUCTOR', S.SIGNATORY_ROLE) +
			inlineStrCell(sigRoleRow, 4, 'DEAN', S.SIGNATORY_ROLE) +
			'</row>'
	);
	merges.push(`B${sigRoleRow}:C${sigRoleRow}`, `E${sigRoleRow}:H${sigRoleRow}`);
	nextRow += 1;

	// Spacer between signatories and Date/Time Printed + Received by
	rows.push(`<row r="${nextRow}" ht="12" customHeight="1"/>`);
	nextRow += 1;

	// Date/Time Printed | Received by: ____ | Date ____
	const printedRow = nextRow;
	rows.push(
		`<row r="${printedRow}" ht="15" customHeight="1">` +
			inlineStrCell(
				printedRow,
				0,
				`Date/Time Printed  ${formatTemplatePrintedAt(payload.printedAt)}`,
				S.ITALIC_10
			) +
			inlineStrCell(printedRow, 3, 'Received by:', S.RECEIVED_BY) +
			emptyStyledCell(printedRow, 5, S.SIGNATORY_NAME) +
			emptyStyledCell(printedRow, 6, S.SIGNATORY_NAME) +
			emptyStyledCell(printedRow, 7, S.SIGNATORY_NAME) +
			'</row>'
	);
	merges.push(`A${printedRow}:C${printedRow}`, `D${printedRow}:E${printedRow}`, `F${printedRow}:G${printedRow}`);
	nextRow += 1;

	// Page No. : 1 | Registrar's Staff | Date
	const pageNoRow = nextRow;
	rows.push(
		`<row r="${pageNoRow}" ht="15" customHeight="1">` +
			inlineStrCell(pageNoRow, 0, 'Page No. : 1', S.ITALIC_10) +
			inlineStrCell(pageNoRow, 5, "Registrar's Staff", S.SIGNATORY_ROLE) +
			inlineStrCell(pageNoRow, 7, 'Date', S.SIGNATORY_ROLE) +
			'</row>'
	);
	merges.push(`A${pageNoRow}:C${pageNoRow}`, `F${pageNoRow}:G${pageNoRow}`);

	const mergeXml = `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`;

	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
		'<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>' +
		`<cols>${colsXml}</cols>` +
		`<sheetData>${rows.join('')}</sheetData>` +
		mergeXml +
		'<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
		'<pageSetup paperSize="5" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
		'<drawing r:id="rId1"/>' +
		'</worksheet>'
	);
}

function buildZipStore(files: Array<{ name: string; content: string | Uint8Array }>): Uint8Array {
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
		const dataBytes = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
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

	let pos = 0;
	for (const entry of encoded) {
		view.setUint32(pos, 0x04034b50, true);
		view.setUint16(pos + 4, 20, true);
		view.setUint16(pos + 6, 0x0800, true);
		view.setUint16(pos + 8, 0, true);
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

	const centralStart = pos;
	for (const entry of encoded) {
		view.setUint32(pos, 0x02014b50, true);
		view.setUint16(pos + 4, 20, true);
		view.setUint16(pos + 6, 20, true);
		view.setUint16(pos + 8, 0x0800, true);
		view.setUint16(pos + 10, 0, true);
		view.setUint16(pos + 12, dosTime, true);
		view.setUint16(pos + 14, dosDate, true);
		view.setUint32(pos + 16, entry.crc, true);
		view.setUint32(pos + 20, entry.dataBytes.length, true);
		view.setUint32(pos + 24, entry.dataBytes.length, true);
		view.setUint16(pos + 28, entry.nameBytes.length, true);
		view.setUint16(pos + 30, 0, true);
		view.setUint16(pos + 32, 0, true);
		view.setUint16(pos + 34, 0, true);
		view.setUint16(pos + 36, 0, true);
		view.setUint32(pos + 38, 0, true);
		view.setUint32(pos + 42, entry.offset, true);
		output.set(entry.nameBytes, pos + 46);
		pos += 46 + entry.nameBytes.length;
	}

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

export function buildGradeSheetXlsx(payload: GradeSheetPayload): Uint8Array {
	return buildZipStore([
		{ name: '[Content_Types].xml', content: buildContentTypesXml() },
		{ name: '_rels/.rels', content: buildRootRelsXml() },
		{ name: 'xl/_rels/workbook.xml.rels', content: buildWorkbookRelsXml() },
		{ name: 'xl/workbook.xml', content: buildWorkbookXml() },
		{ name: 'xl/styles.xml', content: buildStylesXml() },
		{ name: 'xl/worksheets/_rels/sheet1.xml.rels', content: buildWorksheetRelsXml() },
		{ name: 'xl/worksheets/sheet1.xml', content: buildWorksheetXml(payload) },
		{ name: 'xl/drawings/_rels/drawing1.xml.rels', content: buildDrawingRelsXml() },
		{ name: 'xl/drawings/drawing1.xml', content: buildDrawingXml() },
		{ name: 'xl/media/image1.jpeg', content: getSpcSealJpegBytes() }
	]);
}
