/**
 * Static OOXML package templates, ECMA-376 §22.9.2.19 `ST_Xstring` escaping,
 * 1900 leap-year-aware Excel serial date conversion, Excel hard-bounds validation,
 * and Windows-path-safe filename hygiene.
 */

export const EXCEL_LIMITS = {
	MAX_ROWS: 1_048_576,
	MAX_COLS: 16_384,
	MAX_CELL_CHARS: 32_767,
	MAX_CELL_LINE_FEEDS: 253,
	MAX_COL_WIDTH: 255,
	MIN_COL_WIDTH: 10,
	MAX_WINDOWS_PATH_CHARS: 218,
};

const RESERVED_WINDOWS_NAMES =
	/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const LITERAL_X_HEX_RE = /_x([0-9a-fA-F]{4})_/g;
const MS_PER_DAY = 86_400_000;
const EXCEL_EPOCH_1900_UTC = Date.UTC(1899, 11, 31);

const XML_ENTITIES = new Map([
	[0x26, "&amp;"],
	[0x3c, "&lt;"],
	[0x3e, "&gt;"],
	[0x22, "&quot;"],
	[0x27, "&apos;"],
]);

function encodeXHex(code) {
	return `_x${code.toString(16).toUpperCase().padStart(4, "0")}_`;
}

function isIllegalXmlChar(code) {
	return (
		code <= 0x08 ||
		code === 0x0b ||
		code === 0x0c ||
		(code >= 0x0e && code <= 0x1f) ||
		code === 0xfffe ||
		code === 0xffff
	);
}

function escapeSingleCodeUnit(preEscaped, i) {
	const code = preEscaped.charCodeAt(i);
	const entity = XML_ENTITIES.get(code);
	if (entity) return { text: entity, step: 0 };
	if (isIllegalXmlChar(code) || (code >= 0xdc00 && code <= 0xdfff)) {
		return { text: encodeXHex(code), step: 0 };
	}
	if (code >= 0xd800 && code <= 0xdbff) {
		const next = i + 1 < preEscaped.length ? preEscaped.charCodeAt(i + 1) : 0;
		if (next >= 0xdc00 && next <= 0xdfff) {
			return { text: preEscaped.charAt(i) + preEscaped.charAt(i + 1), step: 1 };
		}
		return { text: encodeXHex(code), step: 0 };
	}
	return { text: preEscaped.charAt(i), step: 0 };
}

/**
 * Escapes text for OOXML `ST_Xstring` + XML 1.0 element/attribute safety.
 * Preserves valid tab (0x09), LF (0x0A), CR (0x0D), and valid UTF-16 surrogate pairs.
 */
export function escapeXString(input) {
	if (input === null || input === undefined) return "";
	const str = String(input);
	if (str.length === 0) return "";

	const preEscaped = str.replace(LITERAL_X_HEX_RE, "_x005F_x$1_");
	let out = "";
	for (let i = 0; i < preEscaped.length; i++) {
		const res = escapeSingleCodeUnit(preEscaped, i);
		out += res.text;
		i += res.step;
	}
	return out;
}

/**
 * Converts a calendar date to an ECMA-376 1900 date-system Excel serial number.
 * Honors Excel's fictitious 1900-02-29 leap year (serial 60): 1900-02-28 => 59, 1900-03-01 => 61.
 */
export function datePartsToExcelSerial(year, month, day) {
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day)
	)
		return null;
	if (
		year < 1900 ||
		year > 9999 ||
		month < 1 ||
		month > 12 ||
		day < 1 ||
		day > 31
	)
		return null;

	const utcMs = Date.UTC(year, month - 1, day);
	const check = new Date(utcMs);
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		return null;
	}
	let serial = Math.round((utcMs - EXCEL_EPOCH_1900_UTC) / MS_PER_DAY);
	if (year > 1900 || month > 2) serial += 1;
	return serial;
}

/**
 * Produces a Windows-path-safe `.xlsx` download filename respecting the 218-char limit.
 */
export function buildSafeXlsxFilename(originalName, assumedDirLen = 70) {
	const suffix = "_corrigida.xlsx";
	const rawBase = String(originalName || "planilha")
		.replace(/^.*[\\/]/, "")
		.replace(/\.(csv|tsv|txt|xlsx)$/i, "");

	let cleaned = rawBase
		.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
		.replace(/[. ]+$/g, "")
		.trim();

	if (!cleaned || RESERVED_WINDOWS_NAMES.test(cleaned)) cleaned = "planilha";

	const maxFilenameLen = Math.max(
		24,
		EXCEL_LIMITS.MAX_WINDOWS_PATH_CHARS - assumedDirLen,
	);
	const maxBaseLen = Math.max(8, maxFilenameLen - suffix.length);
	if (cleaned.length > maxBaseLen) {
		cleaned = cleaned.slice(0, maxBaseLen).replace(/[. ]+$/g, "");
	}
	return `${cleaned || "planilha"}${suffix}`;
}

