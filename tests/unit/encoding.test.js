import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { analyzeSpreadsheet } from "../../src/core/analyzer.js";
import {
	countMojibakePairs,
	decodeBytesStreaming,
	detectBom,
	findSampleMojibakePair,
	inspectBinaryOrEmpty,
	repairMojibakeText,
	resolveMojibakeMode,
} from "../../src/core/encoding.js";

function encodeUtf16(str, bigEndian) {
	const out = new Uint8Array(2 + str.length * 2);
	out[0] = bigEndian ? 0xfe : 0xff;
	out[1] = bigEndian ? 0xff : 0xfe;
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (bigEndian) {
			out[2 + i * 2] = code >> 8;
			out[2 + i * 2 + 1] = code & 0xff;
		} else {
			out[2 + i * 2] = code & 0xff;
			out[2 + i * 2 + 1] = code >> 8;
		}
	}
	return out;
}

describe("encoding BOM, streaming decode, and UTF-32 rejection", () => {
	test("detectBom prioritizes 4-byte UTF-32 signatures before 2-byte UTF-16", () => {
		assert.equal(
			detectBom(new Uint8Array([0x00, 0x00, 0xfe, 0xff, 0x00])),
			"utf-32be",
		);
		assert.equal(
			detectBom(new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x41])),
			"utf-32le",
		);
		assert.equal(detectBom(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), "utf-8");
		assert.equal(
			detectBom(new Uint8Array([0xff, 0xfe, 0x41, 0x00])),
			"utf-16le",
		);
		assert.equal(
			detectBom(new Uint8Array([0xfe, 0xff, 0x00, 0x41])),
			"utf-16be",
		);
		assert.equal(detectBom(new Uint8Array([0x41, 0x42])), null);
	});

	test("chunked fatal UTF-8 preserves multi-byte diacritics split across chunk boundaries", () => {
		const encoder = new TextEncoder();
		const prefix = "a".repeat(1023);
		const bytes = encoder.encode(`${prefix}Ação;São Paulo\n`);
		const decoded = decodeBytesStreaming(bytes, "auto", 1024);
		assert.equal(decoded.detectedEncoding, "UTF-8");
		assert.equal(decoded.fallbackApplied, false);
		assert.ok(decoded.text.includes("Ação;São Paulo"));
	});

	test("late CP1252 diacritic byte after 64 KB triggers Windows-1252 fallback", () => {
		const head = new TextEncoder().encode("Nome;Cidade\n");
		const filler = new Uint8Array(70_000).fill(0x61);
		// CP1252 bytes: "Ação" = 0x41 0xE7 0xE3 0x6F
		const tail = new Uint8Array([
			0x0a, 0x41, 0xe7, 0xe3, 0x6f, 0x3b, 0x53, 0x50,
		]);
		const bytes = new Uint8Array(head.length + filler.length + tail.length);
		bytes.set(head, 0);
		bytes.set(filler, head.length);
		bytes.set(tail, head.length + filler.length);

		const decoded = decodeBytesStreaming(bytes, "auto");
		assert.equal(decoded.detectedEncoding, "Windows-1252");
		assert.equal(decoded.fallbackApplied, true);
		assert.ok(decoded.text.endsWith("\nAção;SP"));
	});

	test("UTF-16 LE and BE BOM payloads decode cleanly", () => {
		const sample = "Data;Descrição\n01/03/2026;Ação São Paulo\n";
		const le = decodeBytesStreaming(encodeUtf16(sample, false), "auto");
		assert.equal(le.detectedEncoding, "UTF-16LE");
		assert.equal(le.bomType, "utf-16le");
		assert.ok(le.text.includes("Ação São Paulo"));

		const be = decodeBytesStreaming(encodeUtf16(sample, true), "auto");
		assert.equal(be.detectedEncoding, "UTF-16BE");
		assert.equal(be.bomType, "utf-16be");
		assert.ok(be.text.includes("Ação São Paulo"));
	});

	test("UTF-32 LE and BE are rejected explicitly without unhandled RangeError in analyzeSpreadsheet", () => {
		const utf32le = new Uint8Array([
			0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00,
		]);
		const utf32be = new Uint8Array([
			0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x41,
		]);

		assert.equal(
			inspectBinaryOrEmpty(utf32le, "le.csv")?.code,
			"UNSUPPORTED_UTF32",
		);
		assert.equal(
			inspectBinaryOrEmpty(utf32be, "be.csv")?.code,
			"UNSUPPORTED_UTF32",
		);
		assert.throws(
			() => decodeBytesStreaming(utf32le, "auto"),
			(err) => err?.code === "UNSUPPORTED_UTF32",
		);
		const res = analyzeSpreadsheet(utf32le, "le.csv");
		assert.equal(res.ok, false);
		assert.equal(res.error.code, "UNSUPPORTED_UTF32");
	});

	test("BOM-less UTF-16 is rejected explicitly instead of decoding as UTF-8 with NUL bytes", () => {
		const utf16NoBom = new Uint8Array([
			0x41, 0x00, 0x3b, 0x00, 0x42, 0x00, 0x0a, 0x00, 0x31, 0x00, 0x3b, 0x00,
			0x32, 0x00,
		]);
		assert.equal(
			inspectBinaryOrEmpty(utf16NoBom, "nobom.csv")?.code,
			"UTF16_NO_BOM",
		);
		const res = analyzeSpreadsheet(utf16NoBom, "nobom.csv");
		assert.equal(res.ok, false);
		assert.equal(res.error.code, "UTF16_NO_BOM");
	});
});

describe("mojibake detection, CP1252 reversal, and false-positive firewall", () => {
	test("reverses standard and CP1252-range double-encoded UTF-8 mojibake", () => {
		const raw =
			"RELAT\u00C3\u201CRIO DE GEST\u00C3\u0192O \u2014 A\u00C3\u00A7\u00C3\u00A3o";
		assert.ok(countMojibakePairs(raw) >= 4);
		assert.equal(repairMojibakeText(raw), "RELATÓRIO DE GESTÃO — Ação");

		const pair = findSampleMojibakePair("Item;A\u00C3\u00A7\u00C3\u00A3o");
		assert.deepEqual(pair, {
			before: "A\u00C3\u00A7\u00C3\u00A3o",
			after: "Ação",
		});
	});

	test("produces zero false positives on valid Portuguese and Spanish diacritics", () => {
		const cleanValues = ["IL Y MARQUÉ…", "Ação", "Cão", "MAÇÃ", "NÃO"];
		for (const val of cleanValues) {
			assert.equal(countMojibakePairs(val), 0, `Unexpected hit on ${val}`);
			assert.equal(
				repairMojibakeText(val),
				val,
				`Unexpected mutation on ${val}`,
			);
		}
	});

	test("resolveMojibakeMode maps explicit modes and legacy boolean cleanly", () => {
		assert.equal(
			resolveMojibakeMode({ mojibakeRepairMode: "detect_only" }),
			"detect_only",
		);
		assert.equal(resolveMojibakeMode({ repairDoubleAccents: false }), "off");
		assert.equal(
			resolveMojibakeMode({ repairDoubleAccents: true }),
			"apply_high_precision",
		);
	});
});
