/**
 * Unified spreadsheet repair & diagnosis pipeline coordinating byte decoding,
 * mojibake reversal, `sep=`/preamble extraction, dialect scoring, PapaParse
 * parsing, conservative Brazilian identifier classification, fail-honest
 * diagnostics, comparison cards, and type-locked `.xlsx` export.
 */
import { classifyColumn, getColumnPillMeta } from "./column_classifier.js";
import { buildComparisonCards } from "./compare_cards.js";
import {
	buildDiagnostics,
	resolveFormulaHygieneMode,
	simulateExcelBrokenCell,
} from "./diagnostics.js";
import {
	detectHeaderRowIndex,
	disambiguateDuplicateHeaders,
	extractSampleRecords,
	extractSepDirective,
	isolateCommentPreamble,
	parseDelimitedText,
	scoreDelimiterCandidates,
} from "./dialect.js";
import {
	countMojibakePairs,
	decodeBytesStreaming,
	findSampleMojibakePair,
	inspectBinaryOrEmpty,
	repairMojibakeText,
	resolveMojibakeMode,
} from "./encoding.js";
import { excelColLetters } from "./identifiers.js";
import {
	buildSafeXlsxFilename,
	buildXlsxBytes,
	writeXlsxStream,
} from "./xlsx_writer.js";

export {
	buildComparisonCards,
	buildSafeXlsxFilename,
	buildXlsxBytes,
	resolveFormulaHygieneMode,
	simulateExcelBrokenCell,
	writeXlsxStream,
};

export const DEFAULT_OVERRIDES = Object.freeze({
	delimiter: "auto",
	encoding: "auto",
	repairDoubleAccents: true,
	mojibakeRepairMode: null,
	headerRow: "auto",
	noHeader: false,
	dateOrder: "text-safe",
	formulaProtection: true,
	formulaHygieneMode: null,
	cnpjVersion: 2,
	stripSepDirective: true,
	colTypes: {},
	previewRowLimit: 200,
});

function mergeOverrides(overrides) {
	return {
		...DEFAULT_OVERRIDES,
		...(overrides || {}),
		colTypes: { ...((overrides && overrides.colTypes) || {}) },
	};
}

function isBlankRow(row) {
	for (let i = 0; i < row.length; i++) {
		if (row[i] !== undefined && String(row[i]).trim() !== "") return false;
	}
	return true;
}

function safeDecodeInput(bytes, fileName, encoding) {
	const binaryErr = inspectBinaryOrEmpty(bytes, fileName);
	if (binaryErr) return { ok: false, error: binaryErr };

	let decoded;
	try {
		decoded = decodeBytesStreaming(bytes, encoding);
	} catch (err) {
		if (err?.code === "UNSUPPORTED_UTF32") {
			return {
				ok: false,
				error: {
					code: "UNSUPPORTED_UTF32",
					title: "Codificação UTF-32 não suportada pelo navegador",
					message: `O arquivo "${fileName}" usa UTF-32. Exporte novamente como UTF-8, Windows-1252 ou UTF-16.`,
				},
			};
		}
		return {
			ok: false,
			error: {
				code: "DECODE_FAILED",
				title: "Não foi possível ler o texto do arquivo",
				message: `Falha ao decodificar "${fileName}": ${err?.message || "erro desconhecido"}.`,
			},
		};
	}
	if (
		!decoded.text ||
		decoded.text.replace(/^\uFEFF/, "").trim().length === 0
	) {
		return {
			ok: false,
			error: {
				code: "BLANK_CONTENT",
				title: "Planilha sem linhas de dados",
				message: `O arquivo "${fileName}" contém apenas espaços em branco. Verifique a exportação no sistema de origem.`,
			},
		};
	}
	return { ok: true, decoded };
}

function computeMaxCols(rows, headerRow) {
	let maxCols = 1;
	for (let r = headerRow - 1; r < rows.length; r++) {
		if (rows[r].length > maxCols) maxCols = rows[r].length;
	}
	return maxCols;
}

function buildHeaderArrays(
	allParsedRows,
	parsedRawPreview,
	effectiveHeaderRow,
	maxCols,
	noHeader,
) {
	const baseHeaders = [];
	const rawHeaders = [];
	if (noHeader) {
		for (let c = 0; c < maxCols; c++) {
			const lbl = `Coluna ${excelColLetters(c)}`;
			baseHeaders.push(lbl);
			rawHeaders.push(lbl);
		}
		return { baseHeaders, rawHeaders };
	}
	const hRow = allParsedRows[effectiveHeaderRow - 1] || [];
	const hRawRow = parsedRawPreview
		? parsedRawPreview[effectiveHeaderRow - 1] || []
		: hRow;
	for (let c = 0; c < maxCols; c++) {
		const hv = String(hRow[c] ?? "").trim();
		const hrv = String(hRawRow[c] ?? "").trim();
		baseHeaders.push(hv || `Coluna ${excelColLetters(c)}`);
		rawHeaders.push(hrv || `Coluna ${excelColLetters(c)}`);
	}
	return { baseHeaders, rawHeaders };
}

