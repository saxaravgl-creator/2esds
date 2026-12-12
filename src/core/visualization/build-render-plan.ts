/**
 * Pure Render Plan Builder (Stage 4.2).
 *
 * Deterministic: same validated inputs + capabilities => same plan.
 * No DOM, Obsidian, HTML, or arbitrary CSS strings.
 *
 * Class combination policy (D3): UNDECIDED is never treated as ALLOWED.
 * This builder emits per-class styles only; multi-class merge is deferred
 * until a consumer supplies an explicit allowed pair (Stage-2 matrix).
 */

import { isSemanticClassId, type SemanticClassId } from "../semantic-classes/ids";
import { getSemanticCombinationStatus } from "../semantic-classes";
import type { ValidationIssue } from "../palette/types";
import { createDefaultEffectRegistry, type EffectRegistry } from "../effects";
import type {
	AdapterCapabilities,
	PlannedBackgroundLayer,
	RenderPlan,
	RenderPlanInput,
	RuntimePolicy,
	SemanticStyleEntry,
} from "./types";
import { DEFAULT_CAPABILITIES, DEFAULT_RUNTIME_POLICY } from "./types";
import { auditSemanticContrast } from "../palette/contrast";
import { applyEffectBudget, DEFAULT_EFFECT_BUDGET } from "../effects/runtime";
import { parseCalloutContract } from "./callout-contract";
import { computeCalloutContrastDiagnostics } from "./callout-contrast";

function stopCountOf(layer: { readonly params: Readonly<Record<string, unknown>> }): number {
	const stops = layer.params["stops"];
	return Array.isArray(stops) ? stops.length : 0;
}

function issue(
	code: string,
	severity: ValidationIssue["severity"],
	path: string,
	message: string,
	safeAction?: string,
): ValidationIssue {
	const base: ValidationIssue = { code, severity, path, message };
	return safeAction ? { ...base, safeAction } : base;
}

/**
 * Returns whether a pair of distinct semantic class IDs may be co-styled
 * on the same fragment. Only explicitly ALLOWED pairs pass; CONTEXTUAL pairs
 * require a separately evaluated condition and are not auto-styled here.
 */
export function isCombinationAutoStyleAllowed(
	first: SemanticClassId,
	second: SemanticClassId,
): boolean {
	if (first === second) return true;
	const status = getSemanticCombinationStatus(first, second);
	return status === "allowed";
}

/**
 * Build an immutable render plan from validated palette + background data.
 */
