/**
 * Static DOM element registry and default user-override state helpers.
 */

export function createDefaultOverrides() {
	return {
		delimiter: "auto",
		encoding: "auto",
		repairDoubleAccents: true,
		headerRow: "auto",
		noHeader: false,
		dateOrder: "text-safe",
		formulaProtection: true,
		colTypes: {},
	};
}

export function hasAnyManualCustomization(o) {
	if (
		o.delimiter !== "auto" ||
		o.encoding !== "auto" ||
		!o.repairDoubleAccents
	) {
		return true;
	}
	if (o.headerRow !== "auto" || o.noHeader || !o.formulaProtection) return true;
	if (o.dateOrder !== "text-safe") return true;
	return Object.keys(o.colTypes).length > 0;
}

export function getAppElements() {
	return {
		arrivalView: document.getElementById("arrivalView"),
		loadingView: document.getElementById("loadingView"),
		loadingFileName: document.getElementById("loadingFileName"),
		workspaceView: document.getElementById("workspaceView"),
		fileErrorBanner: document.getElementById("fileErrorBanner"),
		fileErrorTitle: document.getElementById("fileErrorTitle"),
		fileErrorDesc: document.getElementById("fileErrorDesc"),
		btnDismissFileError: document.getElementById("btnDismissFileError"),
		fileInput: document.getElementById("fileInput"),
		dropzoneTarget: document.getElementById("dropzoneTarget"),
		activeFileName: document.getElementById("activeFileName"),
		activeFileMeta: document.getElementById("activeFileMeta"),
		btnToggleManual: document.getElementById("btnToggleManual"),
		btnSwitchFile: document.getElementById("btnSwitchFile"),
		diagnosisPills: document.getElementById("diagnosisPills"),
		warningsStrip: document.getElementById("warningsStrip"),
		manualPanel: document.getElementById("manualAdjustmentsPanel"),
		btnResetAuto: document.getElementById("btnResetAuto"),
		selectDelimiter: document.getElementById("selectDelimiter"),
		delimiterAutoHint: document.getElementById("delimiterAutoHint"),
		selectEncoding: document.getElementById("selectEncoding"),
		checkDoubleAccent: document.getElementById("checkDoubleAccent"),
		accentLiveDiff: document.getElementById("accentLiveDiff"),
		btnHeaderMinus: document.getElementById("btnHeaderMinus"),
		btnHeaderPlus: document.getElementById("btnHeaderPlus"),
		inputHeaderRow: document.getElementById("inputHeaderRow"),
		headerSkippedNote: document.getElementById("headerSkippedNote"),
		checkNoHeader: document.getElementById("checkNoHeader"),
		selectDateOrder: document.getElementById("selectDateOrder"),
		checkFormulaSafe: document.getElementById("checkFormulaSafe"),
		tabAfter: document.getElementById("tabAfter"),
		tabBefore: document.getElementById("tabBefore"),
		tabCompare: document.getElementById("tabCompare"),
		compareCountBadge: document.getElementById("compareCountBadge"),
		gridLegend: document.getElementById("gridLegend"),
		afterHintBar: document.getElementById("afterHintBar"),
		columnLockedSummary: document.getElementById("columnLockedSummary"),
		beforeContextBar: document.getElementById("beforeContextBar"),
		beforeContextText: document.getElementById("beforeContextText"),
		gridScrollContainer: document.getElementById("gridScrollContainer"),
		sheetTable: document.getElementById("sheetTable"),
		gridFooterBar: document.getElementById("gridFooterBar"),
		gridRowCounter: document.getElementById("gridRowCounter"),
		btnToggleAllRows: document.getElementById("btnToggleAllRows"),
		compareContainer: document.getElementById("compareContainer"),
		exportToast: document.getElementById("exportToast"),
		exportToastText: document.getElementById("exportToastText"),
		btnCloseToast: document.getElementById("btnCloseToast"),
		exportStatusIcon: document.getElementById("exportStatusIcon"),
		exportSummaryTitle: document.getElementById("exportSummaryTitle"),
		exportSummarySub: document.getElementById("exportSummarySub"),
		btnExportXlsx: document.getElementById("btnExportXlsx"),
		colRulePopover: document.getElementById("colRulePopover"),
	};
}
