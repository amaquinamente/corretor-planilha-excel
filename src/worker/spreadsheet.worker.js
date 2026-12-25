/**
 * Same-origin ES-module Web Worker executing byte decoding, dialect detection,
 * column classification, and streaming fflate `.xlsx` serialization off the main
 * thread under strict CSP (`worker-src 'self'`, zero `blob:` workers).
 */
import { analyzeSpreadsheet, exportAnalysisToXlsx } from "../core/analyzer.js";
import { buildSafeXlsxFilename } from "../core/xlsx_writer.js";

const sessions = new Map();

function stripHeavyFieldsForWire(analysis) {
	const { allRows, ...light } = analysis;
	return light;
}

function postFailure(id, code, title, message) {
	self.postMessage({
		id,
		type: "result",
		ok: false,
		error: { code, title, message },
	});
}

function handleLoad(msg) {
	const bytes =
		msg.bytes instanceof Uint8Array ? msg.bytes : new Uint8Array(msg.bytes);
	const result = analyzeSpreadsheet(bytes, msg.fileName, msg.overrides);
	if (!result.ok) {
		sessions.delete(msg.sessionId);
		self.postMessage({
			id: msg.id,
			type: "result",
			ok: false,
			error: result.error,
		});
		return;
	}
	sessions.set(msg.sessionId, {
		bytes,
		fileName: msg.fileName,
		overrides: msg.overrides || {},
		analysis: result.analysis,
	});
	self.postMessage({
		id: msg.id,
		type: "result",
		ok: true,
		analysis: stripHeavyFieldsForWire(result.analysis),
	});
}

function handleReanalyze(msg) {
	const sess = sessions.get(msg.sessionId);
	if (!sess) {
		postFailure(
			msg.id,
			"SESSION_NOT_FOUND",
			"Sessão de arquivo expirada",
			"Recarregue o arquivo para aplicar os novos ajustes.",
		);
		return;
	}
	const result = analyzeSpreadsheet(sess.bytes, sess.fileName, msg.overrides);
	if (!result.ok) {
		self.postMessage({
			id: msg.id,
			type: "result",
			ok: false,
			error: result.error,
		});
		return;
	}
	sess.overrides = msg.overrides || {};
	sess.analysis = result.analysis;
	self.postMessage({
		id: msg.id,
		type: "result",
		ok: true,
		analysis: stripHeavyFieldsForWire(result.analysis),
	});
}

function handleExportXlsx(msg) {
	const sess = sessions.get(msg.sessionId);
	if (!sess || !sess.analysis) {
		postFailure(
			msg.id,
			"SESSION_NOT_FOUND",
			"Nenhuma planilha carregada",
			"Carregue um arquivo antes de exportar para .xlsx.",
		);
		return;
	}
	const exported = exportAnalysisToXlsx(
		sess.analysis,
		msg.overrides || sess.overrides,
		{
			compressionLevel: msg.compressionLevel,
			onProgress: (p) =>
				self.postMessage({ id: msg.id, type: "progress", ...p }),
		},
	);
	self.postMessage(
		{
			id: msg.id,
			type: "result",
			ok: true,
			fileName: buildSafeXlsxFilename(sess.fileName),
			bytes: exported.bytes,
			totalZipBytes: exported.totalZipBytes,
			rowsWritten: exported.rowsWritten,
			columnsWritten: exported.columnsWritten,
		},
		[exported.bytes.buffer],
	);
}

const HANDLERS = {
	load: handleLoad,
	reanalyze: handleReanalyze,
	exportXlsx: handleExportXlsx,
	dispose: (msg) => {
		sessions.delete(msg.sessionId);
		self.postMessage({ id: msg.id, type: "result", ok: true });
	},
};

self.onmessage = (event) => {
	const msg = event.data || {};
	const handler = HANDLERS[msg.type];
	if (!handler) {
		postFailure(
			msg.id,
			"UNKNOWN_MESSAGE",
			"Operação interna não reconhecida",
			`Tipo de mensagem inválido: ${String(msg.type)}.`,
		);
		return;
	}
	try {
		handler(msg);
	} catch (err) {
		postFailure(
			msg.id,
			err?.code || "WORKER_EXCEPTION",
			"Falha no processamento local",
			err?.message || "Erro inesperado ao processar a planilha.",
		);
	}
};
