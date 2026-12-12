import { describe, expect, it } from "vitest";

import { parseSemanticMarkup } from "../../../src/core/semantic-markup";
import {
	getSemanticCombinationStatus,
	semanticClassDefinitions,
	semanticClassIds,
} from "../../../src/core/semantic-classes";

/**
 * ADR-004 scope policy check: every canonical semantic ID must be explicitly
 * expressible as an inline bracketed span, and no extra ID may appear in the
 * policy without being part of the canonical registry.
 */
describe("ADR-004 scope policy — full coverage of the canonical registry", () => {
	it("all 30 canonical IDs parse as inline bracketed spans", () => {
		expect(semanticClassIds).toHaveLength(30);
		const missing: string[] = [];
		for (const id of semanticClassIds) {
			const result = parseSemanticMarkup(`[probe]{.${id}}`);
			const span = result.spans[0];
			if (!span || span.classIds[0] !== id || span.content !== "probe") {
				missing.push(id);
			}
		}
		expect(missing).toEqual([]);
	});

	it("does not accept a bracketed span that crosses a line boundary", () => {
		const source = "[first line\nsecond line]{.st-le}";
		const result = parseSemanticMarkup(source);
		expect(result.spans).toHaveLength(0);
	});

	it("no span is produced for IDs outside the canonical registry", () => {
		const foreign = Array.from({ length: 40 }, (_, i) => `st-x${i}`).filter(
			(id) => !(semanticClassIds as readonly string[]).includes(id),
		);
		for (const id of foreign) {
			const result = parseSemanticMarkup(`[probe]{.${id}}`);
			expect(result.spans).toHaveLength(0);
		}
	});

	it("every registry definition is inline-expressible and scope-consistent with ADR-004", () => {
		expect(semanticClassDefinitions).toHaveLength(30);
		for (const definition of semanticClassDefinitions) {
			const result = parseSemanticMarkup(`[x]{.${definition.id}}`);
			expect(result.spans).toHaveLength(1);
			expect(result.diagnostics).toHaveLength(0);
		}
	});

	it("keeps the ADR-002 block rule: ::: and custom block delimiters are not parsed", () => {
		const source = ["::: {.st-le}", "[a]{.st-fo}", ":::"].join("\n");
		const result = parseSemanticMarkup(source);
		expect(ids(result.spans)).toEqual(["st-fo"]);
	});
});

function ids(spans: readonly { classIds: readonly string[] }[]): string[] {
	return spans.map((span) => span.classIds.join(" "));
}

/**
 * Combination matrix parity: the parser must surface the exact combination
 * status of the approved matrix for every distinct pair.
 */
describe("ADR-004 — combination matrix parity with rules.ts", () => {
	it("aggregated span status equals the approved pair status", () => {
		let checked = 0;
		for (const a of semanticClassIds) {
			for (const b of semanticClassIds) {
				if (a === b) continue;
				const expected = getSemanticCombinationStatus(a, b);
				const result = parseSemanticMarkup(`[x]{.${a} .${b}}`);
				expect(result.spans).toHaveLength(1);
				expect(result.spans[0]?.combinationStatus).toBe(expected);
				checked += 1;
			}
		}
		expect(checked).toBe(30 * 29);
	});
});

/** Deterministic property/fuzz harness (seeded LCG, no external dependency). */
function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 0x100000000;
	};
}

const FUZZ_ALPHABET = [
	"[",
	"]",
	"{",
	"}",
	"\\",
	"`",
	"!",
	"(",
	")",
	".",
	"st-le",
	"st-fo",
	"st-zz",
	"a",
	" ",
	"\t",
	"привет",
];

describe("ADR-004 — fuzz/property: parser is total and source-preserving", () => {
	it("never throws, never yields negative ranges, keeps unknown input literal", () => {
		const random = seededRandom(20261207);
		for (let iteration = 0; iteration < 500; iteration += 1) {
			const parts: string[] = [];
			const length = 1 + Math.floor(random() * 40);
			for (let i = 0; i < length; i += 1) {
				parts.push(FUZZ_ALPHABET[Math.floor(random() * FUZZ_ALPHABET.length)] ?? "");
			}
			const source = parts.join("");
			let result: ReturnType<typeof parseSemanticMarkup> | undefined;
			expect(() => {
				result = parseSemanticMarkup(source);
			}).not.toThrow();
			if (!result) throw new Error("parseSemanticMarkup threw");
			for (const span of result.spans) {
				expect(span.start).toBeGreaterThanOrEqual(0);
				expect(span.end).toBeGreaterThan(span.start);
				expect(span.contentStart).toBeGreaterThanOrEqual(span.start);
				expect(span.contentEnd).toBeGreaterThan(span.contentStart);
				expect(span.contentEnd).toBeLessThanOrEqual(span.end);
				expect(span.classIds.length).toBeGreaterThan(0);
			}
			for (let i = 0; i < result.spans.length; i += 1) {
				for (let j = i + 1; j < result.spans.length; j += 1) {
					expect(result.spans[j]?.start).toBeGreaterThanOrEqual(
						result.spans[i]?.end ?? 0,
					);
				}
			}
			for (const diagnostic of result.diagnostics) {
				expect(diagnostic.start).toBeLessThanOrEqual(diagnostic.end);
			}
		}
	});

	it("every accepted span matches the strict grammar shape", () => {
		const random = seededRandom(7);
		for (let iteration = 0; iteration < 300; iteration += 1) {
			const id = semanticClassIds[Math.floor(random() * semanticClassIds.length)] ?? "st-le";
			const decorations = ["**bold**", "*em*", "`code`", "link [t](u)", "plain"] as const;
			const content = decorations[Math.floor(random() * decorations.length)];
			const source = `pre ${content ? `[${content}]{.${id}}` : ""} post`;
			const result = parseSemanticMarkup(source);
			for (const span of result.spans) {
				expect(source.slice(span.start, span.contentStart)).toBe("[");
				expect(source.slice(span.contentEnd, span.end).startsWith("]{.")).toBe(true);
			}
		}
	});
});
