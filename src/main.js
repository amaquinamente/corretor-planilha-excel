/**
 * Entry module for Corretor de Planilhas para o Excel (100% offline PWA).
 * Registers a fail-closed runtime error surface immediately before bootstrapping
 * the theme controller, ES-module Web Worker client, UI views, and Service Worker.
 */
import { delimiterFullLabel, formatBytes } from "./ui/dom.js";
import {
	createDefaultOverrides,
	getAppElements,
	hasAnyManualCustomization,
} from "./ui/elements.js";
import {
	wireDropzoneAndSamples,
	wireManualControls,
	wireWorkspaceDelegation,
} from "./ui/events.js";
import { closeColumnPopover } from "./ui/popover.js";
import { renderCompareCards } from "./ui/render_compare.js";
import {
	renderAccentDiffPreview,
	renderDiagnosisPills,
	renderExportBar,
} from "./ui/render_summary.js";
import { renderAfterTable, renderBeforeTable } from "./ui/render_table.js";
import { renderWarningsStrip } from "./ui/render_warnings.js";
import { initThemeController } from "./ui/theme.js";
import { createSpreadsheetClient } from "./worker/client.js";

function showRuntimeError(msg) {
	const el = document.getElementById("runtimeErrorBanner");
	if (!el) return;
	el.hidden = false;
	el.textContent = `Erro inesperado ao iniciar a interface local: ${msg}`;
}

window.addEventListener("error", (ev) => {
	showRuntimeError(ev?.message || "Falha de execução no navegador.");
});
window.addEventListener("unhandledrejection", (ev) => {
	const reason = ev?.reason
		? ev.reason.message || String(ev.reason)
		: "Promessa rejeitada.";
	showRuntimeError(reason);
});

initThemeController();

const client = createSpreadsheetClient();
const els = getAppElements();
const state = {
	view: "empty",
	fileError: null,
	sessionId: null,
	fileName: "",
	fileSize: 0,
	proofTab: "after",
	manualOpen: false,
	showAllRows: false,
	openPopoverCol: null,
	exportToast: null,
	exporting: false,
	overrides: createDefaultOverrides(),
};

let currentAnalysis = null;
let loadTimer = null;

function hidePopover() {
	state.openPopoverCol = null;
	closeColumnPopover(els.colRulePopover);
}

function renderViewShell() {
	els.arrivalView.hidden = state.view !== "empty";
	els.loadingView.hidden = state.view !== "loading";
	els.workspaceView.hidden = state.view !== "active";
	if (state.view !== "empty") return;
	if (state.fileError) {
		els.fileErrorBanner.hidden = false;
		els.fileErrorTitle.textContent = state.fileError.title;
		els.fileErrorDesc.textContent = state.fileError.message;
	} else {
		els.fileErrorBanner.hidden = true;
	}
	hidePopover();
}

function syncManualControls(a, o) {
	els.btnToggleManual.setAttribute(
		"aria-expanded",
		state.manualOpen ? "true" : "false",
	);
	els.manualPanel.hidden = !state.manualOpen;
	els.btnResetAuto.hidden = !hasAnyManualCustomization(o);
	els.selectDelimiter.value = a.effectiveDelimiter;
	els.delimiterAutoHint.textContent =
		o.delimiter === "auto"
			? `Detectado automaticamente: ${delimiterFullLabel(a.delimInfo.detected)}`
			: "Definido manualmente pelo usuário";
	els.selectEncoding.value = o.encoding;
	els.checkDoubleAccent.checked = o.repairDoubleAccents;
	renderAccentDiffPreview(els.accentLiveDiff, a, o);
	els.inputHeaderRow.value = String(a.effectiveHeaderRow);
	els.btnHeaderMinus.disabled = a.effectiveHeaderRow <= 1;
	els.btnHeaderPlus.disabled =
		a.effectiveHeaderRow >= Math.max(1, a.rawLinesUnrepaired.length);
	els.headerSkippedNote.textContent =
		a.skippedRowsAbove > 0
			? `${a.skippedRowsAbove}${a.skippedRowsAbove === 1 ? " linha ignorada acima" : " linhas ignoradas acima"}`
			: "Começa na 1ª linha";
	els.checkNoHeader.checked = o.noHeader;
	els.selectDateOrder.value = o.dateOrder;
	els.checkFormulaSafe.checked = o.formulaProtection;
}