export class ExcelBoundError extends Error {
	constructor(code, message) {
		super(message);
		this.name = "ExcelBoundError";
		this.code = code;
	}
}

export function validateSheetBounds(colCount, dataRowCount, hasHeaderRow) {
	const totalRows = dataRowCount + (hasHeaderRow ? 1 : 0);
	if (totalRows > EXCEL_LIMITS.MAX_ROWS) {
		throw new ExcelBoundError(
			"EXCEL_ROW_LIMIT",
			`O arquivo tem ${totalRows.toLocaleString("pt-BR")} linhas, acima do limite do Excel (${EXCEL_LIMITS.MAX_ROWS.toLocaleString("pt-BR")}). Divida o arquivo antes de exportar.`,
		);
	}
	if (colCount > EXCEL_LIMITS.MAX_COLS) {
		throw new ExcelBoundError(
			"EXCEL_COL_LIMIT",
			`O arquivo tem ${colCount.toLocaleString("pt-BR")} colunas, acima do limite do Excel (${EXCEL_LIMITS.MAX_COLS.toLocaleString("pt-BR")}).`,
		);
	}
}

export function validateCellTextBounds(text, rowOneBased, colLetter) {
	if (text.length > EXCEL_LIMITS.MAX_CELL_CHARS) {
		throw new ExcelBoundError(
			"EXCEL_CELL_CHAR_LIMIT",
			`A célula ${colLetter}${rowOneBased} tem ${text.length.toLocaleString("pt-BR")} caracteres (limite do Excel: ${EXCEL_LIMITS.MAX_CELL_CHARS.toLocaleString("pt-BR")}).`,
		);
	}
	let lfCount = 0;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) !== 10) continue;
		lfCount++;
		if (lfCount > EXCEL_LIMITS.MAX_CELL_LINE_FEEDS) {
			throw new ExcelBoundError(
				"EXCEL_CELL_LF_LIMIT",
				`A célula ${colLetter}${rowOneBased} ultrapassa ${EXCEL_LIMITS.MAX_CELL_LINE_FEEDS} quebras de linha (limite do Excel).`,
			);
		}
	}
}

export function buildContentTypesXml() {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		'<Default Extension="xml" ContentType="application/xml"/>' +
		'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
		'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
		'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
		"</Types>"
	);
}

export function buildRootRelsXml() {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
		"</Relationships>"
	);
}

export function buildWorkbookRelsXml() {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
		'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
		"</Relationships>"
	);
}

export function buildWorkbookXml(sheetName) {
	const cleaned = String(sheetName || "Planilha")
		.replace(/[\\/*?:[\]]/g, " ")
		.replace(/^'+|'+$/g, "")
		.trim();
	const safeName = escapeXString((cleaned || "Planilha").slice(0, 31));
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
		'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<workbookPr date1904="0"/>' +
		`<sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets>` +
		"</workbook>"
	);
}

/**
 * Style indices: 0 General, 1 Text (`@`), 2 Number, 3 Currency BRL, 4 Date (`dd/mm/yyyy`), 5 Header.
 */
export function buildStylesXml() {
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		'<numFmts count="3">' +
		'<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
		'<numFmt numFmtId="165" formatCode="&quot;R$ &quot;#,##0.00;&quot;R$ &quot;-#,##0.00"/>' +
		'<numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>' +
		"</numFmts>" +
		'<fonts count="2">' +
		'<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
		'<font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/><family val="2"/></font>' +
		"</fonts>" +
		'<fills count="3">' +
		'<fill><patternFill patternType="none"/></fill>' +
		'<fill><patternFill patternType="gray125"/></fill>' +
		'<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>' +
		"</fills>" +
		'<borders count="2">' +
		"<border><left/><right/><top/><bottom/><diagonal/></border>" +
		'<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>' +
		"</borders>" +
		'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
		'<cellXfs count="6">' +
		'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
		'<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
		'<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
		'<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
		'<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
		'<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
		"</cellXfs>" +
		'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
		"</styleSheet>"
	);
}

export function buildColsXml(widths) {
	let xml = "<cols>";
	for (let i = 0; i < widths.length; i++) {
		const colNum = i + 1;
		const clamped = Math.min(
			EXCEL_LIMITS.MAX_COL_WIDTH,
			Math.max(EXCEL_LIMITS.MIN_COL_WIDTH, widths[i]),
		);
		xml += `<col min="${colNum}" max="${colNum}" width="${clamped.toFixed(2)}" customWidth="1"/>`;
	}
	return `${xml}</cols>`;
}
