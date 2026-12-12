import { describe, expect, it } from "vitest";

import {
	parseSemanticMarkup,
	parseSemanticMarkupLine,
	type SemanticParseResult,
	type SemanticSpan,
} from "../../../src/core/semantic-markup";

function firstSpan(result: SemanticParseResult): SemanticSpan {
	const span = result.spans[0];
	if (!span) throw new Error("expected a span");
	return span;
}
import { semanticClassIds } from "../../../src/core/semantic-classes";

function idsOf(spans: readonly SemanticSpan[]): string[] {
	return spans.map((span) => span.classIds.join(" "));
}

describe("ADR-004 parser v1 — grammar", () => {
	it("parses a single-class span", () => {
		const result = parseSemanticMarkupLine("[содержимое]{.st-le}");
		expect(result.spans).toHaveLength(1);
		const span = firstSpan(result);
		expect(span.content).toBe("содержимое");
		expect(span.classIds).toEqual(["st-le"]);
		expect(span.start).toBe(0);
		expect(span.end).toBe(20);
		expect(span.contentStart).toBe(1);
		expect(span.contentEnd).toBe(11);
		expect(span.combinationStatus).toBe("allowed");
	});

	it("parses multi-class spans with canonical ordering regardless of source order", () => {
		const result = parseSemanticMarkupLine("[beautiful]{.st-fo .st-le}");
		expect(result.spans).toHaveLength(1);
		expect(firstSpan(result).classIds).toEqual(["st-le", "st-fo"]);
		const reversed = parseSemanticMarkupLine("[beautiful]{.st-le .st-fo}");
		expect(firstSpan(reversed).classIds).toEqual(["st-le", "st-fo"]);
	});

	it("keeps inline Markdown content intact", () => {
		const result = parseSemanticMarkupLine("[**Present Perfect**]{.st-te}");
		expect(result.spans).toHaveLength(1);
		expect(firstSpan(result).content).toBe("**Present Perfect**");
	});

	it("parses adjacent spans on one line", () => {
		const result = parseSemanticMarkupLine("[a]{.st-le}[b]{.st-fo}");
		expect(idsOf(result.spans)).toEqual(["st-le", "st-fo"]);
		const spaced = parseSemanticMarkupLine("before [a]{.st-le} mid [b]{.st-fo} after");
		expect(idsOf(spaced.spans)).toEqual(["st-le", "st-fo"]);
		expect(spaced.spans[1]?.content).toBe("b");
	});

	it("handles Cyrillic, IPA and emoji content", () => {
		const result = parseSemanticMarkupLine("[привет ˈwɔːtər 🌊]{.st-fo}");
		expect(result.spans).toHaveLength(1);
		expect(firstSpan(result).content).toBe("привет ˈwɔːtər 🌊");
	});

	it("rejects empty content with a diagnostic and keeps text literal", () => {
		const result = parseSemanticMarkupLine("[]{.st-le}");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics.map((d) => d.code)).toEqual(["st-markup-empty-content"]);
	});

	it("rejects duplicate IDs with a diagnostic and keeps text literal", () => {
		const result = parseSemanticMarkupLine("[a]{.st-le .st-le}");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics.map((d) => d.code)).toEqual(["st-markup-duplicate-id"]);
	});

	it("rejects unknown IDs with a diagnostic and keeps text literal", () => {
		const result = parseSemanticMarkupLine("[a]{.st-zzz}");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics.map((d) => d.code)).toEqual(["st-markup-unknown-id"]);
		expect(result.diagnostics[0]?.severity).toBe("warning");
	});

	it("keeps non-class attributes literal with a malformed diagnostic", () => {
		const result = parseSemanticMarkupLine("[a]{.foo}");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics.map((d) => d.code)).toEqual(["st-markup-malformed"]);
	});

	it("keeps arbitrary attributes such as id, style and url literal", () => {
		for (const attrs of ["{#header}", "{style=color:red}", "{url=https://x}"]) {
			const result = parseSemanticMarkupLine(`[a]${attrs}`);
			expect(result.spans).toHaveLength(0);
			expect(result.diagnostics).toHaveLength(0);
		}
	});

	it("reports malformed braces and keeps the construct literal", () => {
		const unclosed = parseSemanticMarkupLine("[a]{.st-le");
		expect(unclosed.spans).toHaveLength(0);
		expect(unclosed.diagnostics.map((d) => d.code)).toEqual(["st-markup-malformed"]);
		const noAttrs = parseSemanticMarkupLine("[a]");
		expect(noAttrs.spans).toHaveLength(0);
		expect(noAttrs.diagnostics).toHaveLength(0);
	});

	it("does not treat links, reference links or images as spans", () => {
		const text = "[text](https://example.com) and [ref][1] and ![alt](img.png)";
		const result = parseSemanticMarkupLine(text);
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics).toHaveLength(0);
	});

	it("never parses inside inline code spans", () => {
		const result = parseSemanticMarkupLine("use `[[a]{.st-le}](x)` literally");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics).toHaveLength(0);
	});

	it("never parses inside fenced code blocks", () => {
		const source = [
			"para [a]{.st-le}",
			"```",
			"[b]{.st-fo}",
			"```",
			"tail [c]{.st-te}",
			"~~~md",
			"[d]{.st-mi}",
			"~~~",
		].join("\n");
		const result = parseSemanticMarkup(source);
		expect(idsOf(result.spans)).toEqual(["st-le", "st-te"]);
	});

	it("respects escape sequences", () => {
		const result = parseSemanticMarkupLine("\\[a]{.st-le}");
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics).toHaveLength(0);
	});

	it("handles balanced brackets inside span content", () => {
		const result = parseSemanticMarkupLine("[see [term] here]{.st-le}");
		expect(result.spans).toHaveLength(1);
		expect(firstSpan(result).content).toBe("see [term] here");
	});

	it("rejects nested semantic spans and keeps the inner span", () => {
		const result = parseSemanticMarkupLine("[outer [inner]{.st-fo} tail]{.st-le}");
		expect(idsOf(result.spans)).toEqual(["st-fo"]);
		expect(result.diagnostics.map((d) => d.code)).toEqual(["st-markup-nested-span"]);
	});

	it("is deterministic across repeated parses", () => {
		const text = "[a]{.st-le} [b]{.st-fo .st-le} [c](url) [d]{.st-te}";
		const first = parseSemanticMarkup(text);
		const second = parseSemanticMarkup(text);
		expect(first).toEqual(second);
	});
});

