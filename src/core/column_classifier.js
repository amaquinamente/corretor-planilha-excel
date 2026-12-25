/**
 * Conservative column typing and UI protection pill metadata built atop
 * Brazilian identifier validators, date-ambiguity tracking, and mod-11 stats.
 */
import {
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	isPhoneLike,
	isScientificNotation,
	parseBrNumber,
	parseDateToken,
	RE_CEP_8,
	RE_CEP_MASKED,
	RE_LEADING_ZERO_INT,
	RE_LONG_INT,
	validateCnpj,
	validateCpf,
	validateDfeKey,
} from "./identifiers.js";

const CLASSIFY_SAMPLE_CAP = 200;

const LOCKED_AUTO_KIND_LABELS = {
	nfe: "Texto travado · Chave NF-e",
	cnpj: "Texto travado · CNPJ",
	cpf: "Texto travado · CPF",
	cep: "Texto travado · CEP",
	code: "Texto travado",
};

function createColumnStats() {
	return {
		nonEmptyCount: 0,
		sampled: 0,
		nfeCount: 0,
		nfeMod11Valid: 0,
		nfeB0310Notes: 0,
		cnpjCount: 0,
		cnpjMod11Valid: 0,
		cpfCount: 0,
		cpfMod11Valid: 0,
		cepCount: 0,
		codeCount: 0,
		currencyCount: 0,
		dateCount: 0,
		isoDateCount: 0,
		sciCount: 0,
		sciAnyCount: 0,
		pre1900DateCount: 0,
		hasDayOver12: false,
		hasMonthOver12: false,
		hasDiffDayMonthUnder12: false,
		formulaRiskCount: 0,
		hasAccountingNeg: false,
	};
}

function recordDateStats(dm, stats) {
	stats.dateCount++;
	if (dm.pre1900) stats.pre1900DateCount++;
	if (dm.kind === "iso") {
		stats.isoDateCount++;
		return;
	}
	if (dm.p1 > 12 && dm.p2 <= 12) stats.hasDayOver12 = true;
	else if (dm.p2 > 12 && dm.p1 <= 12) stats.hasMonthOver12 = true;
	else if (dm.p1 <= 12 && dm.p2 <= 12 && dm.p1 !== dm.p2)
		stats.hasDiffDayMonthUnder12 = true;
}

function recordIdStats(v, cnpjVersion, stats) {
	const dfe = validateDfeKey(v);
	if (dfe.matchesSchema) {
		stats.nfeCount++;
		if (dfe.isValid) stats.nfeMod11Valid++;
		if (dfe.b0310Note) stats.nfeB0310Notes++;
		return true;
	}
	const cnpj = validateCnpj(v, cnpjVersion);
	if (cnpj.matchesSchema) {
		stats.cnpjCount++;
		if (cnpj.isValid) stats.cnpjMod11Valid++;
		return true;
	}
	const cpf = validateCpf(v);
	if (cpf.matchesSchema) {
		stats.cpfCount++;
		if (cpf.isValid) stats.cpfMod11Valid++;
		return true;
	}
	return false;
}

function recordSampledToken(v, hLower, cnpjVersion, stats) {
	if (recordIdStats(v, cnpjVersion, stats)) return;
	const isCepCandidate =
		RE_CEP_MASKED.test(v) ||
		(RE_CEP_8.test(v) && (hLower.includes("cep") || v.startsWith("0")));
	if (isCepCandidate) {
		stats.cepCount++;
		return;
	}
	if (RE_LEADING_ZERO_INT.test(v) || RE_LONG_INT.test(v)) {
		stats.codeCount++;
		return;
	}
	const dm = parseDateToken(v, "dmy");
	if (dm) {
		recordDateStats(dm, stats);
		return;
	}
	if (
		parseBrNumber(v) !== null &&
		!RE_LEADING_ZERO_INT.test(v) &&
		!isPhoneLike(v)
	) {
		stats.currencyCount++;
	}
}

function resolveIdentifierAutoKind(stats, hLower, half) {
	const hasSci = stats.sciCount > 0;
	const isNfeHeader =
		hLower.includes("nf") || hLower.includes("dfe") || hLower.includes("chave");
	if (stats.nfeCount >= half || (hasSci && isNfeHeader)) {
		return {
			autoKind: "nfe",
			hasAmbiguousDates: false,
			mod11Stats:
				stats.nfeCount > 0
					? { kind: "nfe", valid: stats.nfeMod11Valid, total: stats.nfeCount }
					: null,
		};
	}
	if (stats.cnpjCount >= half || (hasSci && hLower.includes("cnpj"))) {
		return {
			autoKind: "cnpj",
			hasAmbiguousDates: false,
			mod11Stats:
				stats.cnpjCount > 0
					? {
							kind: "cnpj",
							valid: stats.cnpjMod11Valid,
							total: stats.cnpjCount,
						}
					: null,
		};
	}
	if (
		stats.cpfCount >= half ||
		(hLower.includes("cpf") && stats.cpfCount + stats.codeCount >= half)
	) {
		return {
			autoKind: "cpf",
			hasAmbiguousDates: false,
			mod11Stats:
				stats.cpfCount > 0
					? { kind: "cpf", valid: stats.cpfMod11Valid, total: stats.cpfCount }
					: null,
		};
	}
	if (
		stats.cepCount >= half ||
		(hLower.includes("cep") && stats.cepCount + stats.currencyCount >= half)
	) {
		return { autoKind: "cep", hasAmbiguousDates: false, mod11Stats: null };
	}
	return null;
}

