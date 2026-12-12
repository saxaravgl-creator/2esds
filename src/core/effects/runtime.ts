/**
 * Effect Runtime helpers (Stage 4.5) — budget-aware selection of layers.
 * Pure. Does not execute scripts or load network resources.
 * Aligns with ADR-009 progressive simplification: cost units + maxLayers + minPriority.
 */

import type { LayerDescriptor } from "../background/types";

/** Minimal layer shape for budget selection (works before/after plan status). */
export type BudgetableLayer = {
	readonly id: string;
	readonly effectType: string;
	readonly order: number;
	readonly priority: number;
	/** Gradient stop count (ADR-009 measurable unit). */
	readonly stopCount?: number;
	/** Declared CSS blend mode (ADR-009 blend complexity unit). */
	readonly blendMode?: string;
};

export interface EffectBudget {
	/** Maximum layers to keep after sorting by priority. */
	readonly maxLayers: number;
	/** Drop layers with priority strictly below this value. */
	readonly minPriority: number;
	/**
	 * Soft cost ceiling. Each layer consumes units by effectType.
	 * When exceeded, drop lowest-priority remaining layers until under budget.
	 * 0 or omitted = no cost ceiling (count-only budget).
	 */
	readonly maxCostUnits?: number;
}

export const DEFAULT_EFFECT_BUDGET: EffectBudget = Object.freeze({
	maxLayers: 8,
	minPriority: 0,
	maxCostUnits: 24,
});

/**
 * Device-class default budgets (ADR-009 §4): same composition data, different
 * rendered subsets. Android uses the stricter subset by default.
 */
export const DEVICE_EFFECT_BUDGETS: Readonly<{
	desktop: EffectBudget;
	android: EffectBudget;
}> = Object.freeze({
	desktop: DEFAULT_EFFECT_BUDGET,
	android: Object.freeze({ maxLayers: 5, minPriority: 0, maxCostUnits: 16 }),
});

/** Deterministic relative cost by effect type (higher = heavier). */
export function estimateLayerCost(layer: BudgetableLayer): number {
	const t = (layer.effectType || "").toLowerCase();
	let cost = 3;
	if (t.includes("noise") || t.includes("grain")) cost = 6;
	else if (t.includes("blur") || t.includes("filter")) cost = 5;
	else if (t.includes("gradient") || t.includes("mesh")) cost = 4;
	else if (t.includes("pattern") || t.includes("image")) cost = 4;
	else if (t.includes("solid") || t.includes("color") || t.includes("fill")) cost = 1;
	const stops = layer.stopCount ?? 0;
	if (stops > 2) cost += Math.min(4, Math.floor((stops - 2) / 4));
	const blend = (layer.blendMode ?? "normal").toLowerCase();
	if (blend !== "" && blend !== "normal") cost += 1;
	return cost;
}

/**
 * Apply a budget to planned layers.
 * Deterministic: higher priority kept first; then progressive drop by cost.
 * If the final remaining layer still exceeds maxCostUnits, it is dropped too;
 * the background engine retains the independent solid fallback.
 */
export function applyEffectBudget<T extends BudgetableLayer>(
	layers: readonly T[],
	budget: EffectBudget = DEFAULT_EFFECT_BUDGET,
): { readonly kept: readonly T[]; readonly dropped: readonly string[] } {
	const eligible = layers.filter((l) => l.priority >= budget.minPriority);
	const droppedLow = layers.filter((l) => l.priority < budget.minPriority).map((l) => l.id);

	const sorted = [...eligible].sort((a, b) => b.priority - a.priority || a.order - b.order);
	let kept = sorted.slice(0, Math.max(0, budget.maxLayers));
	const droppedBudget = sorted.slice(Math.max(0, budget.maxLayers)).map((l) => l.id);

	const maxCost = budget.maxCostUnits ?? 0;
	const droppedCost: string[] = [];
	if (maxCost > 0 && kept.length > 0) {
		// Progressive simplification: drop lowest priority until under cost
		let working = [...kept].sort((a, b) => a.priority - b.priority || b.order - a.order);
		let cost = working.reduce((s, l) => s + estimateLayerCost(l), 0);
		while (cost > maxCost && working.length > 0) {
			const victim = working.shift();
			if (!victim) break;
			droppedCost.push(victim.id);
			cost -= estimateLayerCost(victim);
		}
		// Keep remaining by paint order
		kept = working;
	}

	const keptOrdered = [...kept].sort((a, b) => a.order - b.order);
	return {
		kept: keptOrdered,
		dropped: [...droppedLow, ...droppedBudget, ...droppedCost],
	};
}

/**
 * True if a raw layer descriptor looks unsafe (raw CSS / script keys).
 */
export function isUnsafeLayerDescriptor(layer: LayerDescriptor): boolean {
	const params = layer.params;
	if (typeof params !== "object" || params === null) return true;
	if ("rawCss" in params || "script" in params || "css" in params) return true;
	const json = JSON.stringify(params).toLowerCase();
	if (json.includes("url(") || json.includes("<script") || json.includes("javascript:")) {
		return true;
	}
	return false;
}