describe("ADR-004 parser v1 — combination matrix", () => {
	it("reports all four combination statuses", () => {
		const statuses = new Set<string>();
		for (const a of semanticClassIds) {
			for (const b of semanticClassIds) {
				if (a === b) continue;
				const span = parseSemanticMarkupLine(`[x]{.${a} .${b}}`);
				statuses.add(span.spans[0]?.combinationStatus ?? "rejected");
			}
		}
		expect(statuses).toEqual(new Set(["allowed", "disallowed", "contextual", "undecided"]));
	});
});

describe("ADR-004 parser v1 — scale and pathological input", () => {
	it("handles a large document in linear time", () => {
		const paragraph = "Some text [word]{.st-le} more text [фраза]{.st-fo} tail. ";
		const source = paragraph.repeat(2000);
		const started = Date.now();
		const result = parseSemanticMarkup(source);
		const duration = Date.now() - started;
		expect(result.spans).toHaveLength(4000);
		expect(duration).toBeLessThan(3000);
	});

	it("survives pathological bracket input without quadratic blowup", () => {
		const source = "[".repeat(20000);
		const started = Date.now();
		const result = parseSemanticMarkup(source);
		const duration = Date.now() - started;
		expect(result.spans).toHaveLength(0);
		expect(result.diagnostics).toHaveLength(0);
		expect(duration).toBeLessThan(3000);
	});

	it("scans only the requested line region for CM6 usage", () => {
		const result = parseSemanticMarkupLine("..[a]{.st-le}", 100);
		expect(result.spans[0]?.start).toBe(102);
	});
});
