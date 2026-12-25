/**
 * Concrete before/after comparison card builders for the UI Compare tab.
 */
import {
	resolveFormulaHygieneMode,
	simulateExcelBrokenCell,
} from "./diagnostics.js";
import { repairMojibakeText, resolveMojibakeMode } from "./encoding.js";
import {
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	RE_CEP_8,
	RE_CNPJ_14_DIGITS,
	RE_CNPJ_V2_PLAIN,
	RE_CPF_11,
	RE_DFE_44,
} from "./identifiers.js";

function appendMojibakeCards(cards, analysis, mojibakeMode) {
	if (
		mojibakeMode !== "apply_high_precision" ||
		analysis.doubleAccentCount === 0
	) {
		return;
	}
	const previewLimit = Math.min(analysis.previewRows.length, 15);
	for (let r = 0; r < previewLimit && cards.length < 2; r++) {
		for (let c = 0; c < analysis.columns.length && cards.length < 2; c++) {
			const before = String(analysis.rawPreviewRows[r]?.[c] || "").trim();
			const after = String(analysis.previewRows[r]?.[c] || "").trim();
			if (before === after) continue;
			cards.push({
				category: "Acentos restaurados",
				coord: `Linha ${r + 1} · Coluna ${analysis.columns[c].letter}`,
				before,
				after,
				note: "Corrige palavras acentuadas que abriam corrompidas no Excel.",
			});
		}
	}
	for (let hc = 0; hc < analysis.columns.length && cards.length < 3; hc++) {
		const colH = analysis.columns[hc];
		if (!colH.headerRepaired) continue;
		cards.push({
			category: "Cabeçalho com acento corrigido",
			coord: `Cabeçalho · Coluna ${colH.letter}`,
			before: colH.rawName,
			after: colH.name,
			note: "Nome da coluna restaurado em português legível.",
		});
	}
}

function buildProtectedValueCard(v, coord) {
	if (RE_DFE_44.test(v.toUpperCase())) {
		return {
			category: "Chave de NF-e protegida (44 dígitos)",
			coord,
			before: simulateExcelBrokenCell(v).display,
			after: v,
			note: "Travada como texto para o Excel não transformar os 44 dígitos em notação científica.",
		};
	}
	const isAlnumCnpj =
		RE_CNPJ_V2_PLAIN.test(v.toUpperCase()) && /[A-Z]/i.test(v);
	if ((RE_CNPJ_14_DIGITS.test(v) && v.startsWith("0")) || isAlnumCnpj) {
		const hasLeadZero = v.startsWith("0");
		return {
			category: hasLeadZero
				? "CNPJ com zero à esquerda preservado"
				: "CNPJ alfanumérico (v2) protegido",
			coord,
			before: hasLeadZero
				? simulateExcelBrokenCell(v).display
				: "Rejeitado por validadores antigos",
			after: v,
			note: isAlnumCnpj
				? "Preserva os 14 caracteres exatos do CNPJ como texto."
				: "Preserva os 14 dígitos exatos do CNPJ sem cortar o zero inicial.",
		};
	}
	if (RE_CPF_11.test(v) && v.startsWith("0")) {
		return {
			category: "CPF com zero à esquerda preservado",
			coord,
			before: simulateExcelBrokenCell(v).display,
			after: v,
			note: "Mantém os 11 dígitos completos do CPF.",
		};
	}
	if (RE_CEP_8.test(v) && v.startsWith("0")) {
		return {
			category: "CEP com zero à esquerda preservado",
			coord,
			before: simulateExcelBrokenCell(v).display,
			after: v,
			note: "Impede que CEPs iniciados por 0 fiquem com apenas 7 dígitos.",
		};
	}
	return null;
}

function buildProtectedColumnCard(col, previewRows) {
	const scanLimit = Math.min(previewRows.length, 10);
	for (let r = 0; r < scanLimit; r++) {
		const v = String(previewRows[r]?.[col.index] || "").trim();
		if (!v || isLikelyTruncatedSci(v)) continue;
		const card = buildProtectedValueCard(
			v,
			`Linha ${r + 1} · Coluna ${col.letter}`,
		);
		if (card) return card;
	}
	return null;
}

