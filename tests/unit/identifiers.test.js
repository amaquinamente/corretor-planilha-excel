import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { analyzeSpreadsheet } from "../../src/core/analyzer.js";
import {
	excelColLetters,
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	isScientificNotation,
	validateCep,
	validateCnpj,
	validateCpf,
	validateDfeKey,
} from "../../src/core/identifiers.js";
import {
	buildSafeXlsxFilename,
	datePartsToExcelSerial,
	EXCEL_LIMITS,
	ExcelBoundError,
	escapeXString,
	validateCellTextBounds,
	validateSheetBounds,
} from "../../src/core/ooxml_parts.js";
import { buildSyntheticValidFixtures } from "./fixtures.js";

const enc = new TextEncoder();

describe("synthetic mod-11 Brazilian identifiers and conservative locking", () => {
	const fx = buildSyntheticValidFixtures();

	test("accepts valid alphanumeric CNPJ v2, leading-zero CNPJ v1, CPF, CEP, and pre-2019 NF-e key", () => {
		assert.equal(fx.cnpjV2, "12ABC34501DE35");
		assert.deepEqual(validateCnpj(fx.cnpjV2, 2), {
			matchesSchema: true,
			isValid: true,
		});
		assert.deepEqual(validateCnpj(fx.cnpjV1LeadingZero, 1), {
			matchesSchema: true,
			isValid: true,
		});
		assert.equal(fx.cnpjV1LeadingZero.startsWith("0"), true);
		assert.deepEqual(validateCpf(fx.cpfValid), {
			matchesSchema: true,
			isValid: true,
		});
		assert.deepEqual(validateCep(fx.cepValid), {
			matchesSchema: true,
			isValid: true,
		});
		const dfe = validateDfeKey(fx.nfePre2019);
		assert.equal(dfe.matchesSchema, true);
		assert.equal(dfe.isValid, true);
		assert.equal(dfe.b0310Note, true);
	});

	test("locks invalid mod-11 unpunctuated 11, 14, and 44-digit columns conservatively as text", () => {
		const badCpf = "08945612399";
		const badCnpj = "04123456000100";
		const badNfe = "35261204123456000189550010000482911004829111";
		const csv = [
			"CPF;CNPJ;Chave NF-e",
			`${badCpf};${badCnpj};${badNfe}`,
			`${badCpf};${badCnpj};${badNfe}`,
		].join("\n");
		const res = analyzeSpreadsheet(enc.encode(csv), "invalid_mod11.csv");
		assert.equal(res.ok, true);
		for (const col of res.analysis.columns) {
			assert.equal(col.isLocked, true, `${col.name} must stay locked`);
			assert.equal(col.effectiveType, "text");
			assert.ok(col.mod11Stats);
			assert.equal(col.mod11Stats.valid, 0);
		}
		assert.ok(
			res.analysis.diagnostics.some((d) => d.code === "MOD11_PARTIAL_VALIDITY"),
		);
	});
});

