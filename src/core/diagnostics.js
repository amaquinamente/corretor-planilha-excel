/**
 * Fail-honest pt-BR diagnostic generation and Excel corruption simulation.
 */
import { countMojibakePairs } from "./encoding.js";
import {
	isFormulaPrefixRisk,
	isLikelyTruncatedSci,
	RE_CNPJ_14_DIGITS,
	RE_DFE_44,
	RE_LEADING_ZERO_INT,
} from "./identifiers.js";

export function resolveFormulaHygieneMode(overrides) {
	const mode = overrides.formulaHygieneMode;
	if (
		mode === "xlsx_type_locked" ||
		mode === "csv_tab_prefix" ||
		mode === "flag_only"
	) {
		return mode;
	}
	return overrides.formulaProtection === false
		? "flag_only"
		: "xlsx_type_locked";
}

/**
 * Simulates how desktop Brazilian Windows Excel silently damages a cell on double-click.
 */
export function simulateExcelBrokenCell(rawVal) {
	const t = String(rawVal || "").trim();
	if (!t) return { display: "", broken: false, reason: "" };
	if (isLikelyTruncatedSci(t))
		return { display: t, broken: true, reason: "Já truncado na origem" };
	if (RE_DFE_44.test(t.toUpperCase())) {
		return {
			display: `${t.slice(0, 1)},${t.slice(1, 3)}E+43`,
			broken: true,
			reason: "Excel corta 29 dígitos",
		};
	}
	if (RE_CNPJ_14_DIGITS.test(t)) {
		const stripped = t.replace(/^0+/, "") || "0";
		if (stripped.length >= 12) {
			return {
				display: `${stripped.charAt(0)},${stripped.slice(1, 3)}E+${stripped.length - 1}`,
				broken: true,
				reason: "Zero inicial perdido + notação científica",
			};
		}
		return { display: stripped, broken: true, reason: "Zero inicial perdido" };
	}
	if (RE_LEADING_ZERO_INT.test(t)) {
		return {
			display: t.replace(/^0+/, "") || "0",
			broken: true,
			reason: "Zero à esquerda apagado",
		};
	}
	if (countMojibakePairs(t) > 0)
		return { display: t, broken: true, reason: "Acentos corrompidos" };
	if (isFormulaPrefixRisk(rawVal)) {
		return {
			display: `#NOME? (${t})`,
			broken: true,
			reason: "Executado como fórmula",
		};
	}
	return { display: t, broken: false, reason: "" };
}

function pushEncodingDiagnostics(out, a) {
	if (!a.encodingAssumptionNote) return;
	out.push({
		code: a.encodingFallbackApplied
			? "ENCODING_FALLBACK_CP1252"
			: "ENCODING_ASSUMPTION",
		severity: "info",
		titlePtBr: a.encodingFallbackApplied
			? "Leitura ajustada para Windows-1252"
			: "Observação de codificação",
		messagePtBr: a.encodingAssumptionNote,
	});
}

