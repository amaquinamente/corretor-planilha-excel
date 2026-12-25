import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function mod11Digits(str, maxWeight, asciiOffset = 48) {
	let sum = 0;
	let weight = 2;
	for (let i = str.length - 1; i >= 0; i--) {
		sum += (str.charCodeAt(i) - asciiOffset) * weight;
		weight = weight === maxWeight ? 2 : weight + 1;
	}
	const rem = sum % 11;
	return rem < 2 ? 0 : 11 - rem;
}

export function buildValidCnpj(base12) {
	const upper = base12.toUpperCase();
	const d1 = mod11Digits(upper, 9, 48);
	const d2 = mod11Digits(`${upper}${d1}`, 9, 48);
	return `${upper}${d1}${d2}`;
}

export function buildValidCpf(base9) {
	let sum1 = 0;
	for (let i = 0; i < 9; i++) sum1 += Number(base9[i]) * (10 - i);
	const r1 = sum1 % 11;
	const d1 = r1 < 2 ? 0 : 11 - r1;
	const withD1 = `${base9}${d1}`;
	let sum2 = 0;
	for (let i = 0; i < 10; i++) sum2 += Number(withD1[i]) * (11 - i);
	const r2 = sum2 % 11;
	const d2 = r2 < 2 ? 0 : 11 - r2;
	return `${withD1}${d2}`;
}

export function buildValidDfeKey({
	uf = "35",
	aamm = "1806",
	cnpj14,
	model = "55",
	serie = "001",
	nNf = "000048291",
	tpEmis = "1",
	cNf = "00048291",
}) {
	const base43 = `${uf}${aamm}${cnpj14}${model}${serie}${nNf}${tpEmis}${cNf}`;
	const dv = mod11Digits(base43, 9, 48);
	return `${base43}${dv}`;
}

export function buildSyntheticValidFixtures() {
	const cnpjV2 = buildValidCnpj("12ABC34501DE");
	const cnpjV1LeadingZero = buildValidCnpj("041234560001");
	const cpfValid = buildValidCpf("089456123");
	const cepValid = "01310930";
	const nfePre2019 = buildValidDfeKey({
		uf: "35",
		aamm: "1806",
		cnpj14: cnpjV1LeadingZero,
		model: "55",
		serie: "001",
		nNf: "000048291",
		tpEmis: "1",
		cNf: "00048291",
	});
	return {
		cnpjV2,
		cnpjV1LeadingZero,
		cpfValid,
		cepValid,
		nfePre2019,
	};
}

const PY_INSPECT_SCRIPT = `
import json, struct, sys, xml.etree.ElementTree as ET, zipfile

path = sys.argv[1]
only_summary = len(sys.argv) > 2 and sys.argv[2] == "summary"
raw = open(path, "rb").read()
assert raw[:4] == b"PK\\x03\\x04", "Missing LFH signature"

with zipfile.ZipFile(path, "r") as zf:
    bad = zf.testzip()
    assert bad is None, f"CRC mismatch on {bad}"
    names = sorted(zf.namelist())
    lfh_flags = {}
    cdh_flags = {}
    for info in zf.infolist():
        cdh_flags[info.filename] = info.flag_bits
        off = info.header_offset
        assert raw[off:off+4] == b"PK\\x03\\x04", f"Bad LFH offset for {info.filename}"
        lfh_flags[info.filename] = struct.unpack_from("<H", raw, off + 6)[0]
    sheet_xml = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
    styles_xml = zf.read("xl/styles.xml").decode("utf-8")
    workbook_xml = zf.read("xl/workbook.xml").decode("utf-8")
    shared_strings = []
    if "xl/sharedStrings.xml" in names:
        ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml").decode("utf-8"))
        ss_ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        for si in ss_root.findall("m:si", ss_ns):
            shared_strings.append("".join(t.text or "" for t in si.findall(".//m:t", ss_ns)))

ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
root = ET.fromstring(sheet_xml)
rows = root.findall(".//m:row", ns)
row_count = len(rows)
cells = {}
target_rows = rows[:5] + ([rows[-1]] if row_count > 5 else []) if only_summary else rows
for row_el in target_rows:
    for c in row_el.findall("m:c", ns):
        ref = c.attrib["r"]
        cell_type = c.attrib.get("t")
        style = c.attrib.get("s")
        t_el = c.find("m:is/m:t", ns)
        v_el = c.find("m:v", ns)
        space = t_el.attrib.get("{http://www.w3.org/XML/1998/namespace}space") if t_el is not None else None
        is_val = t_el.text if (t_el is not None and t_el.text is not None) else ("" if t_el is not None else None)
        v_val = v_el.text if v_el is not None else None
        ss_val = None
        if cell_type == "s" and v_val is not None:
            ss_val = shared_strings[int(v_val)]
        cells[ref] = {
            "t": cell_type,
            "s": style,
            "is": is_val,
            "v": v_val,
            "ss": ss_val,
            "xmlSpace": space,
        }

s_root = ET.fromstring(styles_xml)
cell_xfs = [
    {"numFmtId": xf.attrib.get("numFmtId")}
    for xf in s_root.findall("m:cellXfs/m:xf", ns)
]
w_root = ET.fromstring(workbook_xml)
sheets = [s.attrib.get("name") for s in w_root.findall("m:sheets/m:sheet", ns)]

print(json.dumps({
    "names": names,
    "lfhFlags": lfh_flags,
    "cdhFlags": cdh_flags,
    "rowCount": row_count,
    "cells": cells,
    "cellXfs": cell_xfs,
    "sheets": sheets,
}))
`;

export function inspectXlsxViaPython(xlsxBytes, options = {}) {
	const mode = options.summaryOnly ? "summary" : "full";
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wt_xlsx_inspect_"));
	const xlsxPath = path.join(tmpDir, "out.xlsx");
	try {
		fs.writeFileSync(xlsxPath, xlsxBytes);
		const stdout = execFileSync(
			"python3",
			["-c", PY_INSPECT_SCRIPT, xlsxPath, mode],
			{
				encoding: "utf8",
				maxBuffer: 10 * 1024 * 1024,
			},
		);
		return JSON.parse(stdout);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

export function roundTripLibreOffice(xlsxBytes) {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wt_lo_roundtrip_"));
	const inPath = path.join(tmpDir, "input.xlsx");
	const outDir = path.join(tmpDir, "converted");
	const profileDir = path.join(tmpDir, "profile");
	fs.mkdirSync(outDir, { recursive: true });
	fs.mkdirSync(profileDir, { recursive: true });
	try {
		fs.writeFileSync(inPath, xlsxBytes);
		execFileSync(
			"libreoffice",
			[
				"--headless",
				"--norestore",
				`-env:UserInstallation=file://${profileDir}`,
				"--convert-to",
				"xlsx",
				"--outdir",
				outDir,
				inPath,
			],
			{ encoding: "utf8", timeout: 45_000 },
		);
		const convertedPath = path.join(outDir, "input.xlsx");
		if (!fs.existsSync(convertedPath)) {
			throw new Error("LibreOffice did not emit converted input.xlsx");
		}
		return fs.readFileSync(convertedPath);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}
