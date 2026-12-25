/**
 * Built-in Brazilian demo payloads matching the approved 1:1 prototype scenarios.
 */

const textEncoder = new TextEncoder();

export function buildBrokenSalesSample() {
	const lines = [
		"RELAT\u00C3\u201CRIO DE FATURAMENTO E NOTAS FISCAIS - ERP GEST\u00C3\u0192O COMERCIAL;;;;;;",
		"Emitido em: 28/03/2026 17:42 | Unidade: Matriz S\u00C3\u00A3o Paulo - Fechamento Mensal;;;;;;",
		"Data;Descri\u00C3\u00A7\u00C3\u00A3o;CNPJ;CPF;CEP;Chave NF-e;Valor (R$)",
	];

	const templates = [
		[
			"14/03/2026",
			"A\u00C3\u00A7\u00C3\u00A3o",
			"04123456000189",
			"08945612301",
			"01310930",
			"35261204123456000189550010000482911004829115",
			"R$ 1.249,90",
		],
		[
			"14/03/2026",
			"Devolu\u00C3\u00A7\u00C3\u00A3o \u2014 S\u00C3\u00A3o Paulo",
			"04123456000189",
			"03419876509",
			"04538132",
			"35261204123456000189550010000482921004829210",
			"-120,50",
		],
		[
			"15/03/2026",
			"Manuten\u00C3\u00A7\u00C3\u00A3o Fiscal \u2014 S\u00C3\u00A3o Bernardo/SP",
			"01876543000122",
			"01782345690",
			"09750000",
			"35261201876543000122550010000482931004829316",
			"R$ 3.480,00",
		],
		[
			"16/03/2026",
			"Reposi\u00C3\u00A7\u00C3\u00A3o Eletr\u00C3\u00B4nicos \u2014 Ribeir\u00C3\u00A3o Preto",
			"07392811000108",
			"05291038477",
			"06454000",
			"35261207392811000108550010000482941004829411",
			"R$ 890,40",
		],
		[
			"17/03/2026",
			"Servi\u00C3\u00A7o Cont\u00C3\u00A1bil \u2014 Florian\u00C3\u00B3polis/SC",
			"00918273000166",
			"06123984512",
			"01415001",
			"42261200918273000166550010000482951004829517",
			"R$ 2.150,00",
		],
		[
			"18/03/2026",
			"Expedi\u00C3\u00A7\u00C3\u00A3o Pe\u00C3\u00A7as \u2014 S\u00C3\u00A3o Caetano do Sul",
			"05432198000145",
			"09384756104",
			"09520010",
			"35261205432198000145550010000482961004829612",
			"R$ 645,75",
		],
		[
			"19/03/2026",
			"Estorno de Opera\u00C3\u00A7\u00C3\u00A3o \u2014 S\u00C3\u00A3o Paulo",
			"04123456000189",
			"02837465198",
			"01311200",
			"35261204123456000189550010000482971004829718",
			"-85,00",
		],
		[
			"20/03/2026",
			"Automa\u00C3\u00A7\u00C3\u00A3o Comercial \u2014 Jo\u00C3\u00A3o Pessoa/PB",
			"08273645000191",
			"07465839201",
			"05409002",
			"25261208273645000191550010000482981004829813",
			"R$ 4.920,30",
		],
	];

	for (let i = 0; i < 128; i++) {
		const t = templates[i % templates.length];
		const day = 13 + (i % 18);
		const dateStr = `${day < 10 ? `0${day}` : String(day)}/03/2026`;
		const nfe =
			i === 0
				? t[5]
				: `${t[5].slice(0, 30)}${String(48291 + i).padStart(5, "0")}${t[5].slice(35, 40)}${String(1000 + i).slice(-4)}`;
		lines.push(
			[i < 8 ? t[0] : dateStr, t[1], t[2], t[3], t[4], nfe, t[6]].join(";"),
		);
	}

	return textEncoder.encode(lines.join("\r\n"));
}

