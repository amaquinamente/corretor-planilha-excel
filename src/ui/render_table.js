/**
 * Spreadsheet preview grid renderers ("Depois" and "Antes") using safe DOM APIs
 * and Wave 2 core helpers (zero innerHTML sinks, zero duplicated classifiers).
 */
import { simulateExcelBrokenCell } from "../core/diagnostics.js";
import {
	excelColLetters,
	formatPtBrNumber,
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	isPhoneLike,
	parseBrNumber,
	RE_DFE_44,
	RE_LEADING_ZERO_INT,
	RE_LONG_INT,
	RE_SLASH_DATE,
} from "../core/identifiers.js";
import { createEl } from "./dom.js";
import { createLockSmallIcon } from "./icons.js";

function taggedMonoContent(val, tagText) {
	return [
		createEl("span", "mono", val),
		createEl("span", "cell-inline-tag", tagText),
	];
}

function formatNumberCell(val) {
	if (RE_DFE_44.test(val.toUpperCase())) {
		const brokenSci = `${val.charAt(0)},${val.slice(1, 3)}E+43`;
		return {
			nodes: taggedMonoContent(brokenSci, "Perde dígitos como número!"),
			cssClass: "cell-warn",
			alignRight: true,
		};
	}
	if (RE_LEADING_ZERO_INT.test(val)) {
		const lostZero = val.replace(/^0+/, "") || "0";
		return {
			nodes: taggedMonoContent(lostZero, "Perde zero inicial!"),
			cssClass: "cell-warn",
			alignRight: true,
		};
	}
	const num = parseBrNumber(val);
	if (num !== null) {
		return {
			nodes: [createEl("span", "mono", formatPtBrNumber(num))],
			cssClass: /R\$/i.test(val) ? "cell-repaired" : "",
			alignRight: true,
		};
	}
	return null;
}

function formatDateCell(val, col, overrides) {
	const dm = val.match(RE_SLASH_DATE);
	if (!dm || (col.autoKind !== "date" && col.effectiveType !== "date")) {
		return null;
	}
	if (col.hasAmbiguousDates && col.overrideRule !== "date") {
		if (overrides.dateOrder === "text-safe") {
			return {
				nodes: [createEl("span", "mono", val)],
				cssClass: "cell-protected",
				alignRight: false,
			};
		}
		if (overrides.dateOrder === "mdy") {
			const swapped = `${dm[2]}/${dm[1]}/${dm[3]}`;
			return {
				nodes: taggedMonoContent(swapped, "Convertida EUA→BR"),
				cssClass: "cell-repaired",
				alignRight: false,
			};
		}
	}
	return {
		nodes: [createEl("span", "mono", val)],
		cssClass: col.hasAmbiguousDates ? "cell-repaired" : "",
		alignRight: false,
	};
}

function formatLockedTextCell(val, accentFixed) {
	if (RE_LEADING_ZERO_INT.test(val)) {
		const zMatch = val.match(/^(0+)(\d*)$/);
		const mono = createEl("span", "mono");
		mono.appendChild(createEl("span", "leading-zero", zMatch[1]));
		mono.appendChild(document.createTextNode(zMatch[2]));
		return { nodes: [mono], cssClass: "cell-protected", alignRight: false };
	}
	if (RE_DFE_44.test(val.toUpperCase()) || RE_LONG_INT.test(val)) {
		return {
			nodes: [createEl("span", "mono", val)],
			cssClass: "cell-protected",
			alignRight: false,
		};
	}
	return {
		nodes: [createEl("span", "mono", val)],
		cssClass: accentFixed ? "cell-repaired" : "cell-protected",
		alignRight: false,
	};
}

function buildAfterCellSpec(rawVal, unrepairedVal, col, overrides) {
	const val = (rawVal || "").trim();
	const origVal = (unrepairedVal || "").trim();
	const accentFixed = val !== origVal;

	if (!val) {
		return {
			nodes: [],
			cssClass: "",
			alignRight: col.effectiveType === "number",
		};
	}
	if (isLikelyTruncatedSci(val)) {
		return {
			nodes: taggedMonoContent(val, "Já cortado na origem"),
			cssClass: "cell-err",
			alignRight: false,
		};
	}
	if (isFormulaPrefixRisk(val)) {
		const isProtected = overrides.formulaProtection;
		return {
			nodes: taggedMonoContent(
				val,
				isProtected ? "Texto travado" : "Risco de fórmula",
			),
			cssClass: isProtected ? "cell-protected" : "cell-warn",
			alignRight: false,
		};
	}
	if (col.effectiveType === "number") {
		const numSpec = formatNumberCell(val);
		if (numSpec) return numSpec;
	}
	const dateSpec = formatDateCell(val, col, overrides);
	if (dateSpec) return dateSpec;
	if (col.isLocked) {
		return formatLockedTextCell(val, accentFixed);
	}
	const node = isPhoneLike(val)
		? createEl("span", "mono", val)
		: document.createTextNode(val);
	return {
		nodes: [node],
		cssClass: accentFixed ? "cell-repaired" : "",
		alignRight: false,
	};
}