function appendAmbiguousDateCard(cards, analysis, dateOrder) {
	if (!analysis.hasAmbiguousDates || !analysis.previewRows[0]) return;
	const col = analysis.columns.find((c) => c.hasAmbiguousDates);
	if (!col) return;
	const dVal = String(analysis.previewRows[0][col.index] || "").trim();
	const parts = dVal.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	let afterDesc = `${dVal} (Dia/Mês/Ano BR)`;
	if (dateOrder === "text-safe") {
		afterDesc = `${dVal} (mantida como texto seguro)`;
	} else if (dateOrder === "mdy" && parts) {
		afterDesc = `${parts[2]}/${parts[1]}/${parts[3]} (convertida EUA→BR)`;
	}
	cards.push({
		category: "Proteção contra inversão de data",
		coord: `Linha 1 · Coluna ${col.letter}`,
		before: `${dVal} (risco do Excel inverter dia e mês)`,
		after: afterDesc,
		note: "Evita que datas como 05/06 mudem silenciosamente de 5 de junho para 6 de maio.",
	});
}

function appendFormulaSafetyCard(cards, analysis, formulaMode) {
	if (analysis.formulaRiskCellsCount === 0 || formulaMode === "flag_only") {
		return;
	}
	for (let r = 0; r < analysis.previewRows.length; r++) {
		for (let c = 0; c < analysis.columns.length; c++) {
			const raw = analysis.previewRows[r]?.[c] || "";
			if (!isFormulaPrefixRisk(raw)) continue;
			const fv = String(raw).trim();
			cards.push({
				category: "Fórmula indesejada neutralizada",
				coord: `Linha ${r + 1} · Coluna ${analysis.columns[c].letter}`,
				before: `#NOME? / execução automática de ${fv}`,
				after: `${fv} (gravado como texto simples)`,
				note: "Impede execução de fórmulas em textos, mantendo negativos (-120,50) e telefones (+55...) intactos.",
			});
			return;
		}
	}
}

/**
 * Generates concrete before/after comparison cards matching the prototype Compare tab.
 */
export function buildComparisonCards(analysis, overrides) {
	const cards = [];
	const mojibakeMode = resolveMojibakeMode(overrides);
	appendMojibakeCards(cards, analysis, mojibakeMode);

	if (analysis.effectiveDelimiter === "," && analysis.columns.length > 1) {
		const firstRawLine = analysis.rawLinesUnrepaired[0] || "";
		cards.push({
			category: "Colunas separadas corretamente",
			coord: `${analysis.columns.length} colunas organizadas`,
			before: firstRawLine.slice(0, 56) + (firstRawLine.length > 56 ? "…" : ""),
			after: analysis.columns.map((col) => col.name).join(" | "),
			note: "No Excel em português, arquivos separados por vírgula costumam abrir espremidos em uma única coluna.",
		});
	}

	for (const col of analysis.columns) {
		if (!col.isLocked) continue;
		const card = buildProtectedColumnCard(col, analysis.previewRows);
		if (card) cards.push(card);
	}

	if (analysis.skippedRowsAbove > 0) {
		const metaPreview = (analysis.rawLinesUnrepaired[0] || "").replace(
			/;+$/g,
			"",
		);
		const secondCol = analysis.columns[1]
			? `, ${analysis.columns[1].name}`
			: "";
		cards.push({
			category: "Topo extra do relatório removido",
			coord: `${analysis.skippedRowsAbove} ${analysis.skippedRowsAbove === 1 ? "linha ignorada" : "linhas ignoradas"}`,
			before: repairMojibakeText(metaPreview).slice(0, 58),
			after: `Cabeçalho "${analysis.columns[0]?.name || ""}${secondCol}…" alinhado na Linha 1`,
			note: "Títulos do ERP acima do cabeçalho foram ignorados para não bagunçar os filtros do Excel.",
		});
	}

	appendAmbiguousDateCard(cards, analysis, overrides.dateOrder);
	appendFormulaSafetyCard(
		cards,
		analysis,
		resolveFormulaHygieneMode(overrides),
	);
	return cards;
}
