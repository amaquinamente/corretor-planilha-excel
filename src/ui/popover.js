/**
 * Floating per-column protection rule selector popover (safe DOM + CSSOM positioning).
 */
import { createEl } from "./dom.js";

const AUTO_DESCRIPTIONS = {
	nfe: "Detectado: Texto travado · Chave NF-e",
	cnpj: "Detectado: Texto travado · CNPJ",
	cpf: "Detectado: Texto travado · CPF",
	cep: "Detectado: Texto travado · CEP",
	code: "Detectado: Texto travado",
	currency: "Detectado: Número / Moeda (R$)",
	date: "Detectado: Data",
};

const POPOVER_WIDTH = 265;
const FALLBACK_HEIGHT = 215;

function autoRuleDescription(col) {
	return AUTO_DESCRIPTIONS[col.autoKind] || "Detectado: Texto comum";
}

function positionPopover(popoverEl, anchorBtn) {
	const rect = anchorBtn.getBoundingClientRect();
	let left = rect.left;
	if (left + POPOVER_WIDTH > window.innerWidth - 12) {
		left = Math.max(12, window.innerWidth - POPOVER_WIDTH - 12);
	}
	let top = rect.bottom + 6;
	const popHeight = popoverEl.offsetHeight || FALLBACK_HEIGHT;
	if (top + popHeight > window.innerHeight - 12) {
		top = Math.max(12, rect.top - popHeight - 6);
	}
	popoverEl.style.left = `${left}px`;
	popoverEl.style.top = `${top}px`;
}

export function openColumnPopover(popoverEl, analysis, colIdx, anchorBtn) {
	const col = analysis?.columns[colIdx];
	if (!col) return false;

	const options = [
		{ val: "auto", label: "Automático", desc: autoRuleDescription(col) },
		{
			val: "text",
			label: "Travar como texto",
			desc: "Preserva zeros à esquerda e chaves longas",
		},
		{
			val: "number",
			label: "Número / Moeda",
			desc: "Permite somas e cálculos no Excel",
		},
		{
			val: "date",
			label: "Data",
			desc: "Formata como data para filtros do Excel",
		},
	];

	const frag = document.createDocumentFragment();
	frag.appendChild(
		createEl("div", "col-popover-title", `Coluna ${col.letter} — ${col.name}`),
	);

	for (const opt of options) {
		const isSelected = col.overrideRule === opt.val;
		const btn = createEl(
			"button",
			`col-pop-option${isSelected ? " is-selected" : ""}`,
		);
		btn.type = "button";
		btn.setAttribute("data-col-rule", opt.val);

		const lblRow = createEl("span", "col-pop-opt-label");
		lblRow.appendChild(createEl("span", "", opt.label));
		if (isSelected) lblRow.appendChild(createEl("span", "", "✓"));

		btn.appendChild(lblRow);
		btn.appendChild(createEl("span", "col-pop-opt-desc", opt.desc));
		frag.appendChild(btn);
	}

	popoverEl.replaceChildren(frag);
	popoverEl.hidden = false;
	positionPopover(popoverEl, anchorBtn);
	return true;
}

export function closeColumnPopover(popoverEl) {
	if (popoverEl) popoverEl.hidden = true;
}
