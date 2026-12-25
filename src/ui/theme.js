/**
 * 3-way theme controller (light default, dark, system) synced to OS preference.
 */

const STORAGE_THEME_KEY = "br_sheet_fixer_theme";

function readSavedTheme() {
	try {
		const v = localStorage.getItem(STORAGE_THEME_KEY);
		if (v === "light" || v === "dark" || v === "system") return v;
	} catch {
		// Ignore restricted storage environments.
	}
	return "light";
}

function saveTheme(pref) {
	try {
		localStorage.setItem(STORAGE_THEME_KEY, pref);
	} catch {
		// Ignore restricted storage environments.
	}
}

export function initThemeController() {
	const osDarkQuery = window.matchMedia
		? window.matchMedia("(prefers-color-scheme: dark)")
		: null;
	let currentThemePref = readSavedTheme();
	const buttons = document.querySelectorAll(".theme-btn");

	function applyTheme(pref) {
		currentThemePref = pref;
		const resolved =
			pref === "system" ? (osDarkQuery?.matches ? "dark" : "light") : pref;
		document.documentElement.setAttribute("data-theme", resolved);
		for (const btn of buttons) {
			const isMatch = btn.getAttribute("data-theme-opt") === pref;
			btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
		}
	}

	applyTheme(currentThemePref);

	if (osDarkQuery) {
		const onOsChange = () => {
			if (currentThemePref === "system") applyTheme("system");
		};
		if (osDarkQuery.addEventListener) {
			osDarkQuery.addEventListener("change", onOsChange);
		} else if (osDarkQuery.addListener) {
			osDarkQuery.addListener(onOsChange);
		}
	}

	for (const btn of buttons) {
		btn.addEventListener("click", () => {
			const chosen = btn.getAttribute("data-theme-opt");
			if (!chosen) return;
			saveTheme(chosen);
			applyTheme(chosen);
		});
	}
}
