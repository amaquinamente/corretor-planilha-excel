/**
 * Byte inspection, chunked streaming fatal UTF-8 decoding (with explicit UTF-32
 * rejection and WHATWG windows-1252 fallback), and double-encoded mojibake
 * detection/reversal with zero false positives on valid Portuguese/Spanish text.
 */

const CP1252_EXTRA_TO_BYTE = new Map([
	[0x20ac, 0x80],
	[0x201a, 0x82],
	[0x0192, 0x83],
	[0x201e, 0x84],
	[0x2026, 0x85],
	[0x2020, 0x86],
	[0x2021, 0x87],
	[0x02c6, 0x88],
	[0x2030, 0x89],
	[0x0160, 0x8a],
	[0x2039, 0x8b],
	[0x0152, 0x8c],
	[0x017d, 0x8e],
	[0x2018, 0x91],
	[0x2019, 0x92],
	[0x201c, 0x93],
	[0x201d, 0x94],
	[0x2022, 0x95],
	[0x2013, 0x96],
	[0x2014, 0x97],
	[0x02dc, 0x98],
	[0x2122, 0x99],
	[0x0161, 0x9a],
	[0x203a, 0x9b],
	[0x0153, 0x9c],
	[0x017e, 0x9e],
	[0x0178, 0x9f],
]);

// Matches CP1252-decoded 2-byte UTF-8 lead bytes (0xC2, 0xC3) followed by a valid
// continuation byte (0x80..0xBF, mapped through CP1252 printable glyphs), or
// 3-byte UTF-8 lead byte (0xE2) followed by two continuation bytes.
const CONT_CHAR =
	"[\\u0080-\\u00BF\\u20AC\\u201A\\u0192\\u201E\\u2026\\u2020\\u2021\\u02C6\\u2030\\u0160\\u2039\\u0152\\u017D\\u2018\\u2019\\u201C\\u201D\\u2022\\u2013\\u2014\\u02DC\\u2122\\u0161\\u203A\\u0153\\u017E\\u0178]";
const MOJIBAKE_SEQ_RE = new RegExp(
	`(?:[\\u00C2\\u00C3]${CONT_CHAR}|\\u00E2${CONT_CHAR}{2})+`,
	"g",
);
const MOJIBAKE_UNIT_RE = new RegExp(
	`(?:[\\u00C2\\u00C3]${CONT_CHAR}|\\u00E2${CONT_CHAR}{2})`,
	"g",
);

const DEFAULT_DECODE_CHUNK_BYTES = 65536;
const FATAL_UTF8_SCALAR = new TextDecoder("utf-8", {
	fatal: true,
	ignoreBOM: false,
});

const BINARY_SIGNATURES = [
	{
		match: (b) =>
			b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,
		code: "BINARY_PDF",
		title: "Este arquivo é um documento PDF, e não uma planilha em texto",
		message: (fn) =>
			`Não é possível ler "${fn}" como planilha exportada. Volte ao sistema, banco ou portal e escolha exportar em formato .csv ou .txt.`,
	},
	{
		match: (b) =>
			b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
		code: "BINARY_PNG",
		title: "Este arquivo é uma imagem (PNG)",
		message: (fn) =>
			`O arquivo "${fn}" é uma imagem e não contém células de planilha. Escolha um arquivo .csv, .txt ou .tsv exportado.`,
	},
	{
		match: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
		code: "BINARY_JPEG",
		title: "Este arquivo é uma imagem (JPEG)",
		message: (fn) =>
			`O arquivo "${fn}" é uma foto/imagem. Selecione o relatório original exportado em formato .csv, .txt ou .tsv.`,
	},
];

function charToCp1252Byte(ch) {
	const code = ch.charCodeAt(0);
	if (code <= 0xff) return code;
	const mapped = CP1252_EXTRA_TO_BYTE.get(code);
	return mapped === undefined ? -1 : mapped;
}

function hasC1Control(str) {
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (code >= 0x80 && code <= 0x9f) return true;
	}
	return false;
}

/**
 * Detects BOM prefix on raw bytes, checking 4-byte UTF-32 signatures before 2-byte UTF-16.
 */
