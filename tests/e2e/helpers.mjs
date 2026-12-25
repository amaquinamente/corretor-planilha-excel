import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const DIST_DIR = path.join(REPO_ROOT, "dist");
export const PROTO_PATH = path.join(
	REPO_ROOT,
	"docs/design_references/corretor_de_planilhas_para_o_excel_100_offline_1_1.html",
);

const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml; charset=utf-8",
	".png": "image/png",
	".webmanifest": "application/manifest+json; charset=utf-8",
	".json": "application/json; charset=utf-8",
};

export function findChromeExecutable() {
	const candidates = [
		process.env.PLAYWRIGHT_CHROME_PATH,
		path.join(
			os.homedir(),
			".cache/ms-playwright/chromium-1259/chrome-linux64/chrome",
		),
		path.join(
			os.homedir(),
			".cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell",
		),
	].filter(Boolean);
	for (const c of candidates) {
		if (fs.existsSync(c)) return c;
	}
	return undefined;
}

export function loadSanitizedProtoHtml() {
	const raw = fs.readFileSync(PROTO_PATH, "utf8");
	const lines = raw.split(/\r?\n/);
	return `${lines.slice(0, 4047).join("\n")}\n`;
}

function resolveDistFile(urlPath) {
	let rel = urlPath;
	if (rel.startsWith("/corretor-planilha-excel/")) {
		rel = rel.slice("/corretor-planilha-excel".length);
	}
	if (rel === "/") rel = "/index.html";
	const filePath = path.resolve(DIST_DIR, `.${rel}`);
	if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath)) return null;
	if (fs.statSync(filePath).isDirectory()) return null;
	return filePath;
}

export function startStaticServer() {
	const sanitizedProto = loadSanitizedProtoHtml();
	return new Promise((resolve) => {
		const server = http.createServer((req, res) => {
			const urlPath = (req.url || "/").split("?")[0];
			if (urlPath === "/__proto__/" || urlPath === "/__proto__/index.html") {
				res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
				res.end(sanitizedProto);
				return;
			}
			if (urlPath === "/corretor-planilha-excel") {
				res.writeHead(302, { Location: "/corretor-planilha-excel/" });
				res.end();
				return;
			}
			const filePath = resolveDistFile(urlPath);
			if (!filePath) {
				res.writeHead(404);
				res.end("Not found");
				return;
			}
			const ext = path.extname(filePath);
			res.writeHead(200, {
				"Content-Type": MIME[ext] || "application/octet-stream",
			});
			res.end(fs.readFileSync(filePath));
		});
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address();
			resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
		});
	});
}

function paethPredictor(a, b, c) {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	return pb <= pc ? b : c;
}

function unfilterRow(filterType, row, prev, bpp) {
	for (let i = 0; i < row.length; i++) {
		const left = i >= bpp ? row[i - bpp] : 0;
		const up = prev ? prev[i] : 0;
		const upLeft = prev && i >= bpp ? prev[i - bpp] : 0;
		if (filterType === 1) row[i] = (row[i] + left) & 0xff;
		else if (filterType === 2) row[i] = (row[i] + up) & 0xff;
		else if (filterType === 3) row[i] = (row[i] + ((left + up) >> 1)) & 0xff;
		else if (filterType === 4) {
			row[i] = (row[i] + paethPredictor(left, up, upLeft)) & 0xff;
		}
	}
}

