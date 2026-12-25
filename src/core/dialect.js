/**
 * BOM stripping, Excel `sep=<char>` directive parsing, comment & structural ERP
 * preamble isolation, PapaParse >= 5.7.2 parsing wrapper, and linear-time
 * duplicate-header disambiguation.
 */
import Papa from "papaparse";
import {
	CANDIDATE_DELIMITERS,
	classifyScalarToken,
	scoreDelimiterCandidates,
} from "./dialect_scoring.js";

export { CANDIDATE_DELIMITERS, scoreDelimiterCandidates };

const SEP_DIRECTIVE_RE = /^sep=([\x20-\x7e])[ \t]*(?:\r\n|\r|\n|$)/i;
const LEADING_COMMENT_RE = /^[ \t]*#/;

export function stripLeadingBom(text) {
	if (!text) return "";
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parses and strips Microsoft Excel's leading `sep=<single_ascii_char>` directive
 * after BOM removal.
 */
export function extractSepDirective(text) {
	const withoutBom = stripLeadingBom(text);
	const match = withoutBom.match(SEP_DIRECTIVE_RE);
	if (!match) {
		return {
			sepDirective: null,
			remainingText: withoutBom,
			rawDirectiveLine: null,
		};
	}
	return {
		sepDirective: match[1],
		remainingText: withoutBom.slice(match[0].length),
		rawDirectiveLine: match[0].replace(/(?:\r\n|\r|\n)$/, ""),
	};
}

function readNextLineBounds(text, pos) {
	const lineEnd = text.indexOf("\n", pos);
	const crEnd = text.indexOf("\r", pos);
	if (crEnd !== -1 && (lineEnd === -1 || crEnd < lineEnd)) {
		return {
			line: text.slice(pos, crEnd),
			nextPos: crEnd + (text.charAt(crEnd + 1) === "\n" ? 2 : 1),
		};
	}
	if (lineEnd !== -1) {
		return { line: text.slice(pos, lineEnd), nextPos: lineEnd + 1 };
	}
	return { line: text.slice(pos), nextPos: text.length };
}

/**
 * Isolates leading `#` comment lines without modifying interior blank lines or whitespace.
 */
export function isolateCommentPreamble(text) {
	const commentLines = [];
	let pos = 0;
	while (pos < text.length) {
		const { line, nextPos } = readNextLineBounds(text, pos);
		if (!LEADING_COMMENT_RE.test(line)) break;
		commentLines.push(line);
		pos = nextPos;
	}
	return {
		commentLines,
		commentCount: commentLines.length,
		remainingText: pos > 0 ? text.slice(pos) : text,
	};
}

const DEFAULT_MAX_SAMPLE_CHARS = 256 * 1024;
const DELIM_BOUNDARY_SET = new Set([";", ",", "\t", "|"]);

function isSampleFieldStart(cur) {
	if (cur.length === 0) return true;
	return DELIM_BOUNDARY_SET.has(cur.charAt(cur.length - 1));
}

function advanceSampleQuote(text, i, cur, inQuotes) {
	if (inQuotes && text.charAt(i + 1) === '"') {
		return { cur: `${cur}""`, inQuotes, nextIndex: i + 1 };
	}
	const toggle = inQuotes || isSampleFieldStart(cur);
	return {
		cur: `${cur}"`,
		inQuotes: toggle ? !inQuotes : inQuotes,
		nextIndex: i,
	};
}

/**
 * Splits a bounded text prefix into raw logical records without absorbing
 * the file tail on unescaped mid-field quotes (e.g. `TV 50"`).
 */
export function extractSampleRecords(
	text,
	maxLines = 40,
	maxTotalChars = DEFAULT_MAX_SAMPLE_CHARS,
) {
	const records = [];
	const limit = Math.min(text.length, Math.max(1, maxTotalChars));
	let cur = "";
	let inQuotes = false;
	for (let i = 0; i < limit; i++) {
		const ch = text.charAt(i);
		if (ch === '"') {
			const step = advanceSampleQuote(text, i, cur, inQuotes);
			cur = step.cur;
			inQuotes = step.inQuotes;
			i = step.nextIndex;
			continue;
		}
		if ((ch === "\n" || ch === "\r") && !inQuotes) {
			if (ch === "\r" && text.charAt(i + 1) === "\n") i++;
			records.push(cur);
			cur = "";
			if (records.length >= maxLines) break;
			continue;
		}
		cur += ch;
	}
	if (records.length < maxLines && cur.length > 0) records.push(cur);
	return records;
}

/**
 * Parses full delimited text via PapaParse >= 5.7.2 without trimming cells
 * or silently dropping interior blank lines.
 */
export function parseDelimitedText(text, delimiter) {
	const result = Papa.parse(text, {
		delimiter,
		header: false,
		skipEmptyLines: false,
		fastMode: false,
	});
	const rows = result.data;
	const hasTrailingNewline =
		text.length > 0 && (text.endsWith("\n") || text.endsWith("\r"));
	if (
		hasTrailingNewline &&
		rows.length > 0 &&
		rows[rows.length - 1].length === 1 &&
		rows[rows.length - 1][0] === ""
	) {
		rows.pop();
	}
	return { rows, errors: result.errors || [], meta: result.meta || {} };
}

/**
 * Linear-time duplicate-header disambiguation using a Map (`Nome`, `Nome_2`, `Nome_3`).
 */
export function disambiguateDuplicateHeaders(rawHeaders) {
	const seen = new Map();
	const headers = [];
	const renamedHeaders = [];
	for (let i = 0; i < rawHeaders.length; i++) {
		const base = rawHeaders[i];
		const count = seen.get(base) || 0;
		if (count === 0) {
			seen.set(base, 1);
			headers.push(base);
			continue;
		}
		let nextIdx = count + 1;
		let candidate = `${base}_${nextIdx}`;
		while (seen.has(candidate)) {
			nextIdx++;
			candidate = `${base}_${nextIdx}`;
		}
		seen.set(base, nextIdx);
		seen.set(candidate, 1);
		headers.push(candidate);
		renamedHeaders.push({ index: i, original: base, renamed: candidate });
	}
	return { headers, renamedHeaders };
}

function isRowAllTextOnly(row) {
	let nonEmpty = 0;
	for (let i = 0; i < row.length; i++) {
		const v = row[i];
		if (v === undefined || String(v).trim() === "") continue;
		nonEmpty++;
		if (classifyScalarToken(String(v)) !== "text") return false;
	}
	return nonEmpty >= 2;
}

const TYPED_DATA_KINDS = new Set(["number", "date", "id", "sci", "phone"]);

function hasTypedDataValues(row) {
	for (let i = 0; i < row.length; i++) {
		const v = row[i];
		if (v === undefined || String(v).trim() === "") continue;
		if (TYPED_DATA_KINDS.has(classifyScalarToken(String(v)))) return true;
	}
	return false;
}

function findModalNonEmptyCount(nonEmptyCounts) {
	const freq = new Map();
	let maxF = 0;
	let modalNonEmpty = nonEmptyCounts[0] || 1;
	const limit = Math.min(nonEmptyCounts.length, 30);
	for (let i = 0; i < limit; i++) {
		const c = nonEmptyCounts[i];
		if (c <= 0) continue;
		const next = (freq.get(c) || 0) + 1;
		freq.set(c, next);
		if (next >= maxF) {
			maxF = next;
			modalNonEmpty = c;
		}
	}
	return modalNonEmpty;
}

/**
 * Detects the 1-based header row index past leading ERP metadata banners while
 * flagging 1-row preamble ambiguity.
 */
export function detectHeaderRowIndex(parsedRows) {
	if (parsedRows.length <= 1) {
		return { headerRow: 1, isOneRowPreambleAmbiguity: false };
	}
	const nonEmptyCounts = parsedRows.map((row) =>
		row.reduce(
			(acc, cell) =>
				cell !== undefined && String(cell).trim().length > 0 ? acc + 1 : acc,
			0,
		),
	);
	const modalNonEmpty = findModalNonEmptyCount(nonEmptyCounts);
	if (modalNonEmpty <= 2) {
		return { headerRow: 1, isOneRowPreambleAmbiguity: false };
	}
	const minHeaderCells = Math.max(3, Math.ceil(modalNonEmpty * 0.65));
	const checkMax = Math.min(parsedRows.length - 1, 12);
	let headerRow = 1;
	for (let r = 0; r < checkMax; r++) {
		if (nonEmptyCounts[r] >= minHeaderCells) {
			headerRow = r + 1;
			break;
		}
	}
	const isOneRowPreambleAmbiguity =
		headerRow === 2 &&
		nonEmptyCounts[0] >= 2 &&
		isRowAllTextOnly(parsedRows[0]) &&
		hasTypedDataValues(parsedRows[1]);

	return { headerRow, isOneRowPreambleAmbiguity };
}