export function detectBom(bytes) {
	if (!bytes || bytes.length < 2) return null;
	if (
		bytes.length >= 4 &&
		bytes[0] === 0x00 &&
		bytes[1] === 0x00 &&
		bytes[2] === 0xfe &&
		bytes[3] === 0xff
	) {
		return "utf-32be";
	}
	if (
		bytes.length >= 4 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xfe &&
		bytes[2] === 0x00 &&
		bytes[3] === 0x00
	) {
		return "utf-32le";
	}
	if (
		bytes.length >= 3 &&
		bytes[0] === 0xef &&
		bytes[1] === 0xbb &&
		bytes[2] === 0xbf
	) {
		return "utf-8";
	}
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
	return null;
}

function checkMagicHeaders(bytes, fileName) {
	if (bytes.length < 4) return null;
	for (const sig of BINARY_SIGNATURES) {
		if (sig.match(bytes)) {
			return {
				code: sig.code,
				title: sig.title,
				message: sig.message(fileName),
			};
		}
	}
	if (
		bytes[0] === 0x50 &&
		bytes[1] === 0x4b &&
		bytes[2] === 0x03 &&
		bytes[3] === 0x04
	) {
		const isExcelExt = /\.(xlsx|xlsm|ods)$/i.test(fileName);
		return {
			code: isExcelExt ? "ALREADY_OOXML" : "BINARY_ZIP",
			title: isExcelExt
				? "Este arquivo já está em formato fechado (.xlsx) ou compactado"
				: "Arquivo compactado (ZIP) ou binário não suportado",
			message: isExcelExt
				? "Para recuperar zeros à esquerda e acentos, carregue o arquivo original exportado pelo sistema (.csv, .txt ou .tsv) antes de salvá-lo no Excel."
				: "Descompacte o arquivo primeiro e selecione a planilha exportada (.csv, .txt ou .tsv) que está dentro dele.",
		};
	}
	return null;
}

function checkBinaryControlBytes(bytes, fileName) {
	const sampleLen = Math.min(bytes.length, 2048);
	let nullCount = 0;
	let weirdControlCount = 0;
	for (let i = 0; i < sampleLen; i++) {
		const b = bytes[i];
		if (b === 0) nullCount++;
		else if (b < 9 || (b > 13 && b < 32 && b !== 27)) weirdControlCount++;
	}
	const looksUtf16NoBom =
		nullCount > sampleLen * 0.22 && weirdControlCount < sampleLen * 0.03;
	if (looksUtf16NoBom) {
		return {
			code: "UTF16_NO_BOM",
			title: "Arquivo UTF-16 sem marcação de ordem de bytes (BOM)",
			message: `O arquivo "${fileName}" parece estar em UTF-16 sem BOM, o que impede saber com certeza se é LE ou BE sem risco de corromper caracteres. Exporte novamente como UTF-8, Windows-1252 ou UTF-16 com BOM.`,
		};
	}
	if (nullCount > 2 || weirdControlCount > sampleLen * 0.08) {
		return {
			code: "BINARY_UNKNOWN",
			title: "Formato de arquivo binário não reconhecido",
			message: `O arquivo "${fileName}" não parece ser uma planilha de texto (.csv, .txt ou .tsv). Exporte novamente a planilha no sistema de origem.`,
		};
	}
	return null;
}

/**
 * Checks whether raw bytes represent an empty, binary, archive, image, PDF, or UTF-32 payload.
 * Returns null when the bytes appear safe to decode as delimited text.
 */
export function inspectBinaryOrEmpty(bytes, fileName) {
	if (!bytes || bytes.length === 0) {
		return {
			code: "EMPTY_FILE",
			title: "O arquivo selecionado está vazio",
			message: `O arquivo "${fileName}" não contém nenhum dado (0 bytes). Verifique se a exportação foi concluída no seu sistema antes de tentar novamente.`,
		};
	}
	const bom = detectBom(bytes);
	if (bom === "utf-32be" || bom === "utf-32le") {
		return {
			code: "UNSUPPORTED_UTF32",
			title: "Codificação UTF-32 não suportada pelo navegador",
			message: `O arquivo "${fileName}" está salvo em ${bom.toUpperCase()}. Salve ou exporte novamente como UTF-8, Windows-1252 ou UTF-16 antes de carregar aqui.`,
		};
	}
	const magicErr = checkMagicHeaders(bytes, fileName);
	if (magicErr) return magicErr;
	if (bom === "utf-16le" || bom === "utf-16be") return null;
	return checkBinaryControlBytes(bytes, fileName);
}

