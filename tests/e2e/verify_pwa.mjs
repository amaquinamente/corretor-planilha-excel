import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import {
	buildSyntheticValidFixtures,
	inspectXlsxViaPython,
} from "../unit/fixtures.js";
import {
	attachErrorCollectors,
	comparePngBuffers,
	finalizeErrorCheck,
	findChromeExecutable,
	startStaticServer,
} from "./helpers.mjs";

const VIEWPORTS = [
	{ name: "desktop", width: 1280, height: 800 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 390, height: 844 },
];

async function settleVisualState(page) {
	await page.mouse.move(0, 0);
	await page.evaluate(
		() =>
			new Promise((resolve) => {
				document.activeElement?.blur?.();
				document.fonts.ready.then(() => {
					window.scrollTo(0, 0);
					setTimeout(() => {
						requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
					}, 220);
				});
			}),
	);
}

async function applyThemeAndCapture(page, url, theme, actionFn) {
	await page.goto(url, { waitUntil: "load" });
	await page.click(`[data-theme-opt="${theme}"]`);
	if (actionFn) await actionFn(page);
	await settleVisualState(page);
	return page.screenshot({ fullPage: true, animations: "disabled" });
}

async function captureBrokenSalesState(page, tabId) {
	await page.click('[data-sample="broken-sales"]');
	await page.waitForSelector("#workspaceView:not([hidden])", {
		timeout: 10_000,
	});
	if (tabId !== "tabAfter") await page.click(`#${tabId}`);
}

async function runSingleDiff(
	browser,
	baseUrl,
	label,
	viewport,
	theme,
	actionFn,
) {
	const ctxProd = await browser.newContext({
		viewport,
		reducedMotion: "reduce",
		serviceWorkers: "block",
	});
	const ctxProto = await browser.newContext({
		viewport,
		reducedMotion: "reduce",
		serviceWorkers: "block",
	});
	try {
		const pProd = await ctxProd.newPage();
		const pProto = await ctxProto.newPage();
		const bufProd = await applyThemeAndCapture(
			pProd,
			`${baseUrl}/`,
			theme,
			actionFn,
		);
		const bufProto = await applyThemeAndCapture(
			pProto,
			`${baseUrl}/__proto__/`,
			theme,
			actionFn,
		);
		const diff = comparePngBuffers(bufProd, bufProto);
		return {
			label,
			viewport: `${viewport.width}x${viewport.height}`,
			theme,
			...diff,
		};
	} finally {
		await ctxProd.close();
		await ctxProto.close();
	}
}

async function runPixelDiffMatrix(browser, baseUrl) {
	const results = [];
	for (const vp of VIEWPORTS) {
		for (const theme of ["light", "dark"]) {
			results.push(
				await runSingleDiff(
					browser,
					baseUrl,
					`arrival-${vp.name}`,
					{ width: vp.width, height: vp.height },
					theme,
					null,
				),
			);
		}
	}
	const desktopVp = { width: 1280, height: 800 };
	for (const theme of ["light", "dark"]) {
		for (const tabId of ["tabAfter", "tabBefore", "tabCompare"]) {
			results.push(
				await runSingleDiff(
					browser,
					baseUrl,
					`broken-sales-${tabId}`,
					desktopVp,
					theme,
					(p) => captureBrokenSalesState(p, tabId),
				),
			);
		}
	}
	for (const r of results) {
		assert.equal(
			r.diffPixels,
			0,
			`Pixel diff failed for ${r.label} (${r.viewport} ${r.theme}): ${r.diffPct.toFixed(4)}% (${r.diffPixels} px, maxDelta=${r.maxDelta})`,
		);
	}
	return results;
}

