/**
 * Clean-room csv-nose-grade delimiter scoring combining table uniformity (tau_0,
 * tau_1), per-column type homogeneity, quote-boundary adjacency, DquoteStats
 * trapped-delimiter demotion, normal_form fast check, and small-sample penalties.
 */
import Papa from "papaparse";
import {
	isLikelyTruncatedSci,
	isPhoneLike,
	parseBrNumber,
	parseDateToken,
	validateCep,
	validateCnpj,
	validateCpf,
	validateDfeKey,
} from "./identifiers.js";

export const CANDIDATE_DELIMITERS = [";", ",", "\t", "|"];

export function classifyScalarToken(val) {
	const t = val.trim();
	if (!t) return "empty";
	if (isLikelyTruncatedSci(t)) return "sci";
	if (validateDfeKey(t).matchesSchema) return "id";
	if (validateCnpj(t, 2).matchesSchema) return "id";
	if (validateCpf(t).matchesSchema) return "id";
	if (validateCep(t).matchesSchema) return "id";
	if (parseDateToken(t, "dmy")) return "date";
	if (isPhoneLike(t)) return "phone";
	if (parseBrNumber(t) !== null) return "number";
	return "text";
}

function handleQuoteChar(line, i, delimiter, inQuotes, acc) {
	acc.totalQuotes++;
	const prev = i > 0 ? line.charAt(i - 1) : "";
	const next = i + 1 < line.length ? line.charAt(i + 1) : "";
	if (!inQuotes && (i === 0 || prev === delimiter)) acc.quoteBoundaryHits++;
	if (inQuotes && (next === "" || next === delimiter)) acc.quoteBoundaryHits++;
	if (inQuotes && next === '"') {
		return { nextInQuotes: inQuotes, skipNext: true };
	}
	return { nextInQuotes: !inQuotes, skipNext: false };
}

function scanLineDquoteStats(line, delimiter, acc) {
	let inQuotes = false;
	acc.totalChars += line.length;
	for (let i = 0; i < line.length; i++) {
		const ch = line.charAt(i);
		if (ch === '"') {
			const res = handleQuoteChar(line, i, delimiter, inQuotes, acc);
			inQuotes = res.nextInQuotes;
			if (res.skipNext) i++;
			continue;
		}
		if (ch !== delimiter) continue;
		if (inQuotes) acc.insideQuoted++;
		else acc.outsideQuoted++;
	}
}

function computeDquoteStats(sampleLines, delimiter) {
	const acc = {
		insideQuoted: 0,
		outsideQuoted: 0,
		quoteBoundaryHits: 0,
		totalQuotes: 0,
		totalChars: 0,
	};
	for (let r = 0; r < sampleLines.length; r++) {
		scanLineDquoteStats(sampleLines[r], delimiter, acc);
	}
	const totalDelim = acc.insideQuoted + acc.outsideQuoted;
	return {
		insideQuoted: acc.insideQuoted,
		outsideQuoted: acc.outsideQuoted,
		trappedRatio: totalDelim > 0 ? acc.insideQuoted / totalDelim : 1,
		quoteDensity: acc.totalChars > 0 ? acc.totalQuotes / acc.totalChars : 0,
		boundaryRatio:
			acc.totalQuotes > 0 ? acc.quoteBoundaryHits / acc.totalQuotes : 1,
	};
}

function computeColumnModalShare(dataRows, colIdx) {
	const freq = new Map();
	let nonEmpty = 0;
	for (let r = 0; r < dataRows.length; r++) {
		const cell = dataRows[r][colIdx];
		if (cell === undefined) continue;
		const kind = classifyScalarToken(cell);
		if (kind === "empty") continue;
		nonEmpty++;
		freq.set(kind, (freq.get(kind) || 0) + 1);
	}
	if (nonEmpty === 0) return null;
	let bestFreq = 0;
	for (const v of freq.values()) {
		if (v > bestFreq) bestFreq = v;
	}
	return bestFreq / nonEmpty;
}

function computeColumnTypeHomogeneity(rows, colCount) {
	if (rows.length <= 1 || colCount <= 1) return 0;
	const dataRows = rows.length >= 3 ? rows.slice(1) : rows;
	let sumShare = 0;
	let activeCols = 0;
	for (let c = 0; c < colCount; c++) {
		const share = computeColumnModalShare(dataRows, c);
		if (share === null) continue;
		sumShare += share;
		activeCols++;
	}
	return activeCols > 0 ? sumShare / activeCols : 0;
}

function computeWidthStats(counts) {
	const freq = new Map();
	let rowsWithMulti = 0;
	let sum = 0;
	let minC = Infinity;
	let maxC = -Infinity;
	let transitions = 0;
	for (let i = 0; i < counts.length; i++) {
		const c = counts[i];
		sum += c;
		if (c > 1) rowsWithMulti++;
		if (c < minC) minC = c;
		if (c > maxC) maxC = c;
		if (i > 0 && c !== counts[i - 1]) transitions++;
		freq.set(c, (freq.get(c) || 0) + 1);
	}
	let modalCols = 1;
	let modalFreq = 0;
	for (const [colCnt, f] of freq.entries()) {
		if (colCnt > 1 && f > modalFreq) {
			modalFreq = f;
			modalCols = colCnt;
		}
	}
	const mean = sum / counts.length;
	let variance = 0;
	for (let i = 0; i < counts.length; i++) {
		const d = counts[i] - mean;
		variance += d * d;
	}
	const stdDev = Math.sqrt(variance / counts.length);
	return {
		rowsWithMulti,
		modalCols,
		modalFreq,
		minC,
		maxC,
		transitions,
		stdDev,
	};
}