function resolveAutoKind(stats, hLower, half) {
	const idKind = resolveIdentifierAutoKind(stats, hLower, half);
	if (idKind) return idKind;
	if (stats.codeCount >= half) {
		return { autoKind: "code", hasAmbiguousDates: false, mod11Stats: null };
	}
	if (stats.dateCount >= half) {
		const slashCount = stats.dateCount - stats.isoDateCount;
		const ambig =
			slashCount > 0 &&
			!stats.hasDayOver12 &&
			!stats.hasMonthOver12 &&
			stats.hasDiffDayMonthUnder12;
		return { autoKind: "date", hasAmbiguousDates: ambig, mod11Stats: null };
	}
	if (stats.currencyCount >= half) {
		return { autoKind: "currency", hasAmbiguousDates: false, mod11Stats: null };
	}
	return { autoKind: "text", hasAmbiguousDates: false, mod11Stats: null };
}

function recordGlobalCellFlags(raw, v, stats) {
	if (isFormulaPrefixRisk(raw)) stats.formulaRiskCount++;
	if (isLikelyTruncatedSci(v)) stats.sciCount++;
	if (isScientificNotation(v)) stats.sciAnyCount++;
	const isParenAccounting = /[()]/.test(v) && /R\$|\d+,\d{2}/.test(v);
	if (isParenAccounting || /^\d+(?:[.,]\d+)?-$/.test(v)) {
		stats.hasAccountingNeg = true;
	}
}

/**
 * Classifies a column conservatively, defaulting ambiguous or mixed identifier columns
 * to strict text (`Texto travado`) while recording honest mod-11 check-digit telemetry.
 */
export function classifyColumn(headerName, values, options = {}) {
	const cnpjVersion = options.cnpjVersion === 1 ? 1 : 2;
	const hLower = (headerName || "").toLowerCase();
	const stats = createColumnStats();

	for (let i = 0; i < values.length; i++) {
		const raw = values[i];
		if (raw === undefined || raw === null) continue;
		const v = String(raw).trim();
		if (v === "") continue;
		stats.nonEmptyCount++;
		recordGlobalCellFlags(raw, v, stats);
		if (stats.sampled >= CLASSIFY_SAMPLE_CAP) continue;
		stats.sampled++;
		recordSampledToken(v, hLower, cnpjVersion, stats);
	}

	if (stats.nonEmptyCount === 0) {
		return {
			autoKind: "text",
			hasAmbiguousDates: false,
			hasSciTruncated: false,
			hasSciAny: false,
			pre1900DateCount: 0,
			formulaRiskCount: 0,
			hasAccountingNeg: false,
			mod11Stats: null,
			b0310NoteCount: 0,
		};
	}

	const half = Math.max(1, Math.ceil(stats.sampled * 0.5));
	const resolved = resolveAutoKind(stats, hLower, half);
	return {
		...resolved,
		hasSciTruncated: stats.sciCount > 0,
		hasSciAny: stats.sciAnyCount > 0,
		pre1900DateCount: stats.pre1900DateCount,
		formulaRiskCount: stats.formulaRiskCount,
		hasAccountingNeg: stats.hasAccountingNeg,
		b0310NoteCount: stats.nfeB0310Notes,
	};
}

/**
 * Resolves UI pill label and effective OOXML emission type for a column.
 */
export function getColumnPillMeta(colInfo, overrideRule, dateOrder) {
	const rule = overrideRule || "auto";
	const autoKind = colInfo.autoKind;

	if (rule === "text") {
		return {
			label: LOCKED_AUTO_KIND_LABELS[autoKind] || "Texto travado",
			locked: true,
			effective: "text",
		};
	}
	if (rule === "number") {
		return { label: "Número / R$", locked: false, effective: "number" };
	}
	if (rule === "date") {
		return { label: "Data", locked: false, effective: "date" };
	}
	if (rule !== "auto") {
		return { label: "Texto", locked: false, effective: "text-plain" };
	}

	if (LOCKED_AUTO_KIND_LABELS[autoKind]) {
		return {
			label: LOCKED_AUTO_KIND_LABELS[autoKind],
			locked: true,
			effective: "text",
		};
	}
	if (autoKind === "currency") {
		return { label: "Número / R$", locked: false, effective: "number" };
	}
	if (autoKind === "date") {
		if (colInfo.hasAmbiguousDates && dateOrder === "text-safe") {
			return { label: "Data · Texto seguro", locked: true, effective: "text" };
		}
		return { label: "Data", locked: false, effective: "date" };
	}
	return { label: "Texto", locked: false, effective: "text-plain" };
}
