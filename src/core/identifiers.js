/**
 * Brazilian fiscal/identifier validation, scientific-notation truncation detection,
 * guarded currency/number parsing, calendar-validated date parsing, OWASP
 * formula-trigger detection, and Excel column-letter conversion.
 */
import {
	isValidCep,
	isValidCnpj,
	isValidCpf,
	isValidPhone,
	parseCurrency,
} from "@brazilian-utils/brazilian-utils";

const IBGE_UF_CODES = new Set([
	"11",
	"12",
	"13",
	"14",
	"15",
	"16",
	"17",
	"21",
	"22",
	"23",
	"24",
	"25",
	"26",
	"27",
	"28",
	"29",
	"31",
	"32",
	"33",
	"35",
	"41",
	"42",
	"43",
	"50",
	"51",
	"52",
	"53",
]);

const DFE_MODELS = new Set([
	"55",
	"57",
	"58",
	"62",
	"63",
	"64",
	"65",
	"66",
	"67",
]);

const DFE_TP_EMIS = {
	55: new Set([1, 2, 3, 4, 5, 6, 7, 9]),
	57: new Set([1, 3, 4, 5, 7, 8]),
	58: new Set([1, 2, 3]),
	62: new Set([1, 2]),
	63: new Set([1, 2]),
	64: new Set([1, 2, 7, 8]),
	65: new Set([1, 2, 3, 4, 5, 6, 7, 9]),
	66: new Set([1, 2]),
	67: new Set([1, 5, 7, 8]),
};

const B0310_RESERVED_CNF = new Set([
	"00000000",
	"11111111",
	"22222222",
	"33333333",
	"44444444",
	"55555555",
	"66666666",
	"77777777",
	"88888888",
	"99999999",
	"12345678",
	"23456789",
	"34567890",
	"45678901",
	"56789012",
	"67890123",
	"78901234",
	"89012345",
	"90123456",
	"01234567",
]);

// Supports NT Conjunta 2025.001 / NT 2026.004 PL_010 (alphanumeric CNPJ in positions 6..17).
export const RE_DFE_44 = /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/;
export const RE_DFE_PREFIX = /^(?:NFe|NFCe|CTe|MDFe|BPe|NF3e|NFCom|GTVe)\s*/i;
export const RE_CNPJ_V2_PLAIN = /^[0-9A-Z]{12}[0-9]{2}$/;
export const RE_CNPJ_V2_MASKED =
	/^[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-[0-9]{2}$/;
export const RE_CNPJ_14_DIGITS = /^\d{14}$/;
export const RE_CNPJ_V1_MASKED = /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;
export const RE_CPF_11 = /^\d{11}$/;
export const RE_CPF_MASKED = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;
export const RE_CEP_8 = /^\d{8}$/;
export const RE_CEP_MASKED = /^\d{5}-\d{3}$/;
export const RE_LEADING_ZERO_INT = /^0\d+$/;
export const RE_LONG_INT = /^\d{12,}$/;
export const RE_PHONE = /^\+\d{1,3}[\s()-]*\d[\d\s()-]{6,}$/;

// Supersedes prototype regex: accepts integer/decimal mantissa, 1+ digit exponent, + or - sign.
export const RE_SCI_ANY = /^[+-]?\d+(?:[.,]\d+)?E[+-]?\d+$/i;
export const RE_SCI_TRUNCATED = /^[+-]?\d+(?:[.,]\d+)?E\+\d+$/i;

// Strict pt-BR currency/number patterns (blocks accounting parens, trailing minus, sci notation).
export const RE_BR_CURRENCY_WITH_SYMBOL =
	/^(?:[+-]?\s*R\$|R\$\s*[+-]?)\s*(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,4})?$/i;
export const RE_BR_NUMBER_FORMATTED =
	/^[+-]?(?:\d{1,3}(?:\.\d{3})+)(?:,\d{1,6})?$/;
export const RE_BR_NUMBER_DECIMAL = /^[+-]?\d+,\d{1,6}$/;
export const RE_BR_NUMBER_PLAIN_INT = /^[+-]?\d+$/;

export const RE_SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
export const RE_ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const FORMULA_TRIGGER_CHARS = new Set([
	"=",
	"+",
	"-",
	"@",
	"\t",
	"\r",
	"\n",
	"\uff1d",
	"\uff0b",
	"\uff0d",
	"\uff20",
]);

function computeMod11CheckDigit(payload) {
	let sum = 0;
	let weight = 2;
	for (let i = payload.length - 1; i >= 0; i--) {
		sum += (payload.charCodeAt(i) - 48) * weight;
		weight = weight === 9 ? 2 : weight + 1;
	}
	const remainder = sum % 11;
	return remainder < 2 ? 0 : 11 - remainder;
}