function pushPreambleAndDialectDiagnostics(out, a, mojibakeMode) {
	if (a.sepDirective) {
		out.push({
			code: "SEP_DIRECTIVE_STRIPPED",
			severity: "info",
			titlePtBr: `Diretiva sep=${a.sepDirective} reconhecida`,
			messagePtBr: `A linha inicial "sep=${a.sepDirective}" foi usada como separador e removida do cabeçalho final.`,
		});
	}
	if (a.commentPreambleCount > 0) {
		const label =
			a.commentPreambleCount === 1
				? "linha de comentário isolada"
				: "linhas de comentário isoladas";
		out.push({
			code: "COMMENT_PREAMBLE_ISOLATED",
			severity: "info",
			titlePtBr: `${a.commentPreambleCount} ${label}`,
			messagePtBr:
				'Linhas iniciais começando com "#" foram separadas antes da detecção do cabeçalho.',
		});
	}
	if (a.doubleAccentCount > 0 && mojibakeMode !== "apply_high_precision") {
		const example = a.sampleAccentPair
			? `${a.sampleAccentPair.before}" → "${a.sampleAccentPair.after}`
			: 'AÃ§Ã£o" → "Ação';
		out.push({
			code: "MOJIBAKE_DETECTED_PENDING",
			severity: "warning",
			titlePtBr: "Acentos com dupla codificação detectados",
			messagePtBr:
				mojibakeMode === "off"
					? "O reparo automático de acentos está desativado."
					: `Confirme se deseja corrigir palavras como "${example}".`,
		});
	}
	if (a.delimInfo.isAmbiguousTie) {
		const d1 =
			a.delimInfo.detected === ";" ? "ponto e vírgula" : a.delimInfo.detected;
		const d2 =
			a.delimInfo.runnerUp === ";" ? "ponto e vírgula" : a.delimInfo.runnerUp;
		out.push({
			code: "DELIMITER_TIE",
			severity: "warning",
			titlePtBr: "Confirme o separador de colunas",
			messagePtBr: `Mais de um separador dividiu as linhas de forma parecida (${d1} e ${d2}).`,
		});
	}
	if (a.delimInfo.lowRowCountSample) {
		out.push({
			code: "LOW_ROW_COUNT_SAMPLE",
			severity: "info",
			titlePtBr: "Amostra com poucas linhas",
			messagePtBr:
				"Arquivos com menos de 5 linhas têm pouca evidência automática para separador e tipos de coluna; confira a prévia.",
		});
	}
	if (a.isOneRowPreambleAmbiguity) {
		out.push({
			code: "ONE_ROW_PREAMBLE_AMBIGUITY",
			severity: "warning",
			titlePtBr: "Linha 1 pode ser título extra ou cabeçalho",
			messagePtBr:
				"A primeira linha tem apenas texto e a segunda já contém dados. Confira o número da linha de cabeçalho.",
		});
	}
}

function pushDataRiskDiagnostics(out, a) {
	if (a.renamedHeaders.length > 0) {
		const label =
			a.renamedHeaders.length === 1
				? "cabeçalho duplicado renomeado"
				: "cabeçalhos duplicados renomeados";
		out.push({
			code: "DUPLICATE_HEADERS_RENAMED",
			severity: "info",
			titlePtBr: `${a.renamedHeaders.length} ${label}`,
			messagePtBr:
				"Colunas com o mesmo nome receberam sufixo numérico para manter os filtros do Excel únicos.",
		});
	}
	if (a.malformedQuoteRowsCount > 0) {
		const label =
			a.malformedQuoteRowsCount === 1
				? "linha com aspas irregulares"
				: "linhas com aspas irregulares";
		out.push({
			code: "MALFORMED_QUOTES_RECOVERED",
			severity: "warning",
			titlePtBr: `${a.malformedQuoteRowsCount} ${label}`,
			messagePtBr:
				'Algumas aspas internas (ex.: polegadas como TV 50") foram recuperadas de forma tolerante; revise a prévia.',
		});
	}
	if (a.hasPreTruncatedSci) {
		out.push({
			code: "TRUNCATED_UPSTREAM_SOURCE",
			severity: "error",
			titlePtBr:
				"Atenção: este arquivo já foi salvo com números cortados (ex.: 3,52E+43)",
			messagePtBr:
				"Os dígitos finais foram perdidos no sistema ou Excel de origem e não podem ser recalculados. Os valores foram preservados literalmente como texto.",
		});
	}
	if (a.hasAmbiguousDates) {
		out.push({
			code: "AMBIGUOUS_DATES",
			severity: "warning",
			titlePtBr: "Datas ambíguas encontradas (DD/MM vs MM/DD)",
			messagePtBr:
				"Todas as datas desta coluna têm dia e mês menores ou iguais a 12. Escolha se prefere manter como texto seguro, Dia/Mês/Ano (BR) ou Mês/Dia/Ano (EUA).",
		});
	}
	if (a.hasAccountingNegatives) {
		out.push({
			code: "ACCOUNTING_NEGATIVE_TEXT_KEPT",
			severity: "warning",
			titlePtBr: "Valores contábeis entre parênteses ou com sinal à direita",
			messagePtBr:
				"Formatos como (R$ 1,00) ou 1,00- foram mantidos como texto para evitar inversão silenciosa de sinal.",
		});
	}
	if (a.formulaRiskCellsCount > 0) {
		const label =
			a.formulaRiskCellsCount === 1
				? "célula de texto começa"
				: "células de texto começam";
		out.push({
			code: "FORMULA_TRIGGER_PREFIX",
			severity: "warning",
			titlePtBr: `${a.formulaRiskCellsCount} ${label} com sinal de fórmula`,
			messagePtBr:
				"Valores negativos (-120,50) e telefones (+55...) permanecem intactos; textos iniciados por =, +, -, @, tab ou equivalentes em largura total são sinalizados.",
		});
	}
}