export function decodePng(buf) {
	const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	for (let i = 0; i < 8; i++) {
		if (buf[i] !== sig[i]) throw new Error("Invalid PNG signature");
	}
	let pos = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	const idatParts = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos);
		const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
		const data = buf.subarray(pos + 8, pos + 8 + len);
		if (type === "IHDR") {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			bitDepth = data[8];
			colorType = data[9];
		} else if (type === "IDAT") {
			idatParts.push(data);
		} else if (type === "IEND") {
			break;
		}
		pos += 12 + len;
	}
	if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
		throw new Error(
			`Unsupported PNG format depth=${bitDepth} type=${colorType}`,
		);
	}
	const bpp = colorType === 6 ? 4 : 3;
	const stride = width * bpp;
	const raw = zlib.inflateSync(Buffer.concat(idatParts));
	const rgba = new Uint8Array(width * height * 4);
	let prev = null;
	for (let y = 0; y < height; y++) {
		const filterType = raw[y * (stride + 1)];
		const row = Buffer.from(
			raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)),
		);
		unfilterRow(filterType, row, prev, bpp);
		prev = row;
		for (let x = 0; x < width; x++) {
			const src = x * bpp;
			const dst = (y * width + x) * 4;
			rgba[dst] = row[src];
			rgba[dst + 1] = row[src + 1];
			rgba[dst + 2] = row[src + 2];
			rgba[dst + 3] = bpp === 4 ? row[src + 3] : 255;
		}
	}
	return { width, height, rgba };
}

export function comparePngBuffers(bufA, bufB) {
	const a = decodePng(bufA);
	const b = decodePng(bufB);
	if (a.width !== b.width || a.height !== b.height) {
		return {
			width: a.width,
			height: a.height,
			otherWidth: b.width,
			otherHeight: b.height,
			totalPixels: Math.max(a.width * a.height, b.width * b.height),
			diffPixels: Math.max(a.width * a.height, b.width * b.height),
			diffPct: 100,
			maxDelta: 255,
		};
	}
	const totalPixels = a.width * a.height;
	let diffPixels = 0;
	let maxDelta = 0;
	for (let i = 0; i < totalPixels * 4; i += 4) {
		const dr = Math.abs(a.rgba[i] - b.rgba[i]);
		const dg = Math.abs(a.rgba[i + 1] - b.rgba[i + 1]);
		const db = Math.abs(a.rgba[i + 2] - b.rgba[i + 2]);
		const da = Math.abs(a.rgba[i + 3] - b.rgba[i + 3]);
		const pxMax = Math.max(dr, dg, db, da);
		if (pxMax > 0) {
			diffPixels++;
			if (pxMax > maxDelta) maxDelta = pxMax;
		}
	}
	return {
		width: a.width,
		height: a.height,
		totalPixels,
		diffPixels,
		diffPct: (diffPixels / totalPixels) * 100,
		maxDelta,
	};
}

export async function attachErrorCollectors(page, baseOrigin) {
	const errors = {
		console: [],
		pageErrors: [],
		cspViolations: [],
		http404: [],
		externalRequests: [],
	};
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.console.push(msg.text());
	});
	page.on("pageerror", (err) => errors.pageErrors.push(String(err)));
	page.on("response", (res) => {
		if (res.status() === 404) errors.http404.push(res.url());
	});
	page.on("request", (req) => {
		const u = req.url();
		if (u.startsWith("data:") || u.startsWith("blob:")) return;
		if (!u.startsWith(baseOrigin)) errors.externalRequests.push(u);
	});
	await page.addInitScript(() => {
		window.__cspViolations = [];
		window.__xssFired = false;
		document.addEventListener("securitypolicyviolation", (ev) => {
			window.__cspViolations.push({
				blockedURI: ev.blockedURI,
				violatedDirective: ev.violatedDirective,
			});
		});
	});
	return errors;
}

export async function finalizeErrorCheck(page, errors, label) {
	const csp = await page.evaluate(() => window.__cspViolations || []);
	errors.cspViolations.push(...csp);
	const problems = [];
	if (errors.console.length)
		problems.push(`console=${errors.console.join(";")}`);
	if (errors.pageErrors.length)
		problems.push(`page=${errors.pageErrors.join(";")}`);
	if (errors.cspViolations.length) {
		problems.push(`csp=${JSON.stringify(errors.cspViolations)}`);
	}
	if (errors.http404.length) problems.push(`404=${errors.http404.join(";")}`);
	if (errors.externalRequests.length) {
		problems.push(`ext=${errors.externalRequests.join(";")}`);
	}
	if (problems.length > 0) {
		throw new Error(`[${label}] Runtime violations: ${problems.join(" | ")}`);
	}
}