function validateBySchema(
	raw,
	plainRe,
	maskedRe,
	validatorFn,
	uppercase = false,
) {
	if (typeof raw !== "string") return { matchesSchema: false, isValid: false };
	const trimmed = uppercase ? raw.trim().toUpperCase() : raw.trim();
	const matchesSchema = plainRe.test(trimmed) || maskedRe.test(trimmed);
	if (!matchesSchema) return { matchesSchema: false, isValid: false };
	return { matchesSchema: true, isValid: Boolean(validatorFn(trimmed)) };
}

/**
 * Validates a 44-character Brazilian DF-e access key (NF-e, NFC-e, CT-e, MDF-e, etc.)
 * without rejecting historical pre-2019 keys where cNF === nNF (B03-10 is metadata only).
 */
export function validateDfeKey(raw) {
	if (typeof raw !== "string") {
		return {
			matchesSchema: false,
			isValid: false,
			model: null,
			b0310Note: false,
			normalized: null,
		};
	}
	const compact = raw
		.trim()
		.replace(RE_DFE_PREFIX, "")
		.trimStart()
		.replace(/[\s.\-/]/g, "")
		.toUpperCase();
	if (!RE_DFE_44.test(compact)) {
		return {
			matchesSchema: false,
			isValid: false,
			model: null,
			b0310Note: false,
			normalized: null,
		};
	}
	const uf = compact.slice(0, 2);
	const month = Number(compact.slice(4, 6));
	const model = compact.slice(20, 22);
	const nNf = compact.slice(25, 34);
	const tpEmis = Number(compact.charAt(34));
	const cNf = compact.slice(35, 43);
	const dv = Number(compact.charAt(43));

	const headerValid =
		IBGE_UF_CODES.has(uf) &&
		month >= 1 &&
		month <= 12 &&
		DFE_MODELS.has(model) &&
		nNf !== "000000000" &&
		Boolean(DFE_TP_EMIS[model]?.has(tpEmis));

	if (!headerValid) {
		return {
			matchesSchema: true,
			isValid: false,
			model: DFE_MODELS.has(model) ? model : null,
			b0310Note: false,
			normalized: compact,
		};
	}

	const isValid = computeMod11CheckDigit(compact.slice(0, 43)) === dv;
	const b0310Note =
		(model === "55" || model === "65") &&
		(B0310_RESERVED_CNF.has(cNf) || Number(cNf) === Number(nNf));
	return {
		matchesSchema: true,
		isValid,
		model,
		b0310Note,
		normalized: compact,
	};
}

export function validateCnpj(raw, version = 2) {
	const plain = version === 2 ? RE_CNPJ_V2_PLAIN : RE_CNPJ_14_DIGITS;
	const masked = version === 2 ? RE_CNPJ_V2_MASKED : RE_CNPJ_V1_MASKED;
	return validateBySchema(
		raw,
		plain,
		masked,
		(v) => isValidCnpj(v, { version }),
		true,
	);
}

export function validateCpf(raw) {
	return validateBySchema(raw, RE_CPF_11, RE_CPF_MASKED, isValidCpf);
}

export function validateCep(raw) {
	return validateBySchema(raw, RE_CEP_8, RE_CEP_MASKED, isValidCep);
}

export function isPhoneLike(raw) {
	return typeof raw === "string" && RE_PHONE.test(raw.trim());
}

export function validateBrPhone(raw) {
	return typeof raw === "string" && isValidPhone(raw.trim(), { version: 2 });
}

export function isScientificNotation(val) {
	return typeof val === "string" && RE_SCI_ANY.test(val.trim());
}

export function isLikelyTruncatedSci(val) {
	return typeof val === "string" && RE_SCI_TRUNCATED.test(val.trim());
}

function isDisallowedNumericSyntax(trimmed) {
	return (
		!trimmed ||
		/[()]/.test(trimmed) ||
		trimmed.endsWith("-") ||
		/[eE]/.test(trimmed)
	);
}

/**
 * Guarded wrapper around @brazilian-utils/brazilian-utils `parseCurrency`.
 * Never invokes `parseCurrency` on unpunctuated digits, accounting parentheses,
 * trailing minus, scientific notation, or empty strings.
 */
export function parseSafeCurrency(raw) {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (isDisallowedNumericSyntax(trimmed)) return null;

	const hasCurrencySymbol = /R\$/i.test(trimmed);
	if (hasCurrencySymbol && !RE_BR_CURRENCY_WITH_SYMBOL.test(trimmed))
		return null;
	if (
		!hasCurrencySymbol &&
		!RE_BR_NUMBER_FORMATTED.test(trimmed) &&
		!RE_BR_NUMBER_DECIMAL.test(trimmed)
	) {
		return null;
	}

	let normalized = trimmed.replace(/\s+/g, " ");
	const signAfterSymbol = normalized.match(/^R\$\s*([+-])\s*(.+)$/i);
	if (signAfterSymbol) {
		normalized = `${signAfterSymbol[1]}R$ ${signAfterSymbol[2]}`;
	}
	if (normalized.startsWith("+")) {
		normalized = normalized.slice(1).trimStart();
	}

	const commaIdx = normalized.lastIndexOf(",");
	const precision =
		commaIdx >= 0 ? Math.max(0, normalized.length - commaIdx - 1) : 0;
	const num = parseCurrency(normalized, { precision });
	return Number.isFinite(num) ? num : null;
}

