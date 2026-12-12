import { describe, expect, it } from "vitest";

import {
	semanticClassIds,
	validateSemanticClassIdSet,
	validateSemanticClassRegistry,
} from "../../../src/core/semantic-classes/index";

function codesOf(result: ReturnType<typeof validateSemanticClassIdSet>): string[] {
	return result.diagnostics.map((diagnostic) => diagnostic.code);
}

describe("semantic class ID set validation", () => {
	it("accepts an empty set", () => {
		const result = validateSemanticClassIdSet([]);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	it("accepts a single known ID without diagnostics", () => {
		const result = validateSemanticClassIdSet(["st-le"]);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	it("allows the explicitly documented foreign-language term combination", () => {
		const result = validateSemanticClassIdSet(["st-fo", "st-te"]);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	it("warns for a contextual combination and includes its condition", () => {
		const result = validateSemanticClassIdSet(["st-le", "st-fo"]);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toHaveLength(1);
		expect(result.diagnostics[0]?.code).toBe("st-contextual-combination");
		expect(result.diagnostics[0]?.classIds).toEqual(["st-fo", "st-le"]);
		expect(result.diagnostics[0]?.severity).toBe("warning");
		expect(result.diagnostics[0]?.message).toContain("лексическая единица");
	});

	it("reports disallowed combinations as errors and includes the reason", () => {
		const result = validateSemanticClassIdSet(["st-mi", "st-tr"]);
		expect(result.ok).toBe(false);
		expect(result.diagnostics).toHaveLength(1);
		expect(result.diagnostics[0]?.code).toBe("st-disallowed-combination");
		expect(result.diagnostics[0]?.severity).toBe("error");
		expect(result.diagnostics[0]?.message).toContain("Перевод");
	});

	it("explains that undecided pairs in the approved matrix are not automatically permitted", () => {
		const result = validateSemanticClassIdSet(["st-le", "st-co"]);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toHaveLength(1);
		expect(result.diagnostics[0]?.code).toBe("st-undecided-combination");
		expect(result.diagnostics[0]?.severity).toBe("warning");
		expect(result.diagnostics[0]?.message).toContain("UNDECIDED");
		expect(result.diagnostics[0]?.message).toContain("approved matrix");
		expect(result.diagnostics[0]?.message).toContain("not permitted for automatic styling");
	});

	it("reports unknown identifiers as errors without dropping known ones", () => {
		const result = validateSemanticClassIdSet(["st-le", "st-ghost", "st-fo"]);
		expect(result.ok).toBe(false);
		expect(codesOf(result)).toEqual(["st-unknown-id", "st-contextual-combination"]);
		expect(result.diagnostics[0]?.classIds).toEqual(["st-ghost"]);
	});

	it("reports duplicated identifiers as errors", () => {
		const result = validateSemanticClassIdSet(["st-le", "st-le", "st-le"]);
		expect(result.ok).toBe(false);
		expect(codesOf(result)).toEqual(["st-duplicate-id", "st-duplicate-id"]);
	});

	it("aggregates unknown, duplicate and contextual-pair diagnostics", () => {
		const result = validateSemanticClassIdSet(["st-le", "st-fo", "st-le", "st-ghost"]);
		expect(result.ok).toBe(false);
		expect(codesOf(result)).toEqual([
			"st-duplicate-id",
			"st-unknown-id",
			"st-contextual-combination",
		]);
	});

	it("is deterministic when the input order changes", () => {
		const base = ["st-td", "st-le", "st-fo", "st-ghost", "st-qu"];
		const reordered = ["st-ghost", "st-qu", "st-td", "st-fo", "st-le"];
		expect(validateSemanticClassIdSet(reordered)).toEqual(validateSemanticClassIdSet(base));
	});

	it("does not mutate the input set", () => {
		const input = ["st-le", "st-fo", "st-ghost"];
		const snapshot = [...input];
		validateSemanticClassIdSet(input);
		expect(input).toEqual(snapshot);
	});

	it("handles edge-case and unicode tokens safely", () => {
		const result = validateSemanticClassIdSet(["", "st-", "ST-LE", "st-le ", "st-l\u0435"]);
		expect(result.ok).toBe(false);
		expect(result.diagnostics).toHaveLength(5);
		for (const diagnostic of result.diagnostics) {
			expect(diagnostic.code).toBe("st-unknown-id");
		}
	});

	it("validates the full catalog against the 435-pair matrix", () => {
		const result = validateSemanticClassIdSet([...semanticClassIds]);
		expect(result.ok).toBe(false);
		const counts = {
			allowed: 435 - result.diagnostics.length,
			disallowed: result.diagnostics.filter((d) => d.code === "st-disallowed-combination")
				.length,
			contextual: result.diagnostics.filter((d) => d.code === "st-contextual-combination")
				.length,
			undecided: result.diagnostics.filter((d) => d.code === "st-undecided-combination")
				.length,
		};
		expect(counts).toEqual({
			allowed: 32,
			disallowed: 12,
			contextual: 39,
			undecided: 352,
		});
	});
});

describe("semantic registry self-check", () => {
	it("finds no inconsistencies in the shipped registry", () => {
		const result = validateSemanticClassRegistry();
		expect(result.diagnostics).toEqual([]);
		expect(result.ok).toBe(true);
	});
});
