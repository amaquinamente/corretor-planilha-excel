import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const DESIGN_REF_PATH = path.join(
	REPO_ROOT,
	"docs/design_references/corretor_de_planilhas_para_o_excel_100_offline_1_1.html",
);
const EXPECTED_DESIGN_REF_SHA256 =
	"6af15cb237f6df9d96b7180c1649e497b639d9d9ca2612961a594a16c808f418";

function listFilesRecursive(dir) {
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...listFilesRecursive(full));
		else out.push(full);
	}
	return out;
}

function compareSemverLessThan(ver, minVer) {
	const a = ver.split(".").map((n) => Number.parseInt(n, 10));
	const b = minVer.split(".").map((n) => Number.parseInt(n, 10));
	for (let i = 0; i < 3; i++) {
		if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
	}
	return false;
}

describe("design reference integrity, dist/ CSP hygiene, and lockfile supply chain", () => {
	test("design reference HTML matches exact frozen SHA-256", () => {
		const digest = crypto
			.createHash("sha256")
			.update(fs.readFileSync(DESIGN_REF_PATH))
			.digest("hex");
		assert.equal(digest, EXPECTED_DESIGN_REF_SHA256);
	});

	test("dist/ contains zero forbidden sinks, CDNs, inline styles, blob workers, or trailing HTML", () => {
		assert.ok(fs.existsSync(DIST_DIR), "dist/ must exist before unit tests");
		const distHtml = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8");
		assert.equal(distHtml.includes("'unsafe-inline'"), false);
		assert.match(distHtml.trimEnd(), /<\/html>$/i);

		const textExts = new Set([".html", ".js", ".css", ".webmanifest"]);
		const distFiles = listFilesRecursive(DIST_DIR).filter((f) =>
			textExts.has(path.extname(f)),
		);
		const urlAllowlist = [
			"http://schemas.openxmlformats.org",
			"http://www.w3.org",
		];
		const isAllowedLicenseUrl = (content, url) =>
			url === "https://github.com/mholt/PapaParse" &&
			/\/\*[\s\S]*@license[\s\S]*https:\/\/github\.com\/mholt\/PapaParse[\s\S]*\*\//.test(
				content,
			);

		for (const file of distFiles) {
			const rel = path.relative(REPO_ROOT, file);
			const content = fs.readFileSync(file, "utf8");
			assert.equal(
				/\bAsyncZipDeflate\b/.test(content),
				false,
				`AsyncZipDeflate found in ${rel}`,
			);
			assert.equal(
				/\.innerHTML\b/.test(content),
				false,
				`innerHTML found in ${rel}`,
			);
			assert.equal(
				/\bblob:\s*/i.test(content) && /Worker/i.test(content),
				false,
				`blob worker pattern found in ${rel}`,
			);
			if (path.extname(file) === ".html") {
				assert.equal(
					/\sstyle\s*=\s*["']/i.test(content),
					false,
					`Inline style attribute found in ${rel}`,
				);
			}
			const urls = content.match(/https?:\/\/[^\s"'`)<>]+/g) || [];
			for (const u of urls) {
				const allowed =
					urlAllowlist.some((prefix) => u.startsWith(prefix)) ||
					isAllowedLicenseUrl(content, u);
				assert.equal(allowed, true, `Unexpected external URL ${u} in ${rel}`);
			}
		}
	});

	test("index.html and src/ contain zero inline HTML style attributes or innerHTML sinks", () => {
		const indexHtml = fs.readFileSync(
			path.join(REPO_ROOT, "index.html"),
			"utf8",
		);
		assert.equal(/\sstyle\s*=\s*["']/i.test(indexHtml), false);

		const srcFiles = listFilesRecursive(path.join(REPO_ROOT, "src")).filter(
			(f) => f.endsWith(".js") || f.endsWith(".css"),
		);
		for (const file of srcFiles) {
			const content = fs.readFileSync(file, "utf8");
			const codeOnly = content
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/^\s*\/\/.*$/gm, "");
			const rel = path.relative(REPO_ROOT, file);
			assert.equal(
				/\.(?:innerHTML|outerHTML)\b|\binsertAdjacentHTML\b|\bdocument\.write\b|\beval\s*\(|\bnew\s+Function\b/.test(
					codeOnly,
				),
				false,
				`Unsafe sink in ${rel}`,
			);
			assert.equal(
				/\bAsyncZipDeflate\b/.test(codeOnly),
				false,
				`AsyncZipDeflate in ${rel}`,
			);
			const htmlStyleRe = /<(?!bottom\b)[^>]*\sstyle\s*=\s*["']/i;
			assert.equal(
				htmlStyleRe.test(codeOnly),
				false,
				`Inline HTML style attribute in ${rel}`,
			);
		}
	});

	test("dist/sw.js uses project cache prefix and precaches built Worker chunk(s)", () => {
		const sw = fs.readFileSync(path.join(DIST_DIR, "sw.js"), "utf8");
		assert.equal(sw.includes('"corretor-planilha-excel-"'), true);
		assert.equal(sw.includes("amm-hub-"), false);
		assert.equal(sw.includes("qr-estatico-"), false);
		assert.match(sw, /\.\/assets\/spreadsheet\.worker-[^"]+\.js/);
	});

	test("tracked project files contain zero absolute home-directory leaks", () => {
		const tracked = execFileSync("git", ["ls-files"], {
			cwd: REPO_ROOT,
			encoding: "utf8",
		})
			.trim()
			.split("\n")
			.filter(Boolean);
		const binExts = new Set([".png", ".jpg", ".jpeg", ".ico", ".woff2"]);
		const leakRe = new RegExp(`(?:\\${String.fromCharCode(36)}HOME/|/home/)`);
		for (const rel of tracked) {
			if (binExts.has(path.extname(rel))) continue;
			if (rel === "tests/unit/hygiene.test.js") continue;
			const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
			assert.equal(leakRe.test(content), false, `Home-path leak in ${rel}`);
		}
	});

	test("package-lock.json omits banned packages and enforces patched minimum versions", () => {
		const lock = JSON.parse(
			fs.readFileSync(path.join(REPO_ROOT, "package-lock.json"), "utf8"),
		);
		const pkgs = lock.packages || {};
		for (const banned of ["xlsx", "exceljs", "jschardet"]) {
			assert.equal(
				Boolean(pkgs[`node_modules/${banned}`]),
				false,
				`Banned package ${banned} found in package-lock.json`,
			);
		}
		const fflateVer = pkgs["node_modules/fflate"]?.version;
		const papaVer = pkgs["node_modules/papaparse"]?.version;
		assert.ok(fflateVer, "fflate missing from package-lock.json");
		assert.ok(papaVer, "papaparse missing from package-lock.json");
		assert.equal(
			compareSemverLessThan(fflateVer, "0.8.3"),
			false,
			`fflate ${fflateVer} < 0.8.3`,
		);
		assert.equal(
			compareSemverLessThan(papaVer, "5.7.1"),
			false,
			`papaparse ${papaVer} < 5.7.1`,
		);
	});
});