describe("dates, scientific truncation, OWASP formula triggers, ST_Xstring, and Excel bounds", () => {
	test("flags ambiguous DD/MM vs MM/DD dates like 05/06/2026 and locks as safe text by default", () => {
		const csv = "Data;Desc\n05/06/2026;A\n03/04/2026;B\n07/08/2026;C\n";
		const res = analyzeSpreadsheet(enc.encode(csv), "dates.csv");
		assert.equal(res.ok, true);
		assert.equal(res.analysis.hasAmbiguousDates, true);
		assert.equal(res.analysis.columns[0].effectiveType, "text");
		assert.ok(
			res.analysis.diagnostics.some((d) => d.code === "AMBIGUOUS_DATES"),
		);
	});

	test("handles ECMA-376 1900 leap-year serials and rejects pre-1900 dates", () => {
		assert.equal(datePartsToExcelSerial(1900, 2, 28), 59);
		assert.equal(datePartsToExcelSerial(1900, 3, 1), 61);
		assert.equal(datePartsToExcelSerial(1899, 12, 31), null);
		assert.equal(datePartsToExcelSerial(1850, 1, 1), null);
	});

	test("detects truncated positive-exponent scientific notation and recognizes negative exponents", () => {
		assert.equal(isLikelyTruncatedSci("3,52E+43"), true);
		assert.equal(isLikelyTruncatedSci("1E+43"), true);
		assert.equal(isLikelyTruncatedSci("1,5E-5"), false);
		assert.equal(isScientificNotation("1,5E-5"), true);

		const csv = "Chave;Fator\n3,52E+43;1,5E-5\n1E+43;2,0E-4\n";
		const res = analyzeSpreadsheet(enc.encode(csv), "sci.csv");
		assert.equal(res.ok, true);
		assert.equal(res.analysis.hasPreTruncatedSci, true);
		assert.ok(
			res.analysis.diagnostics.some(
				(d) => d.code === "TRUNCATED_UPSTREAM_SOURCE",
			),
		);
		assert.equal(res.analysis.columns[1].hasSciAny, true);
		assert.equal(res.analysis.columns[1].effectiveType, "text-plain");
	});

	test("flags all OWASP formula trigger prefixes while sparing valid negatives and phones", () => {
		const triggers = [
			"=SUM(A1:A2)",
			"+ajuste",
			"-texto",
			"@cmd",
			"\t=1",
			"\r=1",
			"\n=1",
			"\uff1d1",
			"\uff0b1",
			"\uff0d1",
			"\uff201",
		];
		for (const sample of triggers) {
			assert.equal(
				isFormulaPrefixRisk(sample),
				true,
				`Expected risk for ${JSON.stringify(sample)}`,
			);
		}
		assert.equal(isFormulaPrefixRisk("-120,50"), false);
		assert.equal(isFormulaPrefixRisk("+55 11 99999-0000"), false);
	});

	test("escapes ST_Xstring literals, control chars, unpaired surrogates, and preserves valid pairs", () => {
		assert.equal(escapeXString("_x000D_"), "_x005F_x000D_");
		assert.equal(escapeXString("a\x07b"), "a_x0007_b");
		assert.equal(escapeXString("hi\ud800"), "hi_xD800_");
		assert.equal(escapeXString("hi\udc00"), "hi_xDC00_");
		assert.equal(escapeXString("ok\ud83d\ude00"), "ok\ud83d\ude00");
		assert.equal(escapeXString("<a&b>"), "&lt;a&amp;b&gt;");
	});

	test("enforces Excel sheet, cell, line-feed, column-letter, and Windows 218-char filename bounds", () => {
		assert.throws(
			() => validateSheetBounds(2, EXCEL_LIMITS.MAX_ROWS, true),
			(err) => err instanceof ExcelBoundError && err.code === "EXCEL_ROW_LIMIT",
		);
		assert.throws(
			() => validateSheetBounds(EXCEL_LIMITS.MAX_COLS + 1, 1, false),
			(err) => err instanceof ExcelBoundError && err.code === "EXCEL_COL_LIMIT",
		);
		assert.throws(
			() => validateCellTextBounds("x".repeat(32_768), 2, "A"),
			(err) => err.code === "EXCEL_CELL_CHAR_LIMIT",
		);
		assert.throws(
			() => validateCellTextBounds("\n".repeat(254), 2, "A"),
			(err) => err.code === "EXCEL_CELL_LF_LIMIT",
		);

		const longName = `${"a".repeat(260)}.csv`;
		const safeName = buildSafeXlsxFilename(longName, 70);
		assert.ok(safeName.length + 70 <= EXCEL_LIMITS.MAX_WINDOWS_PATH_CHARS);
		assert.ok(safeName.endsWith("_corrigida.xlsx"));
		assert.equal(buildSafeXlsxFilename("CON.csv"), "planilha_corrigida.xlsx");
		assert.equal(excelColLetters(0), "A");
		assert.equal(excelColLetters(25), "Z");
		assert.equal(excelColLetters(26), "AA");
		assert.equal(excelColLetters(16_383), "XFD");
	});
});