function parseBrStandardNumber(trimmed) {
	if (RE_BR_NUMBER_FORMATTED.test(trimmed)) {
		return Number(trimmed.replace(/\./g, "").replace(",", "."));
	}
	if (RE_BR_NUMBER_DECIMAL.test(trimmed)) {
		return Number(trimmed.replace(",", "."));
	}
	if (RE_BR_NUMBER_PLAIN_INT.test(trimmed)) {
		return Number(trimmed);
	}
	return Number.NaN;
}

function parseGenericLocaleNumber(trimmed, groupSep, decimalSep) {
	const escGroup = groupSep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const escDec = decimalSep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const genericRe = new RegExp(
		`^[+-]?(?:\\d{1,3}(?:${escGroup}\\d{3})+|\\d+)(?:${escDec}\\d{1,6})?$`,
	);
	if (!genericRe.test(trimmed)) return Number.NaN;
	return Number(
		trimmed.replace(new RegExp(escGroup, "g"), "").replace(decimalSep, "."),
	);
}

/**
 * Parses a validated Brazilian number or currency string into a JS finite number.
 */
export function parseBrNumber(raw, localeProfile) {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (isDisallowedNumericSyntax(trimmed)) return null;
	if (/R\$/i.test(trimmed)) return parseSafeCurrency(trimmed);

	const decimalSep = localeProfile?.decimalSep || ",";
	const groupSep = localeProfile?.groupSep || ".";
	const num =
		decimalSep === "," && groupSep === "."
			? parseBrStandardNumber(trimmed)
			: parseGenericLocaleNumber(trimmed, groupSep, decimalSep);

	return Number.isFinite(num) ? num : null;
}

export function formatPtBrNumber(num) {
	return num.toLocaleString("pt-BR", {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	});
}

export function isSafeNegativeOrNumber(val) {
	return (
		typeof val === "string" &&
		val.trim().length > 0 &&
		parseBrNumber(val.trim()) !== null
	);
}

/**
 * Raw OWASP formula-trigger check without numeric/phone exemptions.
 */
export function hasRawFormulaPrefix(val) {
	if (typeof val !== "string" || val.length === 0) return false;
	if (FORMULA_TRIGGER_CHARS.has(val.charAt(0))) return true;
	const trimmed = val.trimStart();
	return trimmed.length > 0 && FORMULA_TRIGGER_CHARS.has(trimmed.charAt(0));
}

/**
 * Context-aware formula risk check for type-segregated `.xlsx` output.
 */
export function isFormulaPrefixRisk(val) {
	if (!hasRawFormulaPrefix(val)) return false;
	const rawFirst = val.charAt(0);
	if (rawFirst === "\t" || rawFirst === "\r" || rawFirst === "\n") return true;
	const t = val.trim();
	return !isPhoneLike(t) && !isSafeNegativeOrNumber(t);
}

function isValidCalendarDate(year, month, day) {
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const dt = new Date(Date.UTC(year, month - 1, day));
	return (
		dt.getUTCFullYear() === year &&
		dt.getUTCMonth() === month - 1 &&
		dt.getUTCDate() === day
	);
}

/**
 * Parses a date string into structured calendar components, flagging pre-1900 dates.
 */
export function parseDateToken(raw, order = "dmy") {
	if (typeof raw !== "string") return null;
	const t = raw.trim();
	const iso = t.match(RE_ISO_DATE);
	if (iso) {
		const year = Number(iso[1]);
		const month = Number(iso[2]);
		const day = Number(iso[3]);
		return {
			kind: "iso",
			year,
			month,
			day,
			isValid: isValidCalendarDate(year, month, day),
			pre1900: year < 1900,
			p1: day,
			p2: month,
		};
	}
	const slash = t.match(RE_SLASH_DATE);
	if (!slash) return null;
	const p1 = Number(slash[1]);
	const p2 = Number(slash[2]);
	const year = Number(slash[3]);
	const day = order === "mdy" ? p2 : p1;
	const month = order === "mdy" ? p1 : p2;
	return {
		kind: "slash",
		year,
		month,
		day,
		isValid: isValidCalendarDate(year, month, day),
		pre1900: year < 1900,
		p1,
		p2,
	};
}

/**
 * Generates Excel column letters for any 0-based column index (0->A, 26->AA, 16383->XFD).
 */
export function excelColLetters(idx) {
	let s = "";
	let n = idx + 1;
	while (n > 0) {
		const rem = (n - 1) % 26;
		s = String.fromCharCode(65 + rem) + s;
		n = Math.floor((n - 1) / 26);
	}
	return s;
}
