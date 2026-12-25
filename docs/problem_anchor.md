# Problem Anchor — corretor-planilha-excel

## 1. Founding Ecosystem Problem

Brazilian office workers, accountants, and small businesses opening exported delimited reports (`.csv`, `.txt`, `.tsv`) in desktop Excel suffer silent data corruption: UTF-8 Portuguese diacritics break into mojibake, semicolon-vs-comma rows collapse into a single column, leading zeros vanish from unformatted `CPF`, `CNPJ`, `CEP`, and SKU codes, and `44`-digit `NF-e` access keys collapse permanently into scientific notation (`3,52E+43`). Microsoft Excel's automatic-conversion toggle exists only in newer releases and defaults on, Power Query requires manual multi-step imports per file, changing Windows regional settings breaks unrelated programs globally, and existing free or open-source utilities either require full office-suite installation or lack Brazilian Portuguese browser workflows.

## 2. Ecosystem Role and Value Contribution

This repository delivers an open-source, zero-cost, offline-first Brazilian Portuguese web application that converts exported delimited byte streams locally inside the browser into type-locked OOXML `.xlsx` workbooks (`t="inlineStr"` with `@` text formatting for identifiers and free text, native numeric cells for validated numbers and currency, and unambiguous date handling) while exposing mojibake repair, preamble stripping, column-protection overrides, formula-prefix warnings, and irreversible upstream-truncation alerts before download.

## 3. Binary Real-World Efficacy Proof

- Exported `.xlsx` files open cleanly in independent OOXML parsers and spreadsheet viewers with zero XML corruption, preserving Portuguese diacritics, leading zeros, `44`-digit `NF-e`/`DF-e` keys, and alphanumeric July 2026+ `CNPJ` values as exact text while keeping validated negatives (such as `-120,50`) as native numeric values.
- The application operates 100% offline after initial load under a strict Content Security Policy with zero external network requests, zero `innerHTML` sinks, zero accounts, and zero runtime monetary cost.
- Non-injective ambiguities (close delimiter ties, ambiguous `DD/MM` vs `MM/DD` dates, formula-trigger prefixes, and already-truncated scientific notation in source files) surface honest explicit warnings and user controls instead of silently guessing or fabricating lost digits.

## 4. Sovereign Identity Boundaries

- Remain strictly a client-side, zero-cost, privacy-preserving Brazilian Portuguese spreadsheet-repair utility outputting type-locked `.xlsx` files.
- Never upload user spreadsheets, add analytics telemetry, advertisements, user accounts, payment features, multi-sheet editors, formula evaluators, or cloud sync.
- Never silently reconstruct digits already lost upstream in scientific notation or disable conservative text locking on ambiguous identifiers.
