import assert from "node:assert/strict";
import { test } from "node:test";
import { runVerifyPwa } from "./verify_pwa.mjs";

test("offline PWA, subpath, interactive flows, >2MB export, and 1:1 pixel-diff matrix", async () => {
	const report = await runVerifyPwa();
	assert.equal(report.pixelDiffs.length, 12);
	for (const row of report.pixelDiffs) {
		assert.equal(row.diffPixels, 0, `Non-zero pixel diff on ${row.label}`);
	}
	assert.ok(
		report.offlineRoot.cacheName.startsWith("corretor-planilha-excel-"),
	);
	assert.ok(
		report.offlineSubpath.cacheName.startsWith("corretor-planilha-excel-"),
	);
	assert.ok(report.largeStats.bytes > 2 * 1024 * 1024);
});
