import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { analyzeSpreadsheet } from "../../src/core/analyzer.js";
import {
	detectHeaderRowIndex,
	disambiguateDuplicateHeaders,
	extractSepDirective,
	isolateCommentPreamble,
	parseDelimitedText,
	scoreDelimiterCandidates,
} from "../../src/core/dialect.js";
import {
	parseBrNumber,
	parseSafeCurrency,
} from "../../src/core/identifiers.js";

const enc = new TextEncoder();

describe("dialect directives, preambles, ties, quotes, and whitespace", () => {
	test("extractSepDirective strips BOM and recognizes sep=;", () => {
		const extracted = extractSepDirective(
			"\uFEFFsep=;\r\nColA;ColB\r\n1;2\r\n",
		);
		assert.equal(extracted.sepDirective, ";");
		assert.equal(extracted.rawDirectiveLine, "sep=;");
		assert.equal(extracted.remainingText, "ColA;ColB\r\n1;2\r\n");
	});

	test("isolateCommentPreamble strips leading # comments without touching interior blank lines", () => {
		const text = "# Gerado pelo ERP\n# Lote 42\nA;B\n\n1;2\n";
		const out = isolateCommentPreamble(text);
		assert.equal(out.commentCount, 2);
		assert.equal(out.remainingText, "A;B\n\n1;2\n");
	});

	test("detects structural 2-row ERP preamble and skips banner rows", () => {
		const rows = [
			["Relatorio ERP", "", "", ""],
			["Emitido hoje", "", "", ""],
			["Data", "Cliente", "Cidade", "Valor"],
			["14/03/2026", "Loja A", "SP", "100,00"],
			["15/03/2026", "Loja B", "RJ", "200,00"],
		];
		const det = detectHeaderRowIndex(rows);
		assert.equal(det.headerRow, 3);
		assert.equal(det.isOneRowPreambleAmbiguity, false);
	});

	test("flags 1-row preamble ambiguity when row 1 is all text and row 2 has typed values", () => {
		const rows = [
			["Titulo Extra", "Unidade SP", "", ""],
			["14/03/2026", "Loja A", "01310930", "100,00"],
			["15/03/2026", "Loja B", "04538132", "200,00"],
		];
		const det = detectHeaderRowIndex(rows);
		assert.equal(det.headerRow, 2);
		assert.equal(det.isOneRowPreambleAmbiguity, true);
	});

	test("detects genuine delimiter tie with gammaRatio > 0.95", () => {
		const lines = [
			"a,b;c,d;e",
			"1,2;3,4;5",
			"6,7;8,9;0",
			"1,2;3,4;5",
			"6,7;8,9;0",
		];
		const scored = scoreDelimiterCandidates(lines);
		assert.equal(scored.isAmbiguousTie, true);
		assert.ok(
			scored.gammaRatio > 0.95,
			`Expected >0.95 got ${scored.gammaRatio}`,
		);
	});

	test('recovers malformed quotes like "TV 50" Smart" and records diagnostic', () => {
		const csv = 'Item;Valor\n"TV 50" Smart";2.499,00\nCabo HDMI;39,90\n';
		const res = analyzeSpreadsheet(enc.encode(csv), "quotes.csv");
		assert.equal(res.ok, true);
		assert.equal(res.analysis.malformedQuoteRowsCount, 1);
		assert.equal(res.analysis.previewRows[0][0], 'TV 50" Smart');
		assert.ok(
			res.analysis.diagnostics.some(
				(d) => d.code === "MALFORMED_QUOTES_RECOVERED",
			),
		);

		// Regression guard for DEF-ORACLE-001: mid-field quote must not absorb file tail in sample/preview window.
		const bulkRows = [
			"codigo;descri\u00C3\u00A7\u00C3\u00A3o;cidade",
			'001;TV 50";S\u00C3\u00A3o Paulo',
		];
		for (let i = 2; i <= 500; i++) {
			bulkRows.push(
				`${String(i).padStart(4, "0")};Exporta\u00C3\u00A7\u00C3\u00A3o ${i};S\u00C3\u00A3o Paulo`,
			);
		}
		const bulkRes = analyzeSpreadsheet(
			enc.encode(`${bulkRows.join("\n")}\n`),
			"tv50_mojibake.csv",
		);
		assert.equal(bulkRes.ok, true);
		assert.equal(bulkRes.analysis.effectiveDelimiter, ";");
		assert.equal(bulkRes.analysis.delimInfo.lowRowCountSample, false);
		assert.equal(bulkRes.analysis.previewRows.length, 200);
		assert.equal(bulkRes.analysis.beforePreviewRows.length, 200);
		assert.equal(bulkRes.analysis.rawPreviewRows.length, 200);
		assert.equal(bulkRes.analysis.totalDataRows, 500);
	});

	test("disambiguates duplicate headers linearly", () => {
		const out = disambiguateDuplicateHeaders([
			"Valor",
			"Cliente",
			"Valor",
			"Valor",
		]);
		assert.deepEqual(out.headers, ["Valor", "Cliente", "Valor_2", "Valor_3"]);
		assert.equal(out.renamedHeaders.length, 2);
	});

	test("preserves interior blank lines and leading/trailing cell whitespace", () => {
		const parsed = parseDelimitedText("A;B\n  keep  ;  pad \n\n1;2\n", ";");
		assert.equal(parsed.rows.length, 4);
		assert.equal(parsed.rows[1][0], "  keep  ");
		assert.equal(parsed.rows[1][1], "  pad ");
		assert.deepEqual(parsed.rows[2], [""]);

		const res = analyzeSpreadsheet(
			enc.encode("A;B\n1;2\n\n3;4\n\n\n5;6\n"),
			"blanks.csv",
		);
		assert.equal(res.ok, true);
		assert.equal(res.analysis.blankRowsCount, 3);
		assert.equal(res.analysis.totalDataRows, 3);
		assert.ok(
			res.analysis.diagnostics.some((d) => d.code === "BLANK_ROWS_REMOVED"),
		);
	});
});

describe("guarded parseSafeCurrency and parseBrNumber", () => {
	test("parseSafeCurrency rejects unpunctuated digits, accounting parens, trailing minus, sci, double signs, and empty", () => {
		for (const bad of [
			"1234",
			"(R$ 1,00)",
			"1,00-",
			"1e5",
			"",
			"-R$ -10,00",
			"+R$ -10,00",
			"-R$ +10,00",
			"+R$ +10,00",
		]) {
			assert.equal(parseSafeCurrency(bad), null, `Should reject ${bad}`);
		}
		assert.equal(parseSafeCurrency("R$ 1.249,90"), 1249.9);
		assert.equal(parseSafeCurrency("-R$ 120,50"), -120.5);
		assert.equal(parseSafeCurrency("R$ -5,25"), -5.25);
		assert.equal(parseSafeCurrency("+R$ 10,00"), 10);
		assert.equal(parseSafeCurrency("r$ 10,50"), 10.5);
	});

	test("parseBrNumber rejects accounting parens, trailing minus, sci, and empty while parsing valid numbers", () => {
		for (const bad of ["(R$ 1,00)", "1,00-", "1e5", ""]) {
			assert.equal(parseBrNumber(bad), null, `Should reject ${bad}`);
		}
		assert.equal(parseBrNumber("-120,50"), -120.5);
		assert.equal(parseBrNumber("1.480,25"), 1480.25);
		assert.equal(parseBrNumber("R$ 3.480,00"), 3480);
		assert.equal(parseBrNumber("1234"), 1234);
	});
});