function normalizeDataRows(allParsedRows, startIdx, maxCols) {
	const dataRows = [];
	let blankRowsCount = 0;
	for (let dr = startIdx; dr < allParsedRows.length; dr++) {
		const rowArr = allParsedRows[dr] || [];
		if (isBlankRow(rowArr)) {
			blankRowsCount++;
			continue;
		}
		const normRow = new Array(maxCols);
		for (let cc = 0; cc < maxCols; cc++) {
			normRow[cc] = rowArr[cc] !== undefined ? String(rowArr[cc]) : "";
		}
		dataRows.push(normRow);
	}
	return { dataRows, blankRowsCount };
}

function collectMalformedQuoteRows(errors) {
	const set = new Set();
	for (let i = 0; i < errors.length; i++) {
		const e = errors[i];
		if (e.type === "Quotes" && Number.isInteger(e.row)) set.add(e.row);
	}
	return set.size;
}

function buildColumnsMetadata(headers, rawHeaders, renamedMap, dataRows, o) {
	const columns = [];
	const flags = {
		hasAmbiguousDates: false,
		hasPreTruncatedSci: false,
		hasAccountingNegatives: false,
		formulaRiskCellsCount: 0,
		lockedColumnsCount: 0,
	};
	for (let colIdx = 0; colIdx < headers.length; colIdx++) {
		const colVals = dataRows.map((row) => row[colIdx]);
		const info = classifyColumn(headers[colIdx], colVals, {
			cnpjVersion: o.cnpjVersion,
		});
		if (info.hasAmbiguousDates) flags.hasAmbiguousDates = true;
		if (info.hasSciTruncated) flags.hasPreTruncatedSci = true;
		if (info.hasAccountingNeg) flags.hasAccountingNegatives = true;
		flags.formulaRiskCellsCount += info.formulaRiskCount;

		const overrideRule = o.colTypes[colIdx] || "auto";
		const pillMeta = getColumnPillMeta(info, overrideRule, o.dateOrder);
		if (pillMeta.locked) flags.lockedColumnsCount++;

		columns.push({
			index: colIdx,
			letter: excelColLetters(colIdx),
			name: headers[colIdx],
			rawName: rawHeaders[colIdx],
			headerRepaired: headers[colIdx] !== rawHeaders[colIdx],
			renamedFrom: renamedMap.get(colIdx) || null,
			...info,
			overrideRule,
			pillLabel: pillMeta.label,
			isLocked: pillMeta.locked,
			effectiveType: pillMeta.effective,
		});
	}
	return { columns, flags };
}

/**
 * Full end-to-end analysis pipeline. Returns `{ ok: false, error }` or `{ ok: true, analysis }`.
 */