function pushColumnAuditDiagnostics(out, a, overrides) {
	const invalidMod11 = a.columns.filter(
		(c) =>
			c.mod11Stats &&
			c.mod11Stats.total > 0 &&
			c.mod11Stats.valid < c.mod11Stats.total,
	);
	if (invalidMod11.length > 0) {
		out.push({
			code: "MOD11_PARTIAL_VALIDITY",
			severity: "info",
			titlePtBr:
				"Identificadores mantidos como texto com dígito verificador pendente",
			messagePtBr: invalidMod11
				.map(
					(c) =>
						`${c.name}: ${c.mod11Stats.valid}/${c.mod11Stats.total} válidos no módulo 11`,
				)
				.join(" · "),
		});
	}
	const b0310Total = a.columns.reduce(
		(acc, c) => acc + (c.b0310NoteCount || 0),
		0,
	);
	if (b0310Total > 0) {
		out.push({
			code: "DFE_B0310_NOTE",
			severity: "info",
			titlePtBr: `Observação NF-e pré-2019 (regra B03-10): ${b0310Total} chave(s)`,
			messagePtBr:
				"Chaves históricas com cNF igual a nNF ou sequência reservada não foram rejeitadas, pois atendem ao cálculo módulo 11.",
		});
	}
	const pre1900Total = a.columns.reduce(
		(acc, c) => acc + (c.pre1900DateCount || 0),
		0,
	);
	if (pre1900Total > 0) {
		out.push({
			code: "PRE_1900_DATE_TEXT_KEPT",
			severity: "info",
			titlePtBr: `${pre1900Total} data(s) anterior(es) a 1900`,
			messagePtBr:
				"O Excel não suporta seriais de data antes de 01/01/1900; esses valores foram mantidos como texto.",
		});
	}
	if (overrides.noHeader && a.totalDataRows === 0) {
		out.push({
			code: "NO_DATA_ROWS",
			severity: "warning",
			titlePtBr: "Nenhuma linha de dados após o cabeçalho",
			messagePtBr:
				"Ajuste a linha de cabeçalho para incluir os registros da planilha.",
		});
	}
	if (a.blankRowsCount > 0) {
		out.push({
			code: "BLANK_ROWS_REMOVED",
			severity: "info",
			titlePtBr: `${a.blankRowsCount} linha(s) em branco removida(s)`,
			messagePtBr:
				"Linhas completamente vazias foram omitidas da tabela final para manter os filtros contínuos no Excel.",
		});
	}
}

export function buildDiagnostics(analysis, overrides, mojibakeMode) {
	const out = [];
	pushEncodingDiagnostics(out, analysis);
	pushPreambleAndDialectDiagnostics(out, analysis, mojibakeMode);
	pushDataRiskDiagnostics(out, analysis);
	pushColumnAuditDiagnostics(out, analysis, overrides);
	return out;
}
