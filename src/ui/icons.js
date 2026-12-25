/**
 * Pure SVG DOM icon builders matching the approved prototype geometry verbatim.
 */
import { createSvg } from "./dom.js";

function baseStrokeAttrs(size, strokeWidth, extraClass = "") {
	const attrs = {
		width: size,
		height: size,
		viewBox: "0 0 20 20",
		fill: "none",
		stroke: "currentColor",
		"stroke-width": strokeWidth,
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"aria-hidden": "true",
	};
	if (extraClass) attrs.class = extraClass;
	return attrs;
}

export function createAlertCircleIcon(size = 18, extraClass = "") {
	return createSvg(baseStrokeAttrs(size, 2, extraClass), [
		["circle", { cx: 10, cy: 10, r: 8 }],
		["line", { x1: 10, y1: 6, x2: 10, y2: 10.5 }],
		["circle", { cx: 10, cy: 13.8, r: 0.7, fill: "currentColor" }],
	]);
}

export function createWarningTriangleIcon(size = 18, extraClass = "") {
	return createSvg(baseStrokeAttrs(size, 2, extraClass), [
		["path", { d: "M10 3L2 17h16L10 3z" }],
		["line", { x1: 10, y1: 8.5, x2: 10, y2: 12.5 }],
		["circle", { cx: 10, cy: 14.8, r: 0.6, fill: "currentColor" }],
	]);
}

export function createCalendarIcon(size = 18, extraClass = "") {
	return createSvg(baseStrokeAttrs(size, 2, extraClass), [
		["rect", { x: 3, y: 4, width: 14, height: 13, rx: 2 }],
		["line", { x1: 3, y1: 8.5, x2: 17, y2: 8.5 }],
	]);
}

export function createShieldIcon(size = 18, extraClass = "") {
	return createSvg(baseStrokeAttrs(size, 2, extraClass), [
		[
			"path",
			{
				d: "M10 2.5l7 3.2v4.8c0 4.2-2.9 7.2-7 8.5-4.1-1.3-7-4.3-7-8.5V5.7l7-3.2z",
			},
		],
	]);
}

export function createLockSmallIcon() {
	return createSvg(baseStrokeAttrs(11, 2.2), [
		["rect", { x: 4, y: 9, width: 12, height: 8, rx: 2 }],
		["path", { d: "M7 9V6a3 3 0 0 1 6 0v3" }],
	]);
}

export function createCheckIcon(size = 18, strokeWidth = 2.1) {
	return createSvg(baseStrokeAttrs(size, strokeWidth), [
		["polyline", { points: "4.5 10.5 8.2 14.2 15.5 6.5" }],
	]);
}
