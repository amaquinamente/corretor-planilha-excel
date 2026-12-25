/**
 * Side-by-side comparison card renderer built with safe DOM APIs.
 */
import { createEl } from "./dom.js";

function buildDiffLine(variantClass, tagText, valueText) {
	const line = createEl("div", `diff-line ${variantClass}`);
	line.appendChild(createEl("span", "diff-tag", tagText));
	line.appendChild(createEl("span", "diff-val mono", valueText));
	return line;
}

export function renderCompareCards(container, cards) {
	if (!cards || cards.length === 0) {
		const emptyCard = createEl("div", "compare-card");
		emptyCard.appendChild(
			createEl(
				"span",
				"compare-category",
				"Nenhuma célula precisou ser alterada com os ajustes atuais",
			),
		);
		emptyCard.appendChild(
			createEl(
				"p",
				"compare-note",
				"As colunas selecionadas serão gravadas diretamente em formato .xlsx compatível com o Excel.",
			),
		);
		container.replaceChildren(emptyCard);
		return;
	}

	const frag = document.createDocumentFragment();
	for (const card of cards) {
		const wrap = createEl("div", "compare-card");
		const head = createEl("div", "compare-card-head");
		head.appendChild(createEl("span", "compare-category", card.category));
		head.appendChild(createEl("span", "compare-coord mono", card.coord));

		const diffBox = createEl("div", "compare-diff-box");
		diffBox.appendChild(buildDiffLine("is-before", "Antes", card.before));
		diffBox.appendChild(buildDiffLine("is-after", "Depois", card.after));

		wrap.appendChild(head);
		wrap.appendChild(diffBox);
		wrap.appendChild(createEl("p", "compare-note", card.note));
		frag.appendChild(wrap);
	}
	container.replaceChildren(frag);
}
