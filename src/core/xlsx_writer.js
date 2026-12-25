/**
 * Streaming OOXML (.xlsx) writer directly atop fflate@0.8.4 (Zip + ZipDeflate).
 * Strictly avoids AsyncZipDeflate so browser execution under CSP `worker-src 'self'`
 * never attempts to spawn `blob:` workers.
 */
import { Zip, ZipDeflate, strToU8 } from "fflate";
import {
	excelColLetters,
	hasRawFormulaPrefix,
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	parseBrNumber,
	parseDateToken,
} from "./identifiers.js";
import {
	buildColsXml,
	buildContentTypesXml,
	buildRootRelsXml,
	buildSafeXlsxFilename,
	buildStylesXml,
	buildWorkbookRelsXml,
	buildWorkbookXml,
	datePartsToExcelSerial,
	EXCEL_LIMITS,
	ExcelBoundError,
	escapeXString,
	validateCellTextBounds,
	validateSheetBounds,
} from "./ooxml_parts.js";

export {
	buildSafeXlsxFilename,
	datePartsToExcelSerial,
	EXCEL_LIMITS,
	ExcelBoundError,
	escapeXString,
};

const FLUSH_CHUNK_CHARS = 65_536;

/**
 * Aligns Central Directory Header GPBF bit 3 (0x08, data descriptor) with the
 * Local File Headers written by fflate@0.8.4 `Zip`. `fflate`'s `wzh()` sets
 * bit 3 on LFHs (`c < 0`) but clears it on CDHs (`c >= 0`), which causes strict
 * readers such as LibreOffice 26.2.7.3 to reject the workbook.
 */
function alignCentralDirectoryDataDescriptorFlags(buf) {
	let pos = 0;
	const len = buf.length;
	while (pos + 46 <= len) {
		if (
			buf[pos] !== 0x50 ||
			buf[pos + 1] !== 0x4b ||
			buf[pos + 2] !== 0x01 ||
			buf[pos + 3] !== 0x02
		) {
			break;
		}
		buf[pos + 8] |= 0x08;
		const fnLen = buf[pos + 28] | (buf[pos + 29] << 8);
		const extraLen = buf[pos + 30] | (buf[pos + 31] << 8);
		const commentLen = buf[pos + 32] | (buf[pos + 33] << 8);
		pos += 46 + fnLen + extraLen + commentLen;
	}
}

