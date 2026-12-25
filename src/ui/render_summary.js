/**
 * Diagnosis summary pills and sticky export bar renderers (zero innerHTML sinks).
 */
import { createEl, delimiterHumanName } from "./dom.js";
import { createAlertCircleIcon, createCheckIcon } from "./icons.js";

function createPill(text, variant = "") {
	return createEl("span", `status-pill${variant ? ` ${variant}` : ""}`, text);
}

function buildDelimiterPill(analysis, overrides) {
	const delimWarn =
		analysis.delimInfo.isAmbiguousTie && overrides.delimiter === "auto";
	const pill = createPill(
		`Separador ${overrides.delimiter === "auto" ? "detectado" : "escolhido"}: `,
		delimWarn ? "is-warn" : "",
	);
	pill.appendChild(
		createEl("strong", "mono", delimiterHumanName(analysis.effectiveDelimiter)),
	);
	return pill;
}

export function renderDiagnosisPills(container, analysis, overrides) {
	const frag = document.createDocumentFragment();

	if (analysis.hasPreTruncatedSci) {
		frag.appendChild(
			createPill(
				"Contém células já cortadas na origem (ex.: 3,52E+43)",
				"is-err",
			),
		);
	}
	if (analysis.accentsWereRestored && analysis.doubleAccentCount > 0) {
		frag.appendChild(createPill("Acentos restaurados", "is-ok"));
	} else if (analysis.doubleAccentCount > 0 && !overrides.repairDoubleAccents) {
		frag.appendChild(createPill("Acentos duplicados sem reparo", "is-warn"));
	}

	frag.appendChild(buildDelimiterPill(analysis, overrides));

	if (analysis.skippedRowsAbove > 0) {
		const n = analysis.skippedRowsAbove;
		const suffix =
			n === 1
				? " linha extra acima do cabeçalho ignorada"
				: " linhas extras acima do cabeçalho ignoradas";
		frag.appendChild(createPill(`${n}${suffix}`, "is-ok"));
	}

	if (analysis.lockedColumnsCount > 0) {
		const n = analysis.lockedColumnsCount;
		const suffix =
			n === 1 ? " coluna travada como texto" : " colunas travadas como texto";
		frag.appendChild(createPill(`${n}${suffix}`, "is-accent"));
	}

	if (analysis.hasAmbiguousDates) {
		const dateModeText =
			overrides.dateOrder === "text-safe"
				? "Datas ambíguas mantidas como texto"
				: overrides.dateOrder === "dmy"
					? "Datas: Dia/Mês/Ano (BR)"
					: "Datas convertidas: Mês/Dia/Ano (EUA)";
		frag.appendChild(
			createPill(
				dateModeText,
				overrides.dateOrder === "text-safe" ? "is-warn" : "is-ok",
			),
		);
	}

	container.replaceChildren(frag);
}

export function renderAccentDiffPreview(el, analysis, overrides) {
	el.hidden = false;
	if (analysis.doubleAccentCount === 0 || !analysis.sampleAccentPair) {
		el.textContent = "Nenhum acento duplicado detectado neste arquivo";
		return;
	}
	const { before, after } = analysis.sampleAccentPair;
	if (overrides.repairDoubleAccents) {
		el.replaceChildren(
			createEl("span", "", before),
			document.createTextNode(" "),
			createEl("strong", "", `→ ${after}`),
		);
	} else {
		el.replaceChildren(createEl("span", "", `${before} (mantido sem reparo)`));
	}
}

export function renderExportBar(els, analysis, toastState) {
	const rowCount = analysis.totalDataRows;
	const colCount = analysis.columns.length;

	if (analysis.hasPreTruncatedSci) {
		els.exportStatusIcon.className = "export-status-icon is-err";
		els.exportStatusIcon.replaceChildren(createAlertCircleIcon(18));
		els.exportSummaryTitle.textContent = `${rowCount} linhas · ${colCount} colunas · Atenção: contém dígitos já perdidos na origem (3,52E+43)`;
		els.exportSummarySub.textContent =
			"Para ter as chaves completas, carregue o arquivo original antes do Excel salvá-lo.";
	} else if (analysis.delimInfo.isAmbiguousTie || analysis.hasAmbiguousDates) {
		els.exportStatusIcon.className = "export-status-icon is-warn";
		els.exportStatusIcon.replaceChildren(createCheckIcon(18, 2));
		els.exportSummaryTitle.textContent = `${rowCount} linhas · ${colCount} colunas · Pronta com proteção segura contra dúvidas`;
		els.exportSummarySub.textContent =
			"Confira as escolhas acima ou baixe agora sem risco de perder zeros ou inverter datas.";
	} else {
		els.exportStatusIcon.className = "export-status-icon";
		els.exportStatusIcon.replaceChildren(createCheckIcon(18, 2.1));
		els.exportSummaryTitle.textContent = `${rowCount} linhas · ${colCount} colunas · Pronta para abrir no Excel sem perder zeros nem acentos`;
		els.exportSummarySub.textContent =
			"Arquivo .xlsx pronto para duplo clique · 100% processado no seu computador";
	}

	if (!toastState) {
		els.exportToast.hidden = true;
		els.exportToast.className = "export-toast";
		return;
	}

	els.exportToast.hidden = false;
	els.exportToast.className =
		toastState.kind === "err" ? "export-toast is-err" : "export-toast";
	const nodes = [createEl("strong", "", toastState.label)];
	if (toastState.fileName) {
		nodes.push(document.createTextNode(" "));
		nodes.push(createEl("span", "mono", toastState.fileName));
	}
	if (toastState.detail) {
		nodes.push(document.createTextNode(toastState.detail));
	}
	els.exportToastText.replaceChildren(...nodes);
}
