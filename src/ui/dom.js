/**
 * Safe DOM element constructors (zero innerHTML sinks) and pt-BR formatting helpers.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export function createEl(tag, className = "", text = "") {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== "") node.textContent = text;
	return node;
}

export function createSvg(attrs, children = []) {
	const svg = document.createElementNS(SVG_NS, "svg");
	for (const [key, val] of Object.entries(attrs)) {
		svg.setAttribute(key, String(val));
	}
	for (const [tag, childAttrs] of children) {
		const child = document.createElementNS(SVG_NS, tag);
		for (const [key, val] of Object.entries(childAttrs)) {
			child.setAttribute(key, String(val));
		}
		svg.appendChild(child);
	}
	return svg;
}

export function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1).replace(".", ",")} KB`;
	}
	return `${(bytes / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
}

export function delimiterHumanName(d) {
	if (d === "\t") return "Tabulação";
	return d;
}

export function delimiterFullLabel(d) {
	if (d === ";") return "Ponto e vírgula (;)";
	if (d === ",") return "Vírgula (,)";
	if (d === "\t") return "Tabulação";
	if (d === "|") return "Barra vertical (|)";
	return d;
}