function updateGridFooter(shownCount, totalCount, available) {
	const cappedNote =
		state.showAllRows && totalCount > available
			? ` (prévia; exportação .xlsx inclui todas as ${totalCount} linhas)`
			: "";
	els.gridRowCounter.textContent = `Mostrando ${shownCount} de ${totalCount} linhas${cappedNote}`;
	if (available > 25) {
		els.btnToggleAllRows.hidden = false;
		els.btnToggleAllRows.textContent = state.showAllRows
			? "Mostrar apenas as primeiras 25 linhas"
			: `Mostrar todas as ${available} linhas`;
	} else {
		els.btnToggleAllRows.hidden = true;
	}
}

function renderProofView(a, o) {
	const compareCards = a.compareCards || [];
	els.compareCountBadge.textContent = String(compareCards.length);
	for (const tabBtn of [els.tabAfter, els.tabBefore, els.tabCompare]) {
		const active = tabBtn.getAttribute("data-view") === state.proofTab;
		tabBtn.setAttribute("aria-selected", active ? "true" : "false");
	}
	const isTable = state.proofTab !== "compare";
	const isAfter = state.proofTab === "after";
	els.gridLegend.hidden = !isAfter;
	els.afterHintBar.hidden = !isAfter;
	els.beforeContextBar.hidden = state.proofTab !== "before";
	els.gridScrollContainer.hidden = !isTable;
	els.gridFooterBar.hidden = !isTable;
	els.compareContainer.hidden = isTable;

	if (isAfter) {
		els.columnLockedSummary.textContent = `${a.lockedColumnsCount} de ${a.columns.length} colunas protegidas como texto`;
		const s = renderAfterTable(els.sheetTable, a, o, state);
		updateGridFooter(s.shownCount, s.totalCount, s.available);
	} else if (state.proofTab === "before") {
		hidePopover();
		const s = renderBeforeTable(
			els.sheetTable,
			els.beforeContextText,
			a,
			state,
		);
		updateGridFooter(s.shownCount, s.totalCount, s.available);
	} else {
		hidePopover();
		renderCompareCards(els.compareContainer, compareCards);
	}
}

function renderWorkspace() {
	if (state.view !== "active" || !currentAnalysis) return;
	const a = currentAnalysis;
	const o = state.overrides;
	els.activeFileName.textContent = state.fileName;
	els.activeFileMeta.textContent = `${formatBytes(state.fileSize)} · Leitura ${a.detectedEncoding}`;
	renderDiagnosisPills(els.diagnosisPills, a, o);
	renderWarningsStrip(els.warningsStrip, a, o);
	syncManualControls(a, o);
	renderProofView(a, o);
	renderExportBar(els, a, state.exportToast);
}

function failToEmptyState(error) {
	state.view = "empty";
	state.sessionId = null;
	currentAnalysis = null;
	state.fileError = {
		title: error?.title || "Não foi possível ler o arquivo selecionado",
		message: error?.message || "Tente selecionar o arquivo novamente.",
	};
	renderViewShell();
}

async function releaseCurrentSession() {
	if (!state.sessionId) return;
	const oldId = state.sessionId;
	state.sessionId = null;
	try {
		await client.dispose(oldId);
	} catch {
		// Best-effort cleanup for expired/destroyed worker sessions.
	}
}

async function returnToArrival() {
	await releaseCurrentSession();
	state.view = "empty";
	state.fileError = null;
	state.exportToast = null;
	currentAnalysis = null;
	renderViewShell();
}

async function loadBytesIntoWorkspace(bytes, fileName, fileSize) {
	if (loadTimer) clearTimeout(loadTimer);
	hidePopover();
	await releaseCurrentSession();
	state.fileError = null;
	state.fileName = fileName;
	state.fileSize = fileSize;
	state.proofTab = "after";
	state.showAllRows = false;
	state.exportToast = null;
	state.overrides = createDefaultOverrides();
	state.view = "loading";
	els.loadingFileName.textContent = `${fileName} (${formatBytes(fileSize)})`;
	renderViewShell();

	const reduced = window.matchMedia?.(
		"(prefers-reduced-motion: reduce)",
	).matches;
	const start = performance.now();
	let res;
	try {
		res = await client.load(bytes, fileName, state.overrides);
	} catch (err) {
		failToEmptyState({
			title: "Falha ao processar a planilha",
			message: err?.message || "Erro inesperado no processamento local.",
		});
		return;
	}
	if (!res.ok) {
		failToEmptyState(res.error);
		return;
	}
	state.sessionId = res.sessionId;
	currentAnalysis = res.analysis;
	const remaining = Math.max(
		0,
		(reduced ? 30 : 220) - (performance.now() - start),
	);
	loadTimer = setTimeout(() => {
		state.manualOpen = Boolean(
			currentAnalysis &&
				(currentAnalysis.delimInfo.isAmbiguousTie ||
					currentAnalysis.hasAmbiguousDates ||
					currentAnalysis.formulaRiskCellsCount > 0),
		);
		state.view = "active";
		renderViewShell();
		renderWorkspace();
	}, remaining);
}

