import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	analyzeSpreadsheet,
	buildXlsxBytes,
	exportAnalysisToXlsx,
} from "../../src/core/analyzer.js";
import { excelColLetters } from "../../src/core/identifiers.js";
import {
	buildSyntheticValidFixtures,
	inspectXlsxViaPython,
	roundTripLibreOffice,
} from "./fixtures.js";

const enc = new TextEncoder();

describe("OOXML .xlsx writer, Python zipfile/XML audit, and LibreOffice round-trip", () => {
	test("emits type-locked inlineStr workbook with CRC/CDH parity, zero sharedStrings, preserved spaces, and ST_Xstring", () => {
		const fx = buildSyntheticValidFixtures();
		const headers = [
			"CNPJ v2",
			"CNPJ v1",
			"CPF",
			"CEP",
			"Chave NF-e",
			"Texto",
			"Formula",
			"Valor",
		];
		for (let i = headers.length; i < 27; i++) headers.push(`Extra${i}`);
		const row1 = [
			fx.cnpjV2,
			fx.cnpjV1LeadingZero,
			fx.cpfValid,
			fx.cepValid,
			fx.nfePre2019,
			"  _x000D_\x07  Ação  ",
			"=SUM(A1:A2)",
			"-120,50",
		];
		for (let i = row1.length; i < 27; i++) row1.push(`v${i}`);
		const csv = [headers.join(";"), row1.join(";")].join("\r\n");

		const res = analyzeSpreadsheet(enc.encode(csv), "edge_ooxml.csv");
		assert.equal(res.ok, true);
		const exported = exportAnalysisToXlsx(res.analysis, {});
		const parsed = inspectXlsxViaPython(exported.bytes);

		assert.equal(parsed.names.includes("xl/sharedStrings.xml"), false);
		assert.deepEqual(parsed.sheets, ["Dados Corrigidos"]);
		for (const name of parsed.names) {
			assert.equal(
				parsed.cdhFlags[name] & 0x08,
				parsed.lfhFlags[name] & 0x08,
				`CDH/LFH bit 3 mismatch on ${name}`,
			);
		}
		assert.equal(parsed.cellXfs[1].numFmtId, "49");

		assert.equal(parsed.cells.A2.t, "inlineStr");
		assert.equal(parsed.cells.A2.s, "1");
		assert.equal(parsed.cells.A2.is, fx.cnpjV2);
		assert.equal(parsed.cells.B2.is, fx.cnpjV1LeadingZero);
		assert.equal(parsed.cells.C2.is, fx.cpfValid);
		assert.equal(parsed.cells.D2.is, fx.cepValid);
		assert.equal(parsed.cells.E2.is, fx.nfePre2019);
		assert.equal(parsed.cells.F2.xmlSpace, "preserve");
		assert.equal(parsed.cells.F2.is, "  _x005F_x000D__x0007_  Ação  ");
		assert.equal(parsed.cells.G2.t, "inlineStr");
		assert.equal(parsed.cells.G2.is, "=SUM(A1:A2)");
		assert.equal(parsed.cells.H2.t, null);
		assert.equal(parsed.cells.H2.v, "-120.5");
		assert.equal(excelColLetters(26), "AA");
		assert.equal(parsed.cells.AA1.is, "Extra26");
		assert.equal(parsed.cells.AA2.is, "v26");
	});

	test("supports csv_tab_prefix formula hygiene mode without breaking normal text", () => {
		const out = buildXlsxBytes({
			columns: [
				{ name: "Obs", effectiveType: "text-plain", overrideRule: "auto" },
			],
			rows: [["=HYPERLINK(1)"]],
			rowCount: 1,
			formulaHygieneMode: "csv_tab_prefix",
		});
		const parsed = inspectXlsxViaPython(out.bytes);
		assert.equal(parsed.cells.A2.is, "\t=HYPERLINK(1)");
		assert.equal(parsed.cells.A2.t, "inlineStr");
	});

	test("survives LibreOffice 26.2.7.3 headless round-trip preserving identifiers and negative number", () => {
		const fx = buildSyntheticValidFixtures();
		const csv = [
			"CNPJ;CPF;CEP;Chave NF-e;Descricao;Valor",
			`${fx.cnpjV2};${fx.cpfValid};${fx.cepValid};${fx.nfePre2019};Ação São Paulo;-120,50`,
		].join("\r\n");
		const res = analyzeSpreadsheet(enc.encode(csv), "lo_edge.csv");
		assert.equal(res.ok, true);
		const exported = exportAnalysisToXlsx(res.analysis, {});
		const rtBytes = roundTripLibreOffice(exported.bytes);
		const tmpInspect = inspectXlsxViaPython(rtBytes);

		const textOf = (cell) => (cell.t === "s" ? cell.ss : cell.is);
		assert.ok(tmpInspect.names.includes("xl/worksheets/sheet1.xml"));
		assert.equal(tmpInspect.cells.F2.v, "-120.5");
		assert.equal(textOf(tmpInspect.cells.A2), fx.cnpjV2);
		assert.equal(textOf(tmpInspect.cells.B2), fx.cpfValid);
		assert.equal(textOf(tmpInspect.cells.C2), fx.cepValid);
		assert.equal(textOf(tmpInspect.cells.D2), fx.nfePre2019);
		assert.equal(textOf(tmpInspect.cells.E2), "Ação São Paulo");
	});
});
