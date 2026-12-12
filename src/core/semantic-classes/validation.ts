import { semanticClassIds, isSemanticClassId, type SemanticClassId } from "./ids";
import { semanticClassGroups } from "./groups";
import { semanticClassDefinitions } from "./registry";
import { getSemanticCombinationRule } from "./rules";
import type {
	SemanticClassDefinition,
	SemanticCombinationStatus,
	SemanticDiagnostic,
	SemanticDiagnosticSeverity,
	SemanticValidationResult,
} from "./types";

function canonicalPairKey(first: string, second: string): string {
	return first < second ? first + "|" + second : second + "|" + first;
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

const severityRank: Record<SemanticDiagnosticSeverity, number> = {
	error: 0,
	warning: 1,
	info: 2,
};

/** Deterministic diagnostic order: severity, then code, then class IDs. */
function buildResult(diagnostics: SemanticDiagnostic[]): SemanticValidationResult {
	const sorted = [...diagnostics].sort((first, second) => {
		const bySeverity = severityRank[first.severity] - severityRank[second.severity];
		if (bySeverity !== 0) return bySeverity;
		const byCode = compare(first.code, second.code);
		if (byCode !== 0) return byCode;
		return compare(first.classIds.join("|"), second.classIds.join("|"));
	});
	return {
		ok: !sorted.some((diagnostic) => diagnostic.severity === "error"),
		diagnostics: sorted,
	};
}

function unknownIdDiagnostic(token: string): SemanticDiagnostic {
	return {
		code: "st-unknown-id",
		severity: "error",
		message: "Unknown semantic class identifier: " + JSON.stringify(token) + ".",
		classIds: [token],
	};
}

function duplicateIdDiagnostic(token: string): SemanticDiagnostic {
	return {
		code: "st-duplicate-id",
		severity: "error",
		message: "Duplicate semantic class identifier: " + JSON.stringify(token) + ".",
		classIds: [token],
	};
}

function combinationDiagnostic(
	first: SemanticClassId,
	second: SemanticClassId,
): SemanticDiagnostic | undefined {
	const rule = getSemanticCombinationRule(first, second);
	const status: SemanticCombinationStatus = rule?.status ?? "undecided";
	const classIds = [first, second].sort();

	if (status === "allowed") return undefined;
	if (status === "disallowed") {
		return {
			code: "st-disallowed-combination",
			severity: "error",
			message: rule?.reason ?? "Combination of semantic classes is not allowed.",
			classIds,
		};
	}
	if (status === "contextual") {
		return {
			code: "st-contextual-combination",
			severity: "warning",
			message:
				rule?.condition ??
				"Combination of semantic classes is allowed only under its documented condition.",
			classIds,
		};
	}
	return {
		code: "st-undecided-combination",
		severity: "warning",
		message:
			"Combination of semantic classes is UNDECIDED in the approved matrix and is not " +
			"permitted for automatic styling.",
		classIds,
	};
}

/**
 * Validates an input set of semantic class tokens: unknown IDs, duplicate
 * IDs and pair statuses of the combination rules. Pure, deterministic,
 * order-independent and free of mutations and exceptions for normal input.
 */
export function validateSemanticClassIdSet(tokens: readonly string[]): SemanticValidationResult {
	const diagnostics: SemanticDiagnostic[] = [];
	const seen = new Set<SemanticClassId>();
	const unique: SemanticClassId[] = [];
	for (const token of tokens) {
		if (!isSemanticClassId(token)) {
			diagnostics.push(unknownIdDiagnostic(token));
			continue;
		}
		if (seen.has(token)) {
			diagnostics.push(duplicateIdDiagnostic(token));
			continue;
		}
		seen.add(token);
		unique.push(token);
	}
	const reportedPairs = new Set<string>();
	for (const first of unique) {
		for (const second of unique) {
			if (first >= second) continue;
			const key = canonicalPairKey(first, second);
			if (reportedPairs.has(key)) continue;
			reportedPairs.add(key);
			const diagnostic = combinationDiagnostic(first, second);
			if (diagnostic) diagnostics.push(diagnostic);
		}
	}
	return buildResult(diagnostics);
}

function requireNonEmpty(
	definition: SemanticClassDefinition,
	field: keyof Pick<
		SemanticClassDefinition,
		"label" | "description" | "whenToUse" | "whenNotToUse"
	>,
	fail: (message: string) => void,
): void {
	if (definition[field].trim() === "") {
		fail("Empty required field " + field + " in definition " + definition.id + ".");
	}
}

/**
 * Self-check of the shipped catalog against the Stage 2 contract:
 * exact ID set, group composition 6/8/4/5/7, required fields, reference
 * integrity and ADR-004 inline scope of the semantic registry.
 */
export function validateSemanticClassRegistry(): SemanticValidationResult {
	const diagnostics: SemanticDiagnostic[] = [];
	const fail = (message: string): void => {
		diagnostics.push({
			code: "st-registry-inconsistency",
			severity: "error",
			message,
			classIds: [],
		});
	};
	if (semanticClassDefinitions.length !== 30) {
		fail(
			"Registry must contain exactly 30 definitions, found " +
				semanticClassDefinitions.length +
				".",
		);
	}
	const seenIds = new Set<string>();
	for (const definition of semanticClassDefinitions) {
		if (seenIds.has(definition.id)) {
			fail("Duplicate definition for " + definition.id + ".");
		}
		seenIds.add(definition.id);
		if (!semanticClassIds.includes(definition.id)) {
			fail("Definition ID is not part of the approved ID list: " + definition.id + ".");
		}
		requireNonEmpty(definition, "label", fail);
		requireNonEmpty(definition, "description", fail);
		requireNonEmpty(definition, "whenToUse", fail);
		requireNonEmpty(definition, "whenNotToUse", fail);
		if (definition.examples.length === 0) {
			fail("Definition has no examples: " + definition.id + ".");
		}
		for (const ref of definition.distinguishFrom) {
			if (!semanticClassIds.includes(ref)) {
				fail("distinguishFrom references an unknown ID: " + JSON.stringify(ref) + ".");
			}
		}
		if (definition.scope !== "inline") {
			fail('Scope must be "inline" per ADR-004 for all 30 IDs: ' + definition.id + ".");
		}
	}
	for (const group of semanticClassGroups) {
		const members = semanticClassDefinitions.filter(
			(definition) => definition.groupId === group.id,
		);
		if (members.length !== group.expectedClassCount) {
			fail(
				"Group " +
					group.id +
					" must contain " +
					group.expectedClassCount +
					" classes, found " +
					members.length +
					".",
			);
		}
	}
	return buildResult(diagnostics);
}
