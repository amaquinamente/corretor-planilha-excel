/**
 * Event-binding layer connecting DOM controls to spreadsheet session callbacks.
 */
import { DEMO_SCENARIOS } from "../core/samples.js";
import { createDefaultOverrides } from "./elements.js";
import { openColumnPopover } from "./popover.js";
import { renderExportBar } from "./render_summary.js";

export function wireDropzoneAndSamples(ctx) {
	const { els, state, actions } = ctx;
	els.dropzoneTarget.addEventListener("click", () => {
		els.fileInput.value = "";
		els.fileInput.click();
	});
	els.dropzoneTarget.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter" || ev.key === " ") {
			ev.preventDefault();
			els.fileInput.value = "";
			els.fileInput.click();
		}
	});
	els.fileInput.addEventListener("change", () => {
		if (els.fileInput.files?.[0]) {
			actions.handleBrowserFile(els.fileInput.files[0]);
		}
	});
	for (const evtName of ["dragenter", "dragover"]) {
		els.dropzoneTarget.addEventListener(evtName, (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			els.dropzoneTarget.classList.add("is-dragover");
		});
	}
	for (const evtName of ["dragleave", "drop"]) {
		els.dropzoneTarget.addEventListener(evtName, (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			els.dropzoneTarget.classList.remove("is-dragover");
		});
	}
	els.dropzoneTarget.addEventListener("drop", (ev) => {
		if (ev.dataTransfer?.files?.[0]) {
			actions.handleBrowserFile(ev.dataTransfer.files[0]);
		}
	});
	els.btnDismissFileError.addEventListener("click", () => {
		state.fileError = null;
		actions.renderViewShell();
		els.fileInput.value = "";
		els.fileInput.click();
	});
	for (const btn of document.querySelectorAll("[data-sample]")) {
		btn.addEventListener("click", () => {
			const scenario = DEMO_SCENARIOS[btn.getAttribute("data-sample")];
			if (!scenario) return;
			const bytes = scenario.buildBytes();
			actions.loadBytesIntoWorkspace(bytes, scenario.fileName, bytes.length);
		});
	}
}

export function wireManualControls(ctx) {
	const { els, state, actions } = ctx;
	const applyOverride = (mutator) => {
		mutator();
		state.exportToast = null;
		actions.refreshAnalysisAndRender();
	};
	els.btnSwitchFile.addEventListener("click", () => actions.returnToArrival());
	els.btnToggleManual.addEventListener("click", () => {
		state.manualOpen = !state.manualOpen;
		actions.renderWorkspace();
	});
	els.btnResetAuto.addEventListener("click", () =>
		applyOverride(() => {
			state.overrides = createDefaultOverrides();
		}),
	);
	els.selectDelimiter.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.delimiter = ev.target.value;
		}),
	);
	els.selectEncoding.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.encoding = ev.target.value;
		}),
	);
	els.checkDoubleAccent.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.repairDoubleAccents = ev.target.checked;
		}),
	);
	els.btnHeaderMinus.addEventListener("click", () => {
		const a = actions.getAnalysis();
		if (!a || a.effectiveHeaderRow <= 1) return;
		applyOverride(() => {
			state.overrides.headerRow = a.effectiveHeaderRow - 1;
		});
	});
	els.btnHeaderPlus.addEventListener("click", () => {
		const a = actions.getAnalysis();
		if (!a || a.effectiveHeaderRow >= a.rawLinesUnrepaired.length) return;
		applyOverride(() => {
			state.overrides.headerRow = a.effectiveHeaderRow + 1;
		});
	});
	els.inputHeaderRow.addEventListener("change", (ev) => {
		const v = Number.parseInt(ev.target.value, 10);
		if (!Number.isNaN(v) && v >= 1) {
			applyOverride(() => {
				state.overrides.headerRow = v;
			});
		}
	});
	els.checkNoHeader.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.noHeader = ev.target.checked;
		}),
	);
	els.selectDateOrder.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.dateOrder = ev.target.value;
		}),
	);
	els.checkFormulaSafe.addEventListener("change", (ev) =>
		applyOverride(() => {
			state.overrides.formulaProtection = ev.target.checked;
		}),
	);
}

export function wireWorkspaceDelegation(ctx) {
	const { els, state, actions } = ctx;
	els.warningsStrip.addEventListener("click", (ev) => {
		const btn = ev.target.closest("button");
		if (!btn) return;
		if (btn.getAttribute("data-action") === "reload-original") {
			actions.returnToArrival();
			return;
		}
		const setDelim = btn.getAttribute("data-set-delim");
		const setDate = btn.getAttribute("data-set-date");
		const setFormula = btn.getAttribute("data-set-formula");
		if (setDelim !== null) state.overrides.delimiter = setDelim;
		else if (setDate !== null) state.overrides.dateOrder = setDate;
		else if (setFormula !== null) {
			state.overrides.formulaProtection = setFormula === "on";
		} else return;
		state.exportToast = null;
		actions.refreshAnalysisAndRender();
	});
	for (const tabBtn of [els.tabAfter, els.tabBefore, els.tabCompare]) {
		tabBtn.addEventListener("click", () => {
			state.proofTab = tabBtn.getAttribute("data-view");
			actions.renderWorkspace();
		});
	}
	els.btnToggleAllRows.addEventListener("click", () => {
		state.showAllRows = !state.showAllRows;
		actions.renderWorkspace();
	});
	els.sheetTable.addEventListener("click", (ev) => {
		const pillBtn = ev.target.closest("[data-col-idx]");
		if (!pillBtn) return;
		ev.stopPropagation();
		const colIdx = Number(pillBtn.getAttribute("data-col-idx"));
		if (state.openPopoverCol === colIdx && !els.colRulePopover.hidden) {
			actions.hidePopover();
			actions.renderWorkspace();
		} else if (
			openColumnPopover(
				els.colRulePopover,
				actions.getAnalysis(),
				colIdx,
				pillBtn,
			)
		) {
			state.openPopoverCol = colIdx;
		}
	});
	els.colRulePopover.addEventListener("click", (ev) => {
		const optBtn = ev.target.closest("[data-col-rule]");
		if (!optBtn || state.openPopoverCol === null) return;
		const chosenRule = optBtn.getAttribute("data-col-rule");
		if (chosenRule === "auto") {
			delete state.overrides.colTypes[state.openPopoverCol];
		} else {
			state.overrides.colTypes[state.openPopoverCol] = chosenRule;
		}
		state.exportToast = null;
		actions.hidePopover();
		actions.refreshAnalysisAndRender();
	});
	document.addEventListener("click", (ev) => {
		if (
			state.openPopoverCol !== null &&
			!els.colRulePopover.contains(ev.target)
		) {
			actions.hidePopover();
		}
	});
	document.addEventListener("keydown", (ev) => {
		if (ev.key === "Escape" && state.openPopoverCol !== null) {
			actions.hidePopover();
		}
	});
	els.gridScrollContainer.addEventListener(
		"scroll",
		() => {
			if (state.openPopoverCol !== null) actions.hidePopover();
		},
		{ passive: true },
	);
	window.addEventListener("resize", () => {
		if (state.openPopoverCol !== null) actions.hidePopover();
	});
	els.btnExportXlsx.addEventListener("click", actions.handleExportXlsx);
	els.btnCloseToast.addEventListener("click", () => {
		state.exportToast = null;
		const a = actions.getAnalysis();
		if (a) renderExportBar(els, a, null);
	});
}