export function buildAmbiguousSample() {
	const lines = [
		"Data Lancamento,Cliente,Escopo; Detalhes,Telefone,Observacao Interna,Valor",
		'05/06/2026,Clinica Santa Helena,Mensalidade; Suporte; Filial 1,+55 11 99999-0000,=SUM(F2:F5) conferir ajuste,"-120,50"',
		'03/04/2026,Metalurgica Vale Sul,Licenca; Modulo Fiscal; Lote 2,+55 21 98844-1122,Liberado para faturamento,"1.480,00"',
		'08/11/2026,Padaria Pao Dourado,Manutencao; Troca leitor; Urgente,+55 31 99712-3344,@financeiro validar desconto,"390,00"',
		'01/05/2026,Transportadora Rota BR,Integracao; CTe; Manifesto,+55 41 99120-7788,+ajuste manual autorizado,"-45,90"',
		'10/12/2026,Papelaria Central Ltda,Renovacao; Pacote Anual; Matriz,+55 51 98450-9090,Parcela unica confirmada,"2.190,00"',
		'02/09/2026,Studio Arquitetura SP,Treinamento; Equipe; Remoto,+55 11 97654-3210,Concluido sem pendencia,"760,00"',
		'07/08/2026,Distribuidora Norte,Consultoria; Estoque; Filial 3,+55 85 99321-4567,=SUM(120+80) revisar nota,"-200,00"',
		'04/10/2026,Farmacia Vida Nova,Suporte; Impressora; Balcao,+55 71 98765-1020,Atendimento finalizado,"310,25"',
		'06/07/2026,Oficina Torque Diesel,Implantacao; Cadastro; Pecas,+55 19 99234-5678,Aguardando retorno,"950,00"',
		'09/11/2026,Comercio Boa Vista,Mensalidade; PDV; Caixa 02,+55 62 98111-2233,Boleto liquidado,"420,00"',
		'11/12/2026,Otica Visao Clara,Estorno; Taxa duplicada; Cartao,+55 48 99654-8899,Credito aplicado na fatura,"-64,80"',
		'12/06/2026,Mercadinho Sao Jorge,Atualizacao; Certificado; NFe,+55 81 99444-5566,Renovado por 12 meses,"285,00"',
	];

	return textEncoder.encode(lines.join("\r\n"));
}

export function buildAlreadyTruncatedSample() {
	const lines = [
		"Data;Cliente;CNPJ;CEP;Chave NF-e;Valor",
		"18/03/2026;Comercial Paulista Ltda;4,12E+12;1310930;3,52E+43;1249,9",
		"18/03/2026;Distribuidora ABC S/A;1,88E+12;9750000;3,52E+43;3480",
		"19/03/2026;Eletro Pe\u00E7as Interior;7,39E+12;6454000;3,52E+43;890,4",
		"20/03/2026;Servi\u00E7os Cont\u00E1beis Sul;9,18E+11;1415001;4,23E+43;2150",
		"21/03/2026;Auto Pe\u00E7as S\u00E3o Caetano;5,43E+12;9520010;3,52E+43;645,75",
		"22/03/2026;Papelaria Avenida;4,12E+12;1311200;3,52E+43;-85",
		"23/03/2026;Tecnologia Litoral;8,27E+12;5409002;2,53E+43;4920,3",
		"24/03/2026;Log\u00EDstica Campinas;3,19E+12;1301005;3,52E+43;1740,5",
	];

	return textEncoder.encode(lines.join("\r\n"));
}

export const DEMO_SCENARIOS = {
	"broken-sales": {
		fileName: "relatorio_vendas_erp_mar2026.csv",
		buildBytes: buildBrokenSalesSample,
	},
	"ambiguous-dates": {
		fileName: "conciliacao_parceiros_duvidas.csv",
		buildBytes: buildAmbiguousSample,
	},
	"already-truncated": {
		fileName: "notas_salvas_no_excel_errado.csv",
		buildBytes: buildAlreadyTruncatedSample,
	},
};