export function analyzeSpreadsheet(bytes, fileName, overrides) {
	const o = mergeOverrides(overrides);
	const decodedRes = safeDecodeInput(bytes, fileName, o.encoding);
	if (!decodedRes.ok) return decodedRes;

	const { decoded } = decodedRes;
	const mojibakeMode = resolveMojibakeMode(o);
	const doubleAccentCount = countMojibakePairs(decoded.text);
	const sampleAccentPair =
		doubleAccentCount > 0 ? findSampleMojibakePair(decoded.text) : null;
	const shouldApplyMojibake =
		mojibakeMode === "apply_high_precision" && doubleAccentCount > 0;
	const workingText = shouldApplyMojibake
		? repairMojibakeText(decoded.text)
		: decoded.text;

	const rawSepInfo = extractSepDirective(decoded.text);
	const workSepInfo = extractSepDirective(workingText);
	const rawAfterSep = o.stripSepDirective
		? rawSepInfo.remainingText
		: decoded.text.replace(/^\uFEFF/, "");
	const workAfterSep = o.stripSepDirective
		? workSepInfo.remainingText
		: workingText.replace(/^\uFEFF/, "");

	const rawComments = isolateCommentPreamble(rawAfterSep);
	const workComments = isolateCommentPreamble(workAfterSep);
	const previewLimit = Math.max(1, Number(o.previewRowLimit) || 200);
	const sampleLines = extractSampleRecords(workComments.remainingText, 40);
	const rawLinesUnrepaired = extractSampleRecords(
		rawComments.remainingText,
		Math.max(40, previewLimit + 64),
	);

	const delimInfo = scoreDelimiterCandidates(sampleLines);
	const sepChosen =
		o.stripSepDirective && workSepInfo.sepDirective
			? workSepInfo.sepDirective
			: null;
	const effectiveDelimiter =
		o.delimiter !== "auto" ? o.delimiter : sepChosen || delimInfo.detected;

	const parsedWorking = parseDelimitedText(
		workComments.remainingText,
		effectiveDelimiter,
	);
	const headerDetect = detectHeaderRowIndex(parsedWorking.rows);
	const maxHeaderRow = Math.max(1, parsedWorking.rows.length);
	const effectiveHeaderRow =
		o.headerRow === "auto"
			? headerDetect.headerRow
			: Math.min(Math.max(1, Number(o.headerRow) || 1), maxHeaderRow);
	const startIdx = o.noHeader ? effectiveHeaderRow - 1 : effectiveHeaderRow;
	const maxCols = computeMaxCols(parsedWorking.rows, effectiveHeaderRow);

	const parsedRawPreview = shouldApplyMojibake
		? parseDelimitedText(
				rawLinesUnrepaired
					.slice(0, effectiveHeaderRow + previewLimit)
					.join("\n"),
				effectiveDelimiter,
			).rows
		: null;
	const { baseHeaders, rawHeaders } = buildHeaderArrays(
		parsedWorking.rows,
		parsedRawPreview,
		effectiveHeaderRow,
		maxCols,
		o.noHeader,
	);
	const { headers, renamedHeaders } = disambiguateDuplicateHeaders(baseHeaders);
	const renamedMap = new Map(
		renamedHeaders.map((item) => [item.index, item.original]),
	);

	const { dataRows, blankRowsCount } = normalizeDataRows(
		parsedWorking.rows,
		startIdx,
		maxCols,
	);
	const previewRows = dataRows.slice(0, previewLimit);
	const rawPreviewRows = parsedRawPreview
		? normalizeDataRows(parsedRawPreview, startIdx, maxCols).dataRows.slice(
				0,
				previewLimit,
			)
		: previewRows;
	const beforePreviewRows = parseDelimitedText(
		rawLinesUnrepaired
			.slice(0, Math.min(rawLinesUnrepaired.length, 200))
			.join("\n"),
		";",
	).rows;
	const { columns, flags } = buildColumnsMetadata(
		headers,
		rawHeaders,
		renamedMap,
		dataRows,
		o,
	);

	const analysis = {
		fileName,
		fileSize: bytes.length,
		detectedEncoding: decoded.detectedEncoding,
		bomType: decoded.bomType,
		encodingFallbackApplied: decoded.fallbackApplied,
		encodingAssumptionNote: decoded.encodingAssumptionNote,
		sepDirective: workSepInfo.sepDirective,
		commentPreambleCount: workComments.commentCount,
		commentPreambleLines: workComments.commentLines.slice(0, 10),
		doubleAccentCount,
		mojibakeRepairMode: mojibakeMode,
		accentsWereRestored:
			shouldApplyMojibake || decoded.detectedEncoding === "Windows-1252",
		sampleAccentPair,
		delimInfo,
		effectiveDelimiter,
		autoHeaderRow: headerDetect.headerRow,
		effectiveHeaderRow,
		skippedRowsAbove: effectiveHeaderRow - 1,
		isOneRowPreambleAmbiguity:
			o.headerRow === "auto" && headerDetect.isOneRowPreambleAmbiguity,
		renamedHeaders,
		blankRowsCount,
		malformedQuoteRowsCount: collectMalformedQuoteRows(parsedWorking.errors),
		rawLinesUnrepaired,
		beforePreviewRows,
		columns,
		totalDataRows: dataRows.length,
		previewRows,
		rawPreviewRows,
		allRows: dataRows,
		...flags,
		suggestedOutFileName: buildSafeXlsxFilename(fileName),
	};

	analysis.diagnostics = buildDiagnostics(analysis, o, mojibakeMode);
	analysis.compareCards = buildComparisonCards(analysis, o);
	return { ok: true, analysis };
}

/**
 * Exports a completed analysis object directly into type-locked OOXML `.xlsx` bytes.
 */
export function exportAnalysisToXlsx(analysis, overrides, exportOpts = {}) {
	const o = mergeOverrides(overrides);
	return buildXlsxBytes({
		columns: analysis.columns,
		rows: analysis.allRows,
		rowCount: analysis.totalDataRows,
		sheetName: "Dados Corrigidos",
		dateOrder: o.dateOrder,
		formulaHygieneMode: resolveFormulaHygieneMode(o),
		includeHeader: true,
		widthSampleRows: analysis.previewRows,
		compressionLevel: exportOpts.compressionLevel ?? 6,
		onProgress: exportOpts.onProgress,
	});
}