async function runOfflineSubpathCheck(browser, baseUrl, routePath) {
	const ctx = await browser.newContext({
		viewport: { width: 1280, height: 800 },
		reducedMotion: "reduce",
		acceptDownloads: true,
	});
	try {
		const page = await ctx.newPage();
		const errors = await attachErrorCollectors(page, baseUrl);
		await page.goto(`${baseUrl}${routePath}`, { waitUntil: "networkidle" });
		const cacheInfo = await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
			const keys = await caches.keys();
			const projKey = keys.find((k) =>
				k.startsWith("corretor-planilha-excel-"),
			);
			if (!projKey) return { projKey: null, assets: [] };
			const cache = await caches.open(projKey);
			const reqs = await cache.keys();
			return {
				projKey,
				assets: reqs.map((r) => new URL(r.url).pathname),
			};
		});
		assert.ok(cacheInfo.projKey, `Missing SW cache on ${routePath}`);
		assert.ok(
			cacheInfo.assets.some((p) => /spreadsheet\.worker-[^/]+\.js$/.test(p)),
			`Worker chunk not precached on ${routePath}: ${cacheInfo.assets.join(",")}`,
		);

		await ctx.setOffline(true);
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.waitForSelector("#arrivalView:not([hidden])", { timeout: 5000 });
		await page.click('[data-sample="broken-sales"]');
		await page.waitForSelector("#workspaceView:not([hidden])", {
			timeout: 10_000,
		});
		const dlPromise = page.waitForEvent("download");
		await page.click("#btnExportXlsx");
		const dl = await dlPromise;
		const dlPath = await dl.path();
		const dlBytes = fs.readFileSync(dlPath);
		assert.deepEqual([...dlBytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
		await finalizeErrorCheck(page, errors, `offline:${routePath}`);
		return {
			routePath,
			cacheName: cacheInfo.projKey,
			assetCount: cacheInfo.assets.length,
		};
	} finally {
		await ctx.close();
	}
}

