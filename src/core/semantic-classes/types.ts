import type { SemanticClassId } from "./ids";

/** Stable identifiers of the five approved semantic class groups. */
export type SemanticClassGroupId = "A" | "B" | "C" | "D" | "E";

/**
 * Semantic applicability of a class. ADR-004 (ACCEPTED, 2026-12-07) fixes
 * the current production registry scope to "inline" for all 30 semantic IDs.
 * The wider union preserves explicit types for future contract revisions;
 * changing the accepted scope requires a separate decision and tests.
 */
export type SemanticClassScope = "inline" | "block" | "both" | "undecided";

/** One approved semantic class of the catalog (ТЗ Этапа 2, раздел 9.2). */
export interface SemanticClassDefinition {
	readonly id: SemanticClassId;
	readonly label: string;
	readonly description: string;
	readonly groupId: SemanticClassGroupId;
	readonly whenToUse: string;
	readonly whenNotToUse: string;
	/** Close classes this one is most often confused with. */
	readonly distinguishFrom: readonly SemanticClassId[];
	readonly examples: readonly string[];
	readonly scope: SemanticClassScope;
}

/** One approved semantic class group (ТЗ Этапа 2, раздел 9.3). */
export interface SemanticClassGroupDefinition {
	readonly id: SemanticClassGroupId;
	readonly name: string;
	readonly description: string;
	/** Stable display order, starting from 1. */
	readonly order: number;
	/** Number of classes the contract assigns to this group. */
	readonly expectedClassCount: number;
}

/** Status of a pairwise combination of two distinct semantic classes. */
export type SemanticCombinationStatus = "allowed" | "disallowed" | "contextual" | "undecided";

export type SemanticDiagnosticSeverity = "error" | "warning" | "info";

/** Stable machine-readable diagnostic codes (ТЗ Этапа 2, раздел 13.3). */
export type SemanticDiagnosticCode =
	| "st-unknown-id"
	| "st-duplicate-id"
	| "st-disallowed-combination"
	| "st-contextual-combination"
	| "st-undecided-combination"
	| "st-registry-inconsistency";

export interface SemanticDiagnostic {
	readonly code: SemanticDiagnosticCode;
	readonly severity: SemanticDiagnosticSeverity;
	readonly message: string;
	/** Identifiers involved; raw tokens when a token is unknown. */
	readonly classIds: readonly string[];
}

export interface SemanticValidationResult {
	/** True when no error-severity diagnostic was produced. */
	readonly ok: boolean;
	readonly diagnostics: readonly SemanticDiagnostic[];
}
