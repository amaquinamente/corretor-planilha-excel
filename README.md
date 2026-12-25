# Corretor de Planilhas para o Excel

Ferramenta web **100% offline** em português brasileiro para abrir planilhas exportadas (`.csv`, `.txt` e `.tsv`) no Excel sem quebrar acentos, juntar colunas ou apagar zeros à esquerda e dígitos finais.

## O problema que resolve

Ao abrir relatórios exportados de ERPs, bancos, e-commerces ou sistemas contábeis com duplo clique no Excel em português, quatro corrupções silenciosas acontecem com frequência:

- **Acentos corrompidos:** palavras em UTF-8 ou com dupla codificação abrem como `AÃ§Ã£o` em vez de `Ação`.
- **Colunas espremidas:** arquivos separados por vírgula abrem em uma única coluna porque o Excel em português espera ponto e vírgula (`;`).
- **Perda de zeros à esquerda:** códigos sem formatação como `CPF`, `CNPJ`, `CEP` e SKUs perdem o zero inicial.
- **Corte permanente de chaves longas:** chaves de `NF-e`/`DF-e` com 44 dígitos viram notação científica (`3,52E+43`).

O aplicativo lê os bytes do arquivo localmente no navegador, repara a leitura, aplica travamento explícito de tipos (incluindo texto formatado como `@` via `inlineStr` para identificadores e suporte a `CNPJ` alfanumérico) e gera um arquivo `.xlsx` pronto para o Excel.

## Privacidade e funcionamento offline

- Todo o processamento e a geração do `.xlsx` ocorrem localmente na memória do seu computador, com execução em Web Worker da mesma origem.
- Nenhum arquivo, célula ou estatística de uso é enviado para servidores externos.
- Após o primeiro carregamento, o Service Worker armazena os arquivos da interface localmente para uso sem conexão com a internet.
- O aplicativo opera sob política de segurança restritiva (`Content-Security-Policy` sem `unsafe-inline` e sem recursos externos).

## Limitações honestas e arquivos originais

- **Use sempre o arquivo original exportado.** Se a planilha já foi aberta no Excel e salva por cima com valores como `3,52E+43`, os dígitos finais já foram perdidos na origem. Nenhum programa consegue reconstruí-los; o aplicativo detecta esse padrão, exibe alerta e preserva o valor literalmente como texto.
- **Limites do próprio Excel:**
  - `1.048.576` linhas por aba (incluindo cabeçalho)
  - `16.384` colunas por aba (`A` até `XFD`)
  - `32.767` caracteres por célula
  - `253` quebras de linha por célula
  - Caminhos de arquivo de até `218` caracteres no Windows (nomes de saída são encurtados e sanitizados automaticamente)
- **Ambiguidades explícitas:** empates próximos de separador, datas ambíguas (`05/06/2026`), linhas de título no topo do ERP e textos iniciados por sinais de fórmula (`=`, `+`, `-`, `@`, tabulação, quebras de linha ou equivalentes em largura total) são sinalizados na tela com controles manuais antes do download. Valores numéricos negativos (`-120,50`) e telefones internacionais (`+55...`) permanecem preservados.
- **Escopo:** não substitui um editor de planilhas completo, não avalia fórmulas e não oferece sincronização em nuvem ou contas de usuário.

## Como executar localmente

Requisitos: Node.js e npm. Para a verificação completa de rodada `.xlsx`, a suíte também utiliza Python 3 (biblioteca padrão `zipfile`/`xml.etree.ElementTree`), LibreOffice e Chromium gerenciado pelo Playwright.

```bash
npm ci
npm run dev
npm run build
npm test
```

- `npm run dev` inicia o servidor local de desenvolvimento.
- `npm run build` gera a versão estática em `dist/` com o Service Worker offline (`dist/sw.js`).
- `npm test` executa `npm run build`, os testes unitários e de rodada OOXML (`tests/unit/**/*.test.js`) e os testes de navegador offline e comparação visual (`tests/e2e/**/*.test.js`).

## Atribuições de licença

Este projeto é distribuído sob a licença [MIT](./LICENSE). As dependências de execução utilizadas no pacote final também utilizam licença MIT:

- [`fflate`](https://github.com/101arrowz/fflate) (MIT) — compactação e empacotamento ZIP/OOXML em fluxo.
- [`papaparse`](https://github.com/mholt/PapaParse) (MIT) — leitura de arquivos delimitados com suporte a aspas e quebras de linha.
- [`@brazilian-utils/brazilian-utils`](https://github.com/brazilian-utils/brazilian-utils) (MIT) — validação de identificadores brasileiros e leitura de valores monetários.