export function buildRenderPlan(
	input: RenderPlanInput,
	registry: EffectRegistry = createDefaultEffectRegistry(),
): RenderPlan {
	if (!input.palette && !input.background) {
		throw new Error("Render plan requires at least one independent style branch");
	}
	const capabilities: AdapterCapabilities = input.capabilities ?? DEFAULT_CAPABILITIES;
	const policy: RuntimePolicy = input.policy ?? DEFAULT_RUNTIME_POLICY;
	const diagnostics: ValidationIssue[] = [];
	const skipped: string[] = [];
	const degraded: string[] = [];

	// --- Semantic styles (Palette) ---
	const semanticStyles = {} as Record<SemanticClassId, SemanticStyleEntry>;
	const roleKeys = Object.keys(input.palette?.semanticRoles ?? {});

	for (const key of roleKeys) {
		if (!isSemanticClassId(key)) {
			diagnostics.push(
				issue(
					"PLAN_UNKNOWN_SEMANTIC_ID",
					"warning",
					`semanticRoles.${key}`,
					`Skipping unknown semantic id "${key}" (not in Stage-2 registry)`,
					"skip",
				),
			);
			skipped.push(`semantic:${key}`);
			continue;
		}
		const role = input.palette?.semanticRoles[key];
		if (!role || typeof role.color !== "string") {
			diagnostics.push(
				issue(
					"PLAN_ROLE_INCOMPLETE",
					"warning",
					`semanticRoles.${key}`,
					"Role missing colour; skipped",
					"skip",
				),
			);
			skipped.push(`semantic:${key}`);
			continue;
		}
		const entry: SemanticStyleEntry = {
			classId: key,
			color: role.color,
			...(typeof role.weight === "number" ? { weight: role.weight } : {}),
			...(typeof role.size === "number" ? { size: role.size } : {}),
			...(typeof role.surface === "string" ? { surface: role.surface } : {}),
			...(typeof role.accent === "string" ? { accent: role.accent } : {}),
		};
		semanticStyles[key] = entry;
	}

	// Contrast diagnostics vs palette surface / role surface (P0-E pipeline)
	if (input.palette && Object.keys(semanticStyles).length > 0) {
		const bg =
			(typeof input.palette.surfaces?.["default"] === "string"
				? input.palette.surfaces["default"]
				: null) ??
			(typeof input.palette.surfaces?.["background"] === "string"
				? input.palette.surfaces["background"]
				: null);
		const roles: Record<string, { color: string; surface?: string }> = {};
		for (const [id, entry] of Object.entries(semanticStyles)) {
			roles[id] =
				typeof entry.surface === "string"
					? { color: entry.color, surface: entry.surface }
					: { color: entry.color };
		}
		const audit = auditSemanticContrast(roles, bg);
		for (const item of audit.issues) {
			diagnostics.push(
				issue(
					"PLAN_CONTRAST_AA",
					"warning",
					`semanticRoles.${item.classId}`,
					item.level === "unknown"
						? "Contrast unknown: surface or colour not parseable; no PASS without a concrete surface"
						: `Contrast ${item.ratio?.toFixed(2) ?? "?"} vs surface (${item.level})`,
					"report-only",
				),
			);
		}
	}

	// --- Callout v1.2 diagnostics (contract validation + WCAG contrast) ---
	if (input.palette?.callouts !== undefined) {
		const parsedCallouts = parseCalloutContract(input.palette.callouts);
		diagnostics.push(...parsedCallouts.issues);
		diagnostics.push(
			...computeCalloutContrastDiagnostics({
				contract: parsedCallouts.contract,
				semanticStyles,
				pageBackgrounds:
					input.background !== undefined
						? input.background.composition.layers.length === 0
							? [input.background.baseColor, input.background.fallback.color]
							: []
						: [
								input.palette.surfaces?.["default"],
								input.palette.surfaces?.["background"],
							].filter((value): value is string => typeof value === "string"),
			}),
		);
	}

	// --- Metadata disposition diagnostics (accessibility / paletteEffects) ---
	if (input.palette?.accessibility !== undefined) {
		diagnostics.push({
			code: "PALETTE_ACCESSIBILITY_METADATA",
			severity: "warning",
			path: "accessibility",
			message: "accessibility retained as metadata; not mapped to CSS in this stage",
			safeAction: "report-only",
		});
	}
	if (input.palette?.paletteEffects !== undefined) {
		diagnostics.push({
			code: "PALETTE_EFFECTS_METADATA",
			severity: "warning",
			path: "paletteEffects",
			message: "paletteEffects retained as metadata; not mapped to CSS in this stage",
			safeAction: "report-only",
		});
	}

	// --- Background layers (independent of palette) ---
	let backgroundLayers: PlannedBackgroundLayer[] = [];
	if (input.background) {
		const regResult = registry.validateLayers(
			input.background.composition.layers,
			capabilities.effectProviders,
		);
		for (const i of regResult.issues) {
			diagnostics.push(i);
		}
		for (const id of regResult.skippedLayerIds) {
			skipped.push(`layer:${id}`);
		}
		for (const id of regResult.degradedLayerIds) {
			degraded.push(`layer:${id}`);
		}

		// Filter by adapter-registered providers
		const providerSet = new Set(capabilities.effectProviders);
		let candidateLayers = regResult.acceptedLayers.filter((layer) => {
			if (!providerSet.has(layer.providerId)) {
				if (policy.softUnknownProviders) {
					diagnostics.push(
						issue(
							"PLAN_PROVIDER_NOT_IN_CAPABILITIES",
							"warning",
							`layer:${layer.id}`,
							`Provider "${layer.providerId}" not in adapter capabilities; skipped`,
							"skip-layer",
						),
					);
					skipped.push(`layer:${layer.id}`);
					return false;
				}
				diagnostics.push(
					issue(
						"PLAN_PROVIDER_NOT_IN_CAPABILITIES",
						"error",
						`layer:${layer.id}`,
						`Provider "${layer.providerId}" not in adapter capabilities`,
						"skip-layer",
					),
				);
				skipped.push(`layer:${layer.id}`);
				return false;
			}
			return true;
		});

		// Sort by order ascending (paint back-to-front), then priority descending
		candidateLayers = [...candidateLayers].sort((a, b) => {
			if (a.order !== b.order) return a.order - b.order;
			return b.priority - a.priority;
		});

		// Budget: maxLayers + progressive cost (ADR-009, incl. stop/blend units)
		const maxLayers = Math.max(0, capabilities.maxBackgroundLayers);
		const budgetResult = applyEffectBudget(
			candidateLayers.map((layer) => ({
				...layer,
				stopCount: stopCountOf(layer),
				...(layer.blendMode === undefined ? {} : { blendMode: layer.blendMode }),
			})),
			{
				...DEFAULT_EFFECT_BUDGET,
				maxLayers,
				minPriority:
					typeof policy.minLayerPriority === "number" ? policy.minLayerPriority : 0,
			},
		);
		let appliedSource = [...budgetResult.kept];
		for (const id of budgetResult.dropped) {
			diagnostics.push(
				issue(
					"PLAN_LAYER_BUDGET",
					"warning",
					`layer:${id}`,
					`Dropped by effect budget (maxLayers=${maxLayers} / cost)`,
					"skip-layer",
				),
			);
			skipped.push(`layer:${id}`);
			degraded.push(`layer:${id}`);
		}

		// Optional priority floor
		if (typeof policy.minLayerPriority === "number") {
			const floor = policy.minLayerPriority;
			appliedSource = appliedSource.filter((l) => {
				if (l.priority < floor) {
					diagnostics.push(
						issue(
							"PLAN_LAYER_PRIORITY_FLOOR",
							"warning",
							`layer:${l.id}`,
							`Priority ${l.priority} below floor ${floor}; skipped`,
							"skip-layer",
						),
					);
					skipped.push(`layer:${l.id}`);
					return false;
				}
				return true;
			});
		}

		backgroundLayers = appliedSource.map((l) => ({
			id: l.id,
			providerId: l.providerId,
			effectType: l.effectType,
			params: l.params,
			opacity: l.opacity,
			blendMode: typeof l.blendMode === "string" ? l.blendMode : "normal",
			order: l.order,
			priority: l.priority,
			status: "applied" as const,
		}));
	}

	// Empty token bags represent an absent Palette branch, not a placeholder Palette.
	const typography = input.palette?.typography ?? {};
	const surfaces = input.palette?.surfaces ?? {};
	const borders = input.palette?.borders ?? {};
	const spacing = input.palette?.spacing ?? {};
	const structural = input.palette?.structural ?? {};
	const code = input.palette?.code ?? {};
	const mermaid = input.palette?.mermaid ?? {};

	const plan: RenderPlan = {
		version: "1.0",
		...(input.palette ? { paletteId: input.palette.id } : {}),
		...(input.background ? { backgroundId: input.background.id } : {}),
		adapterKind: capabilities.kind,
		semanticStyles,
		typography,
		surfaces,
		borders,
		spacing,
		...(Object.keys(structural).length ? { structural } : {}),
		...(Object.keys(code).length ? { code } : {}),
		...(Object.keys(mermaid).length ? { mermaid } : {}),
		...(input.palette?.callouts ? { callouts: input.palette.callouts } : {}),
		...(input.palette?.accessibility ? { accessibility: input.palette.accessibility } : {}),
		...(input.palette?.paletteEffects ? { paletteEffects: input.palette.paletteEffects } : {}),
		...(input.hostApiVersion === undefined ? {} : { hostApiVersion: input.hostApiVersion }),
		backgroundLayers,
		...(input.background
			? {
					backgroundFallback: {
						type: "solid" as const,
						color: input.background.fallback.color,
					},
					baseColor: input.background.baseColor,
				}
			: {}),
		diagnostics,
		skipped,
		degraded,
	};

	return plan;
}

/**
 * Determinism helper: serialize plan to a stable JSON string for comparisons.
 * Key order for semanticStyles follows Stage-2 registry order when possible.
 */
export function serializeRenderPlan(plan: RenderPlan): string {
	return JSON.stringify(plan);
}