function emitInlineStringCell(ref, styleIdx, rawText) {
	return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXString(rawText)}</t></is></c>`;
}

function emitNumericCell(ref, styleIdx, num) {
	return `<c r="${ref}" s="${styleIdx}"><v>${String(num)}</v></c>`;
}

function resolveColumnLayout(columns, sampleRows) {
	const widths = new Array(columns.length);
	const hasCurrency = new Array(columns.length).fill(false);
	const limit = Math.min(sampleRows.length, 200);
	for (let c = 0; c < columns.length; c++) {
		let maxLen = String(columns[c].name || "").length + 4;
		const isNum = columns[c].effectiveType === "number";
		for (let r = 0; r < limit; r++) {
			const v = sampleRows[r]?.[c];
			if (!v) continue;
			if (isNum && typeof v === "string" && /R\$/i.test(v))
				hasCurrency[c] = true;
			const len = String(v).length + 2;
			if (len > maxLen) maxLen = len;
		}
		widths[c] = Math.min(
			EXCEL_LIMITS.MAX_COL_WIDTH,
			Math.max(EXCEL_LIMITS.MIN_COL_WIDTH, maxLen * 1.1),
		);
	}
	return { widths, hasCurrency };
}

function serializeTextCell(rawCell, ref, excelRowNum, colLetter, mode) {
	const shouldPrefixTab =
		mode === "csv_tab_prefix" &&
		(isFormulaPrefixRisk(rawCell) || hasRawFormulaPrefix(rawCell)) &&
		!rawCell.startsWith("\t");
	const emitText = shouldPrefixTab ? `\t${rawCell}` : rawCell;
	validateCellTextBounds(emitText, excelRowNum, colLetter);
	return emitInlineStringCell(ref, 1, emitText);
}

function serializeDateCell(trimmed, col, ref, ctx) {
	const skipAmbig =
		col.hasAmbiguousDates &&
		col.overrideRule !== "date" &&
		ctx.dateOrder === "text-safe";
	if (skipAmbig) return null;
	const parsed = parseDateToken(trimmed, ctx.effectiveDateOrder);
	if (!parsed || !parsed.isValid || parsed.pre1900) return null;
	const serial = datePartsToExcelSerial(parsed.year, parsed.month, parsed.day);
	return serial !== null ? emitNumericCell(ref, 4, serial) : null;
}

function serializeDataCell(rawCell, col, ref, excelRowNum, colLetter, ctx) {
	const trimmed = rawCell.trim();
	if (isLikelyTruncatedSci(trimmed)) {
		validateCellTextBounds(rawCell, excelRowNum, colLetter);
		return emitInlineStringCell(ref, 1, rawCell);
	}
	if (col.effectiveType === "number") {
		const num = parseBrNumber(trimmed);
		if (num !== null) return emitNumericCell(ref, ctx.hasCurrency ? 3 : 2, num);
	} else if (col.effectiveType === "date") {
		const dateXml = serializeDateCell(trimmed, col, ref, ctx);
		if (dateXml) return dateXml;
	}
	return serializeTextCell(
		rawCell,
		ref,
		excelRowNum,
		colLetter,
		ctx.formulaHygieneMode,
	);
}

function serializeRowXml(
	row,
	columns,
	colLetters,
	excelRowNum,
	hasCurrency,
	opts,
) {
	let xml = `<row r="${excelRowNum}">`;
	for (let c = 0; c < columns.length; c++) {
		const raw = row[c] === undefined || row[c] === null ? "" : String(row[c]);
		if (raw === "") continue;
		const ref = `${colLetters[c]}${excelRowNum}`;
		xml += serializeDataCell(raw, columns[c], ref, excelRowNum, colLetters[c], {
			...opts,
			hasCurrency: hasCurrency[c],
		});
	}
	return `${xml}</row>`;
}

function serializeHeaderXml(columns, colLetters) {
	let xml = '<row r="1">';
	for (let c = 0; c < columns.length; c++) {
		const hText = String(columns[c].name ?? "");
		validateCellTextBounds(hText, 1, colLetters[c]);
		xml += emitInlineStringCell(`${colLetters[c]}1`, 5, hText);
	}
	return `${xml}</row>`;
}

function buildWorksheetPrefix(dimRef, includeHeader, widths) {
	const pane = includeHeader
		? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
		: "";
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		`<dimension ref="${dimRef}"/>` +
		`<sheetViews><sheetView tabSelected="1" workbookViewId="0">${pane}</sheetView></sheetViews>` +
		'<sheetFormatPr defaultRowHeight="15"/>' +
		buildColsXml(widths) +
		"<sheetData>"
	);
}

function addStaticPackageParts(zip, compressionLevel, sheetName, checkError) {
	const parts = [
		["[Content_Types].xml", buildContentTypesXml()],
		["_rels/.rels", buildRootRelsXml()],
		["xl/_rels/workbook.xml.rels", buildWorkbookRelsXml()],
		["xl/workbook.xml", buildWorkbookXml(sheetName)],
		["xl/styles.xml", buildStylesXml()],
	];
	for (const [path, xmlText] of parts) {
		const entry = new ZipDeflate(path, { level: compressionLevel });
		zip.add(entry);
		entry.push(strToU8(xmlText), true);
		checkError();
	}
}

/**
 * Streams a type-locked `.xlsx` workbook via fflate `Zip` + `ZipDeflate`.
 */
export function writeXlsxStream({
	columns,
	rows,
	rowCount,
	sheetName = "Dados Corrigidos",
	dateOrder = "text-safe",
	formulaHygieneMode = "xlsx_type_locked",
	includeHeader = true,
	widthSampleRows,
	compressionLevel = 6,
	onChunk,
	onProgress,
}) {
	const colCount = columns.length;
	validateSheetBounds(colCount, rowCount, includeHeader);
	const colLetters = columns.map((_, c) => excelColLetters(c));
	const sampleForWidth =
		widthSampleRows || (Array.isArray(rows) ? rows.slice(0, 200) : []);
	const { widths, hasCurrency } = resolveColumnLayout(columns, sampleForWidth);

	let zipError = null;
	let totalZipBytes = 0;
	const checkError = () => {
		if (zipError) throw zipError;
	};
	const zip = new Zip((err, chunk, final) => {
		if (err) {
			zipError = err;
			return;
		}
		if (!chunk || chunk.length === 0) return;
		if (final) alignCentralDirectoryDataDescriptorFlags(chunk);
		totalZipBytes += chunk.length;
		onChunk(chunk);
	});

	addStaticPackageParts(zip, compressionLevel, sheetName, checkError);
	const sheetEntry = new ZipDeflate("xl/worksheets/sheet1.xml", {
		level: compressionLevel,
	});
	zip.add(sheetEntry);

	const dimRef = `A1:${colLetters[colCount - 1] || "A"}${Math.max(1, rowCount + (includeHeader ? 1 : 0))}`;
	let buf = buildWorksheetPrefix(dimRef, includeHeader, widths);
	let excelRowNum = 1;
	if (includeHeader) {
		buf += serializeHeaderXml(columns, colLetters);
		excelRowNum++;
	}

	const rowOpts = {
		dateOrder,
		effectiveDateOrder: dateOrder === "mdy" ? "mdy" : "dmy",
		formulaHygieneMode,
	};
	let rowsWritten = 0;
	for (const row of rows) {
		buf += serializeRowXml(
			row,
			columns,
			colLetters,
			excelRowNum,
			hasCurrency,
			rowOpts,
		);
		excelRowNum++;
		rowsWritten++;
		if (buf.length >= FLUSH_CHUNK_CHARS) {
			sheetEntry.push(strToU8(buf), false);
			buf = "";
			checkError();
		}
		if (onProgress && rowsWritten % 5000 === 0)
			onProgress({ rowsWritten, totalRows: rowCount });
	}

	buf += `</sheetData>${includeHeader && colCount > 0 ? `<autoFilter ref="${dimRef}"/>` : ""}</worksheet>`;
	sheetEntry.push(strToU8(buf), true);
	checkError();
	zip.end();
	checkError();
	if (onProgress) onProgress({ rowsWritten, totalRows: rowCount });

	return { totalZipBytes, rowsWritten, columnsWritten: colCount };
}

/**
 * Convenience wrapper collecting streamed ZIP chunks into a single `Uint8Array`.
 */
export function buildXlsxBytes(options) {
	const chunks = [];
	const stats = writeXlsxStream({
		...options,
		onChunk: (chunk) => chunks.push(chunk),
	});
	const bytes = new Uint8Array(stats.totalZipBytes);
	let offset = 0;
	for (let i = 0; i < chunks.length; i++) {
		bytes.set(chunks[i], offset);
		offset += chunks[i].length;
	}
	return { bytes, ...stats };
}