function decodeChunked(bytes, label, fatal, chunkSize) {
	const decoder = new TextDecoder(label, { fatal, ignoreBOM: false });
	const parts = [];
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const end = Math.min(offset + chunkSize, bytes.length);
		const textPart = decoder.decode(bytes.subarray(offset, end), {
			stream: true,
		});
		if (textPart) parts.push(textPart);
	}
	const tail = decoder.decode();
	if (tail) parts.push(tail);
	return parts.join("");
}

function inspectSingleByteRanges(bytes) {
	let hasC1Range = false;
	let hasHighLatin = false;
	let hasNonAscii = false;
	for (let i = 0; i < bytes.length; i++) {
		const b = bytes[i];
		if (b < 0x80) continue;
		hasNonAscii = true;
		if (b <= 0x9f) {
			hasC1Range = true;
			break;
		}
		hasHighLatin = true;
	}
	return { hasNonAscii, hasC1Range, hasHighLatin };
}

function decodeUtf16(bytes, bom, chunkSize) {
	const label = bom === "utf-16be" ? "utf-16be" : "utf-16le";
	return {
		text: decodeChunked(bytes, label, false, chunkSize),
		detectedEncoding: bom === "utf-16be" ? "UTF-16BE" : "UTF-16LE",
		bomType: bom,
		fallbackApplied: false,
		encodingAssumptionNote: bom
			? null
			: "Arquivo lido como UTF-16LE sem marcação BOM; confirme se os acentos estão legíveis.",
		hasNonAsciiBytes: true,
	};
}

function decodeForcedUtf8(bytes, bom, chunkSize) {
	const ranges = inspectSingleByteRanges(bytes);
	let invalidBytesDetected = false;
	let text;
	try {
		text = decodeChunked(bytes, "utf-8", true, chunkSize);
	} catch (e) {
		if (!(e instanceof TypeError)) throw e;
		invalidBytesDetected = true;
		text = decodeChunked(bytes, "utf-8", false, chunkSize);
	}
	return {
		text,
		detectedEncoding: "UTF-8",
		bomType: bom,
		fallbackApplied: false,
		encodingAssumptionNote: invalidBytesDetected
			? 'Forçado UTF-8, mas há bytes inválidos substituídos por "\uFFFD". Tente Windows-1252.'
			: null,
		hasNonAsciiBytes: ranges.hasNonAscii,
	};
}

function decodeAutoUtf8OrCp1252(bytes, bom, chunkSize) {
	const ranges = inspectSingleByteRanges(bytes);
	try {
		const text = decodeChunked(bytes, "utf-8", true, chunkSize);
		return {
			text,
			detectedEncoding: "UTF-8",
			bomType: bom,
			fallbackApplied: false,
			encodingAssumptionNote: !ranges.hasNonAscii
				? "Apenas caracteres ASCII encontrados (compatível com UTF-8 e Windows-1252)."
				: null,
			hasNonAsciiBytes: ranges.hasNonAscii,
		};
	} catch (e) {
		if (!(e instanceof TypeError)) throw e;
		const text = decodeChunked(bytes, "windows-1252", false, chunkSize);
		return {
			text,
			detectedEncoding: "Windows-1252",
			bomType: bom,
			fallbackApplied: true,
			encodingAssumptionNote:
				ranges.hasHighLatin && !ranges.hasC1Range
					? "Bytes fora do padrão UTF-8 detectados; aplicado Windows-1252 (idêntico ao ISO-8859-1 nesta faixa de bytes)."
					: "Bytes fora do padrão UTF-8 detectados; aplicado Windows-1252 automaticamente.",
			hasNonAsciiBytes: ranges.hasNonAscii,
		};
	}
}

/**
 * Decodes raw bytes using chunked streaming TextDecoder.
 * Rejects UTF-32 BOMs explicitly before calling TextDecoder.
 */