async function verifyFailClosedUploads(page) {
	const cases = [
		{ name: "empty.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) },
		{
			name: "doc.pdf",
			mimeType: "application/pdf",
			buffer: Buffer.from("%PDF-1.4\n"),
		},
		{
			name: "img.png",
			mimeType: "image/png",
			buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		},
		{
			name: "sheet.xlsx",
			mimeType: "application/octet-stream",
			buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
		},
	];
	for (const c of cases) {
		await page.setInputFiles("#fileInput", c);
		await page.waitForSelector("#fileErrorBanner:not([hidden])", {
			timeout: 5000,
		});
		const title = await page.textContent("#fileErrorTitle");
		assert.ok(title && title.trim().length > 5, `Empty error for ${c.name}`);
	}
}

async function switchToArrival(page) {
	await page.click("#btnSwitchFile");
	await page.waitForSelector("#arrivalView:not([hidden])", { timeout: 5000 });
}

async function uploadAndWaitForWorkspace(page, filePayload, timeout = 10_000) {
	await page.setInputFiles("#fileInput", filePayload);
	await page.waitForFunction(
		(name) => {
			const ws = document.getElementById("workspaceView");
			const fn = document.getElementById("activeFileName");
			return ws && !ws.hidden && fn && fn.textContent?.trim() === name;
		},
		filePayload.name,
		{ timeout },
	);
}

async function verifyManualControlsAndPopover(page) {
	await page.click('[data-sample="ambiguous-dates"]');
	await page.waitForSelector("#workspaceView:not([hidden])", {
		timeout: 10_000,
	});
	assert.equal(await page.isHidden("#manualAdjustmentsPanel"), false);

	await page.selectOption("#selectDelimiter", ",");
	await page.selectOption("#selectEncoding", "utf-8");
	await page.uncheck("#checkDoubleAccent");
	await page.check("#checkDoubleAccent");
	await page.click("#btnHeaderPlus");
	await page.click("#btnHeaderMinus");
	await page.check("#checkNoHeader");
	await page.uncheck("#checkNoHeader");
	await page.selectOption("#selectDateOrder", "mdy");
	await page.uncheck("#checkFormulaSafe");
	await page.check("#checkFormulaSafe");

	await switchToArrival(page);
	await page.click('[data-sample="already-truncated"]');
	await page.waitForSelector("#workspaceView:not([hidden])", {
		timeout: 10_000,
	});
	assert.ok((await page.textContent("#warningsStrip")).includes("3,52E+43"));

	await switchToArrival(page);
	await page.click('[data-sample="broken-sales"]');
	await page.waitForSelector("#workspaceView:not([hidden])", {
		timeout: 10_000,
	});
	await page.click('[data-col-idx="2"]');
	await page.waitForSelector("#colRulePopover:not([hidden])");
	await page.click('[data-col-rule="number"]');
	await page.waitForFunction(
		() => {
			const txt = document.querySelector("#sheetTable")?.textContent || "";
			return txt.includes("Perde zero inicial!") || txt.includes("4,12E+12");
		},
		{ timeout: 5000 },
	);
}

async function verifyMessyAndXssAndDownload(page) {
	const fx = buildSyntheticValidFixtures();
	const messyCsv = [
		"sep=;",
		"Data;Descri\u00C3\u00A7\u00C3\u00A3o;CNPJ;Chave NF-e;Valor",
		`14/03/2026;<img src=x onerror="window.__xssFired=true">;${fx.cnpjV1LeadingZero};${fx.nfePre2019};-120,50`,
		`15/03/2026;A\u00C3\u00A7\u00C3\u00A3o S\u00C3\u00A3o Paulo;${fx.cnpjV2};${fx.nfePre2019};R$ 1.249,90`,
	].join("\r\n");
	await switchToArrival(page);
	await uploadAndWaitForWorkspace(page, {
		name: "messy_xss.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(messyCsv, "utf8"),
	});
	const xssState = await page.evaluate(() => ({
		fired: window.__xssFired,
		imgs: document.querySelectorAll("#sheetTable img").length,
		text: document.querySelector("#sheetTable")?.textContent || "",
	}));
	assert.equal(xssState.fired, false);
	assert.equal(xssState.imgs, 0);
	assert.ok(xssState.text.includes("<img src=x onerror="));
	assert.ok(xssState.text.includes("Ação São Paulo"));

	const dlPromise = page.waitForEvent("download");
	await page.click("#btnExportXlsx");
	const dl = await dlPromise;
	const dlBytes = fs.readFileSync(await dl.path());
	const parsed = inspectXlsxViaPython(dlBytes);
	assert.equal(parsed.names.includes("xl/sharedStrings.xml"), false);
	assert.equal(parsed.cells.C2.is, fx.cnpjV1LeadingZero);
	assert.equal(parsed.cells.D2.is, fx.nfePre2019);
	assert.equal(parsed.cells.E2.v, "-120.5");
}

async function verifyLargeOver2MbUpload(page) {
	const header = "Data;Descricao;CNPJ;Valor\r\n";
	const rowLine =
		"14/03/2026;Venda Balcao Sao Paulo;04123456000189;-120,50\r\n";
	const rowCount = 42_000;
	const bigCsv = header + rowLine.repeat(rowCount);
	assert.ok(Buffer.byteLength(bigCsv, "utf8") > 2 * 1024 * 1024);

	await switchToArrival(page);
	await uploadAndWaitForWorkspace(
		page,
		{
			name: "large_over_2mb.csv",
			mimeType: "text/csv",
			buffer: Buffer.from(bigCsv, "utf8"),
		},
		25_000,
	);
	const counterText = await page.textContent("#gridRowCounter");
	assert.ok(
		counterText.includes(String(rowCount)),
		`Expected ${rowCount} rows without 2MB truncation, got: ${counterText}`,
	);
	const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
	await page.click("#btnExportXlsx");
	const dl = await dlPromise;
	const dlBytes = fs.readFileSync(await dl.path());
	const parsed = inspectXlsxViaPython(dlBytes, { summaryOnly: true });
	assert.equal(parsed.rowCount, rowCount + 1);
	assert.ok(parsed.cells[`A${rowCount + 1}`], "Last exported row missing!");
	return { bytes: Buffer.byteLength(bigCsv, "utf8"), rows: rowCount };
}

async function runInteractiveChecks(browser, baseUrl) {
	const ctx = await browser.newContext({
		viewport: { width: 1280, height: 800 },
		reducedMotion: "reduce",
		acceptDownloads: true,
		serviceWorkers: "block",
	});
	try {
		const page = await ctx.newPage();
		const errors = await attachErrorCollectors(page, baseUrl);
		await page.goto(`${baseUrl}/`, { waitUntil: "load" });
		await verifyFailClosedUploads(page);
		await verifyManualControlsAndPopover(page);
		await verifyMessyAndXssAndDownload(page);
		const largeStats = await verifyLargeOver2MbUpload(page);
		await finalizeErrorCheck(page, errors, "interactive");
		return largeStats;
	} finally {
		await ctx.close();
	}
}

export async function runVerifyPwa() {
	const { server, baseUrl } = await startStaticServer();
	const executablePath = findChromeExecutable();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
	});
	try {
		const pixelDiffs = await runPixelDiffMatrix(browser, baseUrl);
		const offlineRoot = await runOfflineSubpathCheck(browser, baseUrl, "/");
		const offlineSubpath = await runOfflineSubpathCheck(
			browser,
			baseUrl,
			"/corretor-planilha-excel/",
		);
		const largeStats = await runInteractiveChecks(browser, baseUrl);
		return { pixelDiffs, offlineRoot, offlineSubpath, largeStats };
	} finally {
		await browser.close();
		server.close();
	}
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
	const report = await runVerifyPwa();
	console.log(JSON.stringify(report, null, 2));
}
