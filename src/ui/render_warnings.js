/**
 * Fail-honest ambiguity & warning callout strip built with safe DOM APIs.
 */
import { createEl } from "./dom.js";
import {
	createAlertCircleIcon,
	createCalendarIcon,
	createShieldIcon,
	createWarningTriangleIcon,
} from "./icons.js";

function buildCallout(variant, iconNode, titleText, descNodes, controls, role) {
	const box = createEl("div", `callout ${variant}`);
	if (role) box.setAttribute("role", role);

	const header = createEl("div", "callout-header");
	header.appendChild(iconNode);

	const body = createEl("div");
	body.appendChild(createEl("p", "callout-title", titleText));
	const desc = createEl("p", "callout-desc");
	for (const node of descNodes) desc.appendChild(node);
	body.appendChild(desc);

	header.appendChild(body);
	box.appendChild(header);

	const ctrlWrap = createEl("div", "callout-controls");
	for (const ctrl of controls) ctrlWrap.appendChild(ctrl);
	box.appendChild(ctrlWrap);
	return box;
}

function createChip(label, active, attrName, attrVal) {
	const btn = createEl(
		"button",
		`choice-chip${active ? " is-active" : ""}`,
		label,
	);
	btn.type = "button";
	btn.setAttribute(attrName, attrVal);
	return btn;
}

function buildTruncatedCallout() {
	const reloadBtn = createChip(
		"Carregar arquivo original exportado",
		false,
		"data-action",
		"reload-original",
	);
	return buildCallout(
		"is-err",
		createAlertCircleIcon(18, "icon-alert-lead"),
		"Atenção: este arquivo já foi salvo com números cortados (ex.: 3,52E+43)",
		[
			document.createTextNode(
				"Os últimos dígitos das chaves de NF-e ou CNPJ já não existem mais dentro deste arquivo porque o Excel salvou por cima dele anteriormente. Nenhum programa consegue recalcular matematicamente dígitos apagados. ",
			),
			createEl(
				"strong",
				"",
				"Para recuperar os números completos, exporte novamente o arquivo original no seu sistema ou banco e carregue-o aqui antes de abri-lo no Excel.",
			),
		],
		[reloadBtn],
		"alert",
	);
}

function buildDelimiterTieCallout(effectiveDelimiter) {
	const delims = [
		{ val: ",", label: "Vírgula (,)" },
		{ val: ";", label: "Ponto e vírgula (;)" },
		{ val: "\t", label: "Tabulação" },
		{ val: "|", label: "Barra vertical (|)" },
	];
	const chips = delims.map((d) =>
		createChip(d.label, effectiveDelimiter === d.val, "data-set-delim", d.val),
	);
	return buildCallout(
		"is-warn",
		createWarningTriangleIcon(18, "icon-alert-lead"),
		"Confirme o separador de colunas",
		[
			document.createTextNode(
				"Encontramos vírgulas e pontos e vírgulas em todas as linhas. Confira na tabela abaixo se o separador escolhido organizou as colunas corretamente:",
			),
		],
		chips,
	);
}

function buildAmbiguousDatesCallout(dateOrder) {
	const choices = [
		{ val: "text-safe", label: "Manter como texto (seguro)" },
		{ val: "dmy", label: "Dia/Mês/Ano (BR)" },
		{ val: "mdy", label: "Mês/Dia/Ano (EUA)" },
	];
	const chips = choices.map((c) =>
		createChip(c.label, dateOrder === c.val, "data-set-date", c.val),
	);
	return buildCallout(
		"is-warn",
		createCalendarIcon(18, "icon-alert-lead"),
		"Datas ambíguas encontradas (ex.: 05/06/2026 — 5 de junho ou 6 de maio?)",
		[
			document.createTextNode(
				"Todas as datas desta coluna têm os dois primeiros números menores ou iguais a 12. Escolha como prefere gravá-las para o Excel não trocar dia e mês:",
			),
		],
		chips,
	);
}

function buildFormulaRiskCallout(count, formulaProtection) {
	const plural =
		count === 1 ? " célula de texto começa" : " células de texto começam";
	const chips = [
		createChip(
			"Travar como texto seguro (recomendado)",
			formulaProtection,
			"data-set-formula",
			"on",
		),
		createChip(
			"Manter fórmula ativa",
			!formulaProtection,
			"data-set-formula",
			"off",
		),
	];
	return buildCallout(
		"is-warn",
		createShieldIcon(18, "icon-alert-lead"),
		`${count}${plural} com sinal de fórmula (ex.: =SUM, @ ou +)`,
		[
			document.createTextNode(
				"Travamos esses textos automaticamente para que o Excel não tente executá-los como fórmulas. Valores negativos (",
			),
			createEl("span", "mono", "-120,50"),
			document.createTextNode(") e telefones ("),
			createEl("span", "mono", "+55 11 99999-0000"),
			document.createTextNode(") continuam preservados normalmente."),
		],
		chips,
	);
}

export function renderWarningsStrip(container, analysis, overrides) {
	const blocks = [];
	if (analysis.hasPreTruncatedSci) {
		blocks.push(buildTruncatedCallout());
	}
	if (analysis.delimInfo.isAmbiguousTie) {
		blocks.push(buildDelimiterTieCallout(analysis.effectiveDelimiter));
	}
	if (analysis.hasAmbiguousDates) {
		blocks.push(buildAmbiguousDatesCallout(overrides.dateOrder));
	}
	if (analysis.formulaRiskCellsCount > 0) {
		blocks.push(
			buildFormulaRiskCallout(
				analysis.formulaRiskCellsCount,
				overrides.formulaProtection,
			),
		);
	}

	if (blocks.length > 0) {
		container.hidden = false;
		container.replaceChildren(...blocks);
	} else {
		container.hidden = true;
		container.replaceChildren();
	}
}