function applyGammaPenalties(
	baseGamma,
	trappedRatio,
	rowCount,
	parseErrorCount,
) {
	let gamma = baseGamma;
	if (trappedRatio >= 0.8) gamma *= 0.25;
	else if (trappedRatio >= 0.5) gamma *= 0.65;
	if (rowCount < 3) gamma *= 0.8;
	else if (rowCount < 5) gamma *= 0.9;
	if (parseErrorCount > 0) gamma *= 0.92;
	return gamma;
}

function emptyScore(delim, modalFreq, parseErrorCount) {
	return {
		delim,
		gamma: 0,
		tau0: 0,
		tau1: 0,
		typeHomogeneity: 0,
		quoteBoundaryScore: 0,
		trappedRatio: 1,
		normalForm: false,
		modalCols: 1,
		modalFreq,
		rowsWithMulti: 0,
		parseErrorCount,
	};
}

function scoreSingleDelimiter(delim, sampleText, nonEmptyLines, rowCount) {
	const parsed = Papa.parse(sampleText, {
		delimiter: delim,
		header: false,
		skipEmptyLines: false,
		fastMode: false,
	});
	const rows = parsed.data.filter(
		(row) => !(row.length === 1 && row[0] === ""),
	);
	const counts = rows.map((row) => row.length);
	if (counts.length === 0) return emptyScore(delim, 0, parsed.errors.length);

	const w = computeWidthStats(counts);
	if (w.rowsWithMulti === 0)
		return emptyScore(delim, counts.length, parsed.errors.length);

	const tau0 = 1 / (1 + 2 * w.stdDev);
	const modalFraction = w.modalFreq / counts.length;
	const rangeScore = w.maxC > 0 ? 1 / (1 + (w.maxC - w.minC)) : 0;
	const transitionScore =
		counts.length > 1 ? 1 - w.transitions / (counts.length - 1) : 1;
	const tau1 = 0.4 * modalFraction + 0.3 * rangeScore + 0.3 * transitionScore;

	const modalRows = rows.filter((r) => r.length === w.modalCols);
	const typeHomogeneity = computeColumnTypeHomogeneity(modalRows, w.modalCols);
	const dquote = computeDquoteStats(nonEmptyLines, delim);
	const quoteBoundaryScore =
		dquote.quoteDensity > 0.005 ? dquote.boundaryRatio : 1;

	const rawGamma =
		0.5 * tau1 + 0.3 * typeHomogeneity + 0.1 * tau0 + 0.1 * quoteBoundaryScore;
	const gamma = applyGammaPenalties(
		rawGamma,
		dquote.trappedRatio,
		rowCount,
		parsed.errors.length,
	);
	const normalForm =
		w.modalCols >= 2 &&
		modalFraction === 1 &&
		parsed.errors.length === 0 &&
		dquote.outsideQuoted > 0;

	return {
		delim,
		gamma: Number(gamma.toFixed(6)),
		tau0: Number(tau0.toFixed(6)),
		tau1: Number(tau1.toFixed(6)),
		typeHomogeneity: Number(typeHomogeneity.toFixed(6)),
		quoteBoundaryScore: Number(quoteBoundaryScore.toFixed(6)),
		trappedRatio: Number(dquote.trappedRatio.toFixed(6)),
		normalForm,
		modalCols: w.modalCols,
		modalFreq: w.modalFreq,
		rowsWithMulti: w.rowsWithMulti,
		parseErrorCount: parsed.errors.length,
	};
}

/**
 * Scores candidate delimiters and flags close ties or strong runner-up splits.
 */
export function scoreDelimiterCandidates(
	sampleLines,
	candidates = CANDIDATE_DELIMITERS,
	options = {},
) {
	const tieRatioThreshold = options.tieRatioThreshold ?? 0.95;
	const nonEmptyLines = sampleLines.filter((ln) => ln.length > 0).slice(0, 30);
	const rowCount = nonEmptyLines.length;
	const sampleText = nonEmptyLines.join("\n");

	const scores = candidates.map((delim) =>
		scoreSingleDelimiter(delim, sampleText, nonEmptyLines, rowCount),
	);
	scores.sort((a, b) =>
		b.gamma !== a.gamma ? b.gamma - a.gamma : b.modalCols - a.modalCols,
	);

	const best = scores[0];
	const second = scores[1];
	const hasWinner = Boolean(best && best.rowsWithMulti > 0);
	const detected = hasWinner ? best.delim : ";";
	const gammaRatio =
		hasWinner && second && second.gamma > 0
			? Number((second.gamma / best.gamma).toFixed(6))
			: 0;

	const runnerUpStrongSplit =
		hasWinner &&
		Boolean(second) &&
		second.rowsWithMulti >= Math.ceil(rowCount * 0.7) &&
		second.modalCols >= 3;

	const isAmbiguousTie =
		hasWinner &&
		Boolean(second && second.rowsWithMulti > 0) &&
		(gammaRatio > tieRatioThreshold || runnerUpStrongSplit);

	return {
		detected,
		isAmbiguousTie,
		runnerUp: isAmbiguousTie ? second.delim : null,
		gammaRatio,
		bestGamma: best ? best.gamma : 0,
		runnerUpGamma: second ? second.gamma : 0,
		lowRowCountSample: rowCount < 5,
		normalFormMatched: Boolean(best && best.normalForm && !isAmbiguousTie),
		scores,
	};
}
