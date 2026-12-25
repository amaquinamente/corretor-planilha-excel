/**
 * Client facade managing a same-origin ES-module Web Worker with deterministic
 * main-thread async-yield fallback when Workers are unavailable or blocked by CSP.
 */
import { analyzeSpreadsheet, exportAnalysisToXlsx } from "../core/analyzer.js";
import { buildSafeXlsxFilename } from "../core/xlsx_writer.js";

function yieldToEventLoop() {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

function stripHeavyFields(analysis) {
	const { allRows, ...light } = analysis;
	return light;
}

/**
 * Creates a spreadsheet engine client backed by a same-origin ES-module Worker,
 * degrading explicitly to a main-thread async-yield executor if Worker creation fails.
 * @param {{ preferWorker?: boolean }} [options]
 */
export function createSpreadsheetClient(options = {}) {
	const preferWorker = options.preferWorker !== false;
	let worker = null;
	let mode = "main-thread-fallback";
	let workerInitError = null;
	let nextReqId = 1;
	let nextSessionId = 1;
	const pending = new Map();
	const fallbackSessions = new Map();

	if (preferWorker && typeof Worker !== "undefined") {
		try {
			worker = new Worker(new URL("./spreadsheet.worker.js", import.meta.url), {
				type: "module",
			});
			mode = "worker";

			worker.onmessage = (event) => {
				const msg = event.data || {};
				const entry = pending.get(msg.id);
				if (!entry) return;
				if (msg.type === "progress") {
					if (entry.onProgress)
						entry.onProgress({
							rowsWritten: msg.rowsWritten,
							totalRows: msg.totalRows,
						});
					return;
				}
				pending.delete(msg.id);
				entry.resolve(msg);
			};

			worker.onerror = (err) => {
				const message =
					err?.message || "Erro fatal no Worker de processamento.";
				for (const [reqId, entry] of pending.entries()) {
					pending.delete(reqId);
					entry.reject(new Error(message));
				}
			};
		} catch (err) {
			worker = null;
			workerInitError = err?.message || "Web Worker indisponível ou bloqueado.";
			mode = "main-thread-fallback";
		}
	}

	function callWorker(payload, transfer = [], onProgress = null) {
		return new Promise((resolve, reject) => {
			const id = nextReqId++;
			pending.set(id, { resolve, reject, onProgress });
			try {
				worker.postMessage({ ...payload, id }, transfer);
			} catch (err) {
				pending.delete(id);
				reject(err);
			}
		});
	}

	async function load(bytes, fileName, overrides = {}) {
		const sessionId = `s_${nextSessionId++}`;
		const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

		if (mode === "worker" && worker) {
			// Copy buffer before transfer so callers retain their original view if needed.
			const copy = u8.slice();
			const res = await callWorker(
				{ type: "load", sessionId, bytes: copy, fileName, overrides },
				[copy.buffer],
			);
			return { ...res, sessionId, mode };
		}

		await yieldToEventLoop();
		const res = analyzeSpreadsheet(u8, fileName, overrides);
		if (!res.ok) {
			return { ok: false, error: res.error, sessionId, mode };
		}
		fallbackSessions.set(sessionId, {
			bytes: u8,
			fileName,
			overrides,
			analysis: res.analysis,
		});
		return {
			ok: true,
			analysis: stripHeavyFields(res.analysis),
			sessionId,
			mode,
		};
	}

	async function reanalyze(sessionId, overrides = {}) {
		if (mode === "worker" && worker) {
			const res = await callWorker({ type: "reanalyze", sessionId, overrides });
			return { ...res, sessionId, mode };
		}

		await yieldToEventLoop();
		const sess = fallbackSessions.get(sessionId);
		if (!sess) {
			return {
				ok: false,
				sessionId,
				mode,
				error: {
					code: "SESSION_NOT_FOUND",
					title: "Sessão de arquivo expirada",
					message: "Recarregue o arquivo para aplicar os novos ajustes.",
				},
			};
		}
		const res = analyzeSpreadsheet(sess.bytes, sess.fileName, overrides);
		if (!res.ok) return { ok: false, error: res.error, sessionId, mode };
		sess.overrides = overrides;
		sess.analysis = res.analysis;
		return {
			ok: true,
			analysis: stripHeavyFields(res.analysis),
			sessionId,
			mode,
		};
	}

	async function exportXlsx(sessionId, overrides, exportOpts = {}) {
		if (mode === "worker" && worker) {
			const res = await callWorker(
				{
					type: "exportXlsx",
					sessionId,
					overrides,
					compressionLevel: exportOpts.compressionLevel,
				},
				[],
				exportOpts.onProgress || null,
			);
			return { ...res, mode };
		}

		await yieldToEventLoop();
		const sess = fallbackSessions.get(sessionId);
		if (!sess || !sess.analysis) {
			return {
				ok: false,
				mode,
				error: {
					code: "SESSION_NOT_FOUND",
					title: "Nenhuma planilha carregada",
					message: "Carregue um arquivo antes de exportar para .xlsx.",
				},
			};
		}
		try {
			const exported = exportAnalysisToXlsx(
				sess.analysis,
				overrides || sess.overrides,
				exportOpts,
			);
			return {
				ok: true,
				mode,
				fileName: buildSafeXlsxFilename(sess.fileName),
				...exported,
			};
		} catch (err) {
			return {
				ok: false,
				mode,
				error: {
					code: err?.code || "EXPORT_EXCEPTION",
					title: "Falha ao gerar arquivo .xlsx",
					message: err?.message || "Erro inesperado durante a exportação.",
				},
			};
		}
	}

	async function dispose(sessionId) {
		if (mode === "worker" && worker) {
			await callWorker({ type: "dispose", sessionId });
			return;
		}
		fallbackSessions.delete(sessionId);
	}

	function destroy() {
		if (worker) {
			worker.terminate();
			worker = null;
		}
		for (const [reqId, entry] of pending.entries()) {
			pending.delete(reqId);
			entry.reject(new Error("Spreadsheet client destroyed."));
		}
		fallbackSessions.clear();
	}

	return {
		get mode() {
			return mode;
		},
		get workerInitError() {
			return workerInitError;
		},
		load,
		reanalyze,
		exportXlsx,
		dispose,
		destroy,
	};
}