async function refreshAnalysisAndRender() {
	if (!state.sessionId) return;
	let res;
	try {
		res = await client.reanalyze(state.sessionId, state.overrides);
	} catch (err) {
		failToEmptyState({
			title: "Falha ao atualizar a leitura",
			message: err?.message || "Recarregue o arquivo para continuar.",
		});
		return;
	}
	if (!res.ok) {
		failToEmptyState(res.error);
		return;
	}
	currentAnalysis = res.analysis;
	renderWorkspace();
}

async function handleBrowserFile(file) {
	if (!file) return;
	if (file.size === 0) {
		failToEmptyState({
			title: "O arquivo selecionado está vazio (0 bytes)",
			message: `O arquivo "${file.name}" não possui conteúdo. Exporte o relatório novamente no seu sistema ou banco.`,
		});
		return;
	}
	try {
		const buffer = await file.arrayBuffer();
		await loadBytesIntoWorkspace(new Uint8Array(buffer), file.name, file.size);
	} catch {
		failToEmptyState({
			title: "Falha de leitura local no navegador",
			message: `Verifique se o arquivo "${file.name}" não está bloqueado por outro programa e tente novamente.`,
		});
	}
}

function triggerBlobDownload(bytes, fileName) {
	const blob = new Blob([bytes], {
		type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	});
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = fileName;
	anchor.hidden = true;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleExportXlsx() {
	if (!currentAnalysis || !state.sessionId || state.exporting) return;
	state.exporting = true;
	els.btnExportXlsx.disabled = true;
	try {
		const res = await client.exportXlsx(state.sessionId, state.overrides);
		if (!res.ok) {
			state.exportToast = {
				kind: "err",
				label: res.error?.title || "Falha ao gerar arquivo .xlsx:",
				fileName: "",
				detail: res.error?.message ? ` ${res.error.message}` : "",
			};
		} else {
			triggerBlobDownload(res.bytes, res.fileName);
			const colWord = res.columnsWritten === 1 ? "coluna" : "colunas";
			state.exportToast = {
				kind: "ok",
				label: "Download iniciado:",
				fileName: res.fileName,
				detail: ` · ${res.rowsWritten} linhas, ${res.columnsWritten} ${colWord} (${formatBytes(res.totalZipBytes)}) geradas localmente (0 bytes enviados à internet).`,
			};
		}
	} catch (err) {
		state.exportToast = {
			kind: "err",
			label: "Falha ao gerar arquivo .xlsx:",
			fileName: "",
			detail: ` ${err?.message || "Erro inesperado durante a exportação."}`,
		};
	} finally {
		state.exporting = false;
		els.btnExportXlsx.disabled = false;
		if (currentAnalysis)
			renderExportBar(els, currentAnalysis, state.exportToast);
	}
}

function registerOfflineServiceWorker() {
	if (!("serviceWorker" in navigator)) return;
	if (location.protocol !== "https:" && location.protocol !== "http:") return;
	window.addEventListener("load", () => {
		navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {
			// Registration failure must never break local spreadsheet conversion.
		});
	});
}

const ctx = {
	els,
	state,
	actions: {
		getAnalysis: () => currentAnalysis,
		hidePopover,
		renderViewShell,
		renderWorkspace,
		returnToArrival,
		loadBytesIntoWorkspace,
		refreshAnalysisAndRender,
		handleBrowserFile,
		handleExportXlsx,
	},
};

wireDropzoneAndSamples(ctx);
wireManualControls(ctx);
wireWorkspaceDelegation(ctx);
renderViewShell();
registerOfflineServiceWorker();