function buildAfterHeader(columns, openPopoverCol) {
	const thead = createEl("thead");
	const tr = createEl("tr");
	tr.appendChild(createEl("th", "row-num-cell mono", "#"));

	for (let c = 0; c < columns.length; c++) {
		const col = columns[c];
		const th = createEl("th");
		const wrap = createEl("div", "col-head-wrap");

		const nameSpan = createEl("span", "col-head-name", col.name);
		if (col.headerRepaired) {
			const dot = createEl("span", "col-repaired-dot");
			dot.title = "Acento restaurado no cabeçalho";
			nameSpan.appendChild(dot);
		}
		wrap.appendChild(nameSpan);

		const btnCls = `col-rule-btn${col.isLocked ? " is-locked" : ""}${col.overrideRule !== "auto" ? " is-overridden" : ""}`;
		const btn = createEl("button", btnCls);
		btn.type = "button";
		btn.setAttribute("data-col-idx", String(c));
		btn.setAttribute("aria-haspopup", "dialog");
		btn.setAttribute("aria-expanded", openPopoverCol === c ? "true" : "false");
		if (col.isLocked) btn.appendChild(createLockSmallIcon());
		btn.appendChild(createEl("span", "", col.pillLabel));
		const caret = createEl("span", "", "▾");
		caret.setAttribute("aria-hidden", "true");
		btn.appendChild(caret);

		wrap.appendChild(btn);
		th.appendChild(wrap);
		tr.appendChild(th);
	}

	thead.appendChild(tr);
	return thead;
}

export function renderAfterTable(tableEl, analysis, overrides, viewState) {
	const available = analysis.previewRows.length;
	const limit = viewState.showAllRows ? available : Math.min(25, available);
	const thead = buildAfterHeader(analysis.columns, viewState.openPopoverCol);
	const tbody = createEl("tbody");

	for (let r = 0; r < limit; r++) {
		const tr = createEl("tr");
		tr.appendChild(createEl("td", "row-num-cell mono", String(r + 1)));
		const row = analysis.previewRows[r];
		const rawRow = analysis.rawPreviewRows[r] || [];

		for (let c = 0; c < analysis.columns.length; c++) {
			const spec = buildAfterCellSpec(
				row[c],
				rawRow[c],
				analysis.columns[c],
				overrides,
			);
			const tdClasses = [];
			if (spec.cssClass) tdClasses.push(spec.cssClass);
			if (spec.alignRight) tdClasses.push("align-right");
			const td = createEl("td", tdClasses.join(" "));
			for (const node of spec.nodes) td.appendChild(node);
			tr.appendChild(td);
		}
		tbody.appendChild(tr);
	}

	tableEl.replaceChildren(thead, tbody);
	return { shownCount: limit, totalCount: analysis.totalDataRows, available };
}

function buildBeforeReasonText(a) {
	const reasons = [];
	if (a.effectiveDelimiter !== ";") {
		reasons.push(
			"o Excel em português espera ponto e vírgula (;) e junta ou quebra as colunas nos lugares errados",
		);
	}
	if (a.skippedRowsAbove > 0) {
		reasons.push(
			`as ${a.skippedRowsAbove} linhas do topo do sistema ficam misturadas acima do cabeçalho`,
		);
	}
	if (a.doubleAccentCount > 0) {
		reasons.push("os acentos aparecem corrompidos (AÃ§Ã£o)");
	}
	if (a.lockedColumnsCount > 0) {
		reasons.push("zeros à esquerda somem e chaves longas viram 3,52E+43");
	}
	if (a.hasPreTruncatedSci) {
		reasons.push(
			"os valores 3,52E+43 já vieram cortados no arquivo salvo anteriormente",
		);
	}
	return `Como o Excel abre este arquivo no duplo clique: ${
		reasons.length
			? `${reasons.join(", ")}.`
			: "sem proteção de tipos de coluna."
	}`;
}

export function renderBeforeTable(tableEl, contextTextEl, analysis, viewState) {
	const excelRowsAll = analysis.beforePreviewRows || [];
	const limit = viewState.showAllRows
		? excelRowsAll.length
		: Math.min(25, excelRowsAll.length);
	const visibleRows = excelRowsAll.slice(0, limit);

	let maxExcelCols = 1;
	for (const row of visibleRows) {
		if (row.length > maxExcelCols) maxExcelCols = row.length;
	}

	contextTextEl.textContent = buildBeforeReasonText(analysis);

	const thead = createEl("thead");
	const hTr = createEl("tr");
	hTr.appendChild(createEl("th", "row-num-cell mono", "#"));
	for (let c = 0; c < maxExcelCols; c++) {
		const th = createEl("th");
		th.appendChild(
			createEl("span", "col-head-name mono", `Coluna ${excelColLetters(c)}`),
		);
		hTr.appendChild(th);
	}
	thead.appendChild(hTr);

	const tbody = createEl("tbody");
	for (let r = 0; r < visibleRows.length; r++) {
		const tr = createEl("tr");
		tr.appendChild(createEl("td", "row-num-cell mono", String(r + 1)));
		const eRow = visibleRows[r];
		const isExtraMetaRow = r < analysis.skippedRowsAbove;
		for (let c = 0; c < maxExcelCols; c++) {
			const rawCell = eRow[c] !== undefined ? eRow[c] : "";
			const sim = simulateExcelBrokenCell(rawCell);
			const isMergedCommaDamage =
				analysis.effectiveDelimiter === "," && rawCell.includes(",");
			const isDamaged =
				sim.broken || isMergedCommaDamage || (isExtraMetaRow && rawCell !== "");
			tr.appendChild(
				createEl("td", isDamaged ? "cell-err mono" : "mono", sim.display),
			);
		}
		tbody.appendChild(tr);
	}

	tableEl.replaceChildren(thead, tbody);
	return {
		shownCount: limit,
		totalCount: excelRowsAll.length,
		available: excelRowsAll.length,
	};
}