export function decodeBytesStreaming(
	bytes,
	encodingOverride = "auto",
	chunkSize = DEFAULT_DECODE_CHUNK_BYTES,
) {
	const bom = detectBom(bytes);
	if (bom === "utf-32be" || bom === "utf-32le") {
		const err = new RangeError(
			`Unsupported UTF-32 encoding (${bom.toUpperCase()}).`,
		);
		err.code = "UNSUPPORTED_UTF32";
		throw err;
	}
	const effectiveChunk = Math.max(1024, chunkSize | 0);
	const isUtf16Bom = bom === "utf-16le" || bom === "utf-16be";
	if (
		encodingOverride === "utf-16" ||
		(encodingOverride === "auto" && isUtf16Bom)
	) {
		return decodeUtf16(bytes, bom, effectiveChunk);
	}
	if (encodingOverride === "windows-1252") {
		const ranges = inspectSingleByteRanges(bytes);
		return {
			text: decodeChunked(bytes, "windows-1252", false, effectiveChunk),
			detectedEncoding: "Windows-1252",
			bomType: bom,
			fallbackApplied: false,
			encodingAssumptionNote:
				ranges.hasHighLatin && !ranges.hasC1Range
					? "Arquivo lido manualmente como Windows-1252 (compatível com ISO-8859-1 na faixa 0xA0–0xFF)."
					: null,
			hasNonAsciiBytes: ranges.hasNonAscii,
		};
	}
	if (encodingOverride === "utf-8") {
		return decodeForcedUtf8(bytes, bom, effectiveChunk);
	}
	return decodeAutoUtf8OrCp1252(bytes, bom, effectiveChunk);
}

function tryDecodeCp1252MojibakeSeq(seq) {
	const buf = new Uint8Array(seq.length);
	for (let i = 0; i < seq.length; i++) {
		const b = charToCp1252Byte(seq.charAt(i));
		if (b < 0) return seq;
		buf[i] = b;
	}
	try {
		const decoded = FATAL_UTF8_SCALAR.decode(buf);
		if (!decoded || decoded.includes("\ufffd") || hasC1Control(decoded)) {
			return seq;
		}
		return decoded;
	} catch {
		return seq;
	}
}

/**
 * Counts candidate double-encoded UTF-8-as-CP1252 mojibake sequences that decode
 * strictly as valid UTF-8 without producing C1 control chars.
 */
export function countMojibakePairs(text) {
	if (!text) return 0;
	let count = 0;
	MOJIBAKE_UNIT_RE.lastIndex = 0;
	let match = MOJIBAKE_UNIT_RE.exec(text);
	while (match !== null) {
		if (tryDecodeCp1252MojibakeSeq(match[0]) !== match[0]) count++;
		match = MOJIBAKE_UNIT_RE.exec(text);
	}
	return count;
}

/**
 * Reverses verified UTF-8-decoded-as-CP1252 mojibake sequences in a string.
 * Leaves valid Portuguese/Spanish/English strings strictly untouched.
 */
export function repairMojibakeText(str) {
	if (!str) return str;
	MOJIBAKE_SEQ_RE.lastIndex = 0;
	if (!MOJIBAKE_SEQ_RE.test(str)) return str;
	MOJIBAKE_SEQ_RE.lastIndex = 0;
	return str.replace(MOJIBAKE_SEQ_RE, (seq) => tryDecodeCp1252MojibakeSeq(seq));
}

/**
 * Extracts one concrete before/after mojibake repair example for preview diffs.
 */
export function findSampleMojibakePair(rawText) {
	if (!rawText) return null;
	const words = rawText.split(/[\s;,|"()]+/);
	for (let i = 0; i < words.length; i++) {
		const w = words[i];
		if (!w || countMojibakePairs(w) === 0) continue;
		const fixed = repairMojibakeText(w);
		if (fixed !== w) return { before: w, after: fixed };
	}
	return null;
}

const VALID_MOJIBAKE_MODES = new Set([
	"off",
	"detect_only",
	"prompt_confirm",
	"apply_high_precision",
]);

/**
 * Normalizes legacy boolean override and explicit mode string into canonical mojibake policy.
 */
export function resolveMojibakeMode(options) {
	if (VALID_MOJIBAKE_MODES.has(options.mojibakeRepairMode)) {
		return options.mojibakeRepairMode;
	}
	if (typeof options.repairDoubleAccents === "boolean") {
		return options.repairDoubleAccents ? "apply_high_precision" : "off";
	}
	return "apply_high_precision";
}
