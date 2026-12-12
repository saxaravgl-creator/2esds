import { describe, expect, it } from "vitest";

import { approvedSemanticCatalogV1_1 } from "../../fixtures/semantic-catalog-v1.1";

import {
	isSemanticClassId,
	semanticClassDefinitions,
	semanticClassGroups,
	semanticClassIds,
} from "../../../src/core/semantic-classes/index";

/**
 * Golden contract: the exact 30 approved IDs and the 6/8/4/5/7 group
 * distribution, transcribed from the Stage 2 specification (ТЗ Этапа 2,
 * часть II). This is the single approved duplication of the catalog data;
 * the executable source of truth remains the TypeScript registry.
 */
const approvedGroups = [
	{
		id: "A",
		ids: ["st-le", "st-fo", "st-lt", "st-so", "st-pr", "st-tr"],
	},
	{
		id: "B",
		ids: ["st-te", "st-mi", "st-de", "st-fa", "st-im", "st-no", "st-ac", "st-qt"],
	},
	{
		id: "C",
		ids: ["st-ar", "st-ct", "st-pe", "st-ri"],
	},
	{
		id: "D",
		ids: ["st-co", "st-sc", "st-ca", "st-nu", "st-da"],
	},
	{
		id: "E",
		ids: ["st-ex", "st-wa", "st-qu", "st-su", "st-rs", "st-ev", "st-td"],
	},
] as const;

const approvedOrder: readonly string[] = approvedGroups.flatMap((group) => [...group.ids]);

describe("semantic class catalog contract", () => {
	it("contains exactly the 30 approved IDs in the approved stable order", () => {
		expect(semanticClassIds).toHaveLength(30);
		expect([...semanticClassIds]).toEqual(approvedOrder);
		expect(new Set(semanticClassIds).size).toBe(30);
	});

	it("recognizes every approved ID and rejects lookalike tokens", () => {
		for (const id of semanticClassIds) {
			expect(isSemanticClassId(id)).toBe(true);
		}
		const rejected = [
			"",
			"st-",
			"st-h1",
			"st-code",
			"st-inline-code",
			"st-callout",
			"callout-important",
			"ST-LE",
			"st-le ",
			" st-le",
			"st-lex",
			"st-l\u0435", // lookalike with a Cyrillic "е"
		];
		for (const token of rejected) {
			expect(isSemanticClassId(token)).toBe(false);
		}
	});

	it("has exactly five groups with the approved composition 6/8/4/5/7", () => {
		expect(semanticClassGroups).toHaveLength(5);
		expect(semanticClassGroups.map((group) => group.id)).toEqual(["A", "B", "C", "D", "E"]);
		expect(semanticClassGroups.map((group) => group.order)).toEqual([1, 2, 3, 4, 5]);
		for (const group of semanticClassGroups) {
			const approved = approvedGroups.find((candidate) => candidate.id === group.id);
			expect(approved).toBeDefined();
			const members = semanticClassDefinitions
				.filter((definition) => definition.groupId === group.id)
				.map((definition) => definition.id);
			expect(members).toEqual([...(approved?.ids ?? [])]);
			expect(members).toHaveLength(group.expectedClassCount);
		}
	});

	it("defines every approved ID exactly once", () => {
		expect(semanticClassDefinitions).toHaveLength(30);
		expect(new Set(semanticClassDefinitions.map((definition) => definition.id)).size).toBe(30);
	});

	it("keeps every required semantic field filled", () => {
		for (const definition of semanticClassDefinitions) {
			expect(definition.label.trim()).not.toBe("");
			expect(definition.description.trim()).not.toBe("");
			expect(definition.whenToUse.trim()).not.toBe("");
			expect(definition.whenNotToUse.trim()).not.toBe("");
			expect(definition.examples.length).toBeGreaterThan(0);
		}
	});

	it("resolves every distinguishFrom reference to another approved ID", () => {
		for (const definition of semanticClassDefinitions) {
			for (const ref of definition.distinguishFrom) {
				expect(isSemanticClassId(ref)).toBe(true);
				expect(ref).not.toBe(definition.id);
			}
		}
	});

	it("sets scope to inline per ADR-004 for all 30 IDs", () => {
		for (const definition of semanticClassDefinitions) {
			expect(definition.scope).toBe("inline");
		}
	});

	it("stores no visual, palette or CSS data in the definitions", () => {
		const allowedKeys = [
			"description",
			"distinguishFrom",
			"examples",
			"groupId",
			"id",
			"label",
			"scope",
			"whenNotToUse",
			"whenToUse",
		];
		for (const definition of semanticClassDefinitions) {
			expect(Object.keys(definition).sort()).toEqual(allowedKeys);
		}
	});

	it("matches the approved v1.1 label and application guidance for all 30 IDs", () => {
		expect(semanticClassDefinitions).toHaveLength(approvedSemanticCatalogV1_1.length);

		const definitionsById = new Map(
			semanticClassDefinitions.map((definition) => [definition.id, definition] as const),
		);
		expect([...definitionsById.keys()].sort()).toEqual(
			approvedSemanticCatalogV1_1.map(({ id }) => id).sort(),
		);
		for (const approved of approvedSemanticCatalogV1_1) {
			expect(definitionsById.get(approved.id)).toMatchObject({
				id: approved.id,
				label: approved.label,
				whenToUse: approved.whenToUse,
				whenNotToUse: approved.whenNotToUse,
			});
		}
	});

	it("contains no forbidden structural or decorative IDs", () => {
		const forbidden = [
			"st-h1",
			"st-h2",
			"st-h3",
			"st-h4",
			"st-h5",
			"st-h6",
			"st-code",
			"st-inline-code",
			"st-callout",
		];
		for (const id of forbidden) {
			expect(semanticClassIds).not.toContain(id);
		}
	});
});
