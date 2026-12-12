import { describe, expect, it } from "vitest";
import {
	applyEffectBudget,
	DEVICE_EFFECT_BUDGETS,
	estimateLayerCost,
} from "../../../src/core/effects/runtime";
import { createDefaultEffectRegistry } from "../../../src/core/effects";
import { buildRenderPlan } from "../../../src/core/visualization/build-render-plan";
import { buildBackgroundCssVariables } from "../../../src/core/background/engine";
import type { BackgroundV1, LayerDescriptor } from "../../../src/core/background/types";
import {
	DEFAULT_CAPABILITIES,
	DEFAULT_RUNTIME_POLICY,
} from "../../../src/core/visualization/types";

function layer(overrides: Partial<LayerDescriptor> = {}): LayerDescriptor {
	return {
		id: "l1",
		providerId: "esds.core",
		effectType: "linear",
		params: {},
		opacity: 1,
		order: 1,
		priority: 10,
		...overrides,
	};
}

function background(layers: readonly LayerDescriptor[]): BackgroundV1 {
	return {
		schemaVersion: "1.0",
		type: "esds-background",
		id: "bg-budget",
		name: "Budget background",
		backgroundVersion: "1",
		baseColor: "#101010",
		composition: { layers },
		fallback: { type: "solid", color: "#202020" },
	};
}

describe("P1-E: budget measurable units (ADR-009 §2)", () => {
	it("stop count increases the estimated cost", () => {
		const few = estimateLayerCost({
			id: "a",
			effectType: "linear",
			order: 1,
			priority: 1,
			stopCount: 2,
		});
		const many = estimateLayerCost({
			id: "b",
			effectType: "linear",
			order: 1,
			priority: 1,
			stopCount: 20,
		});
		expect(many).toBeGreaterThan(few);
	});

	it("blend complexity increases the estimated cost", () => {
		const normal = estimateLayerCost({ id: "a", effectType: "linear", order: 1, priority: 1 });
		const blended = estimateLayerCost({
			id: "b",
			effectType: "linear",
			order: 1,
			priority: 1,
			blendMode: "overlay",
		});
		expect(blended).toBeGreaterThan(normal);
	});

	it("budget application consumes blend units, not only layer counts", () => {
		const base = [
			layer({ id: "heavy", effectType: "mesh", priority: 30, order: 1 }),
			layer({ id: "mid", effectType: "linear", priority: 20, order: 2 }),
			layer({ id: "flat", effectType: "solid", priority: 10, order: 3 }),
		];
		const unblended = applyEffectBudget(base, {
			maxLayers: 8,
			minPriority: 0,
			maxCostUnits: 8,
		});
		expect(unblended.dropped).toEqual([]);
		const blended = applyEffectBudget(
			[
				layer({
					id: "heavy",
					effectType: "mesh",
					priority: 30,
					order: 1,
					blendMode: "overlay",
				}),
				...base.slice(1),
			],
			{ maxLayers: 8, minPriority: 0, maxCostUnits: 8 },
		);
		expect(blended.dropped).toEqual(["flat"]);
		expect(blended.kept.map((l) => l.id)).toEqual(["heavy", "mid"]);
	});
});

describe("P1-E: deterministic progressive simplification (ADR-009 §3)", () => {
	it("drops lowest-priority decorative layers first, order as tiebreak", () => {
		const layers = [
			layer({ id: "low", priority: 1, order: 1 }),
			layer({ id: "low-later", priority: 1, order: 2 }),
			layer({ id: "high", priority: 9, order: 3 }),
		];
		const result = applyEffectBudget(layers, { maxLayers: 2, minPriority: 0 });
		expect(result.kept.map((l) => l.id)).toEqual(["low", "high"]);
		expect(result.dropped).toEqual(["low-later"]);
	});

	it("drops a single layer when its cost alone exceeds the budget", () => {
		const result = applyEffectBudget(
			[
				{
					...layer({ id: "over-budget", effectType: "noise", priority: 10, order: 1 }),
					stopCount: 14,
					blendMode: "overlay",
				},
			],
			{ maxLayers: 8, minPriority: 0, maxCostUnits: 5 },
		);
		expect(result.kept).toEqual([]);
		expect(result.dropped).toEqual(["over-budget"]);
	});

	it("collapse to fallback keeps the background renderable", () => {
		const registry = createDefaultEffectRegistry();
		const plan = buildRenderPlan(
			{
				background: background([
					layer({ id: "a", priority: 1, order: 1 }),
					layer({ id: "b", priority: 1, order: 2 }),
				]),
				capabilities: { ...DEFAULT_CAPABILITIES, maxBackgroundLayers: 1 },
				policy: DEFAULT_RUNTIME_POLICY,
			},
			registry,
		);
		const vars = buildBackgroundCssVariables(plan);
		expect(vars["--esds-bg-fallback"]).toBe("#202020");
		expect(vars["--esds-bg-images"]).toContain("linear-gradient(#202020");
	});
});

describe("P1-E: device-class budgets (ADR-009 §4)", () => {
	it("android default budget is stricter than desktop on the same composition", () => {
		const layers = Array.from({ length: 7 }, (_, i) =>
			layer({ id: `l${i}`, priority: 10 - i, order: i + 1 }),
		);
		const desktop = applyEffectBudget(layers, DEVICE_EFFECT_BUDGETS.desktop);
		const android = applyEffectBudget(layers, DEVICE_EFFECT_BUDGETS.android);
		expect(desktop.kept).toHaveLength(7);
		expect(android.kept.length).toBeLessThan(desktop.kept.length);
		expect(android.kept.length).toBe(DEVICE_EFFECT_BUDGETS.android.maxLayers);
	});

	it("the rendered subset changes while the composition data is untouched", () => {
		const renderableLinear = (id: string, priority: number, order: number) =>
			layer({
				id,
				priority,
				order,
				params: {
					angleDeg: 180,
					stops: [
						{ color: "#101010", position: 0 },
						{ color: "#202020", position: 1 },
					],
				},
			});
		const composition = background([
			renderableLinear("a", 5, 1),
			renderableLinear("b", 4, 2),
			renderableLinear("c", 3, 3),
			renderableLinear("d", 2, 4),
			renderableLinear("e", 1, 5),
			renderableLinear("f", 0, 6),
		]);
		const registry = createDefaultEffectRegistry();
		const desktopPlan = buildRenderPlan(
			{
				background: composition,
				capabilities: {
					...DEFAULT_CAPABILITIES,
					maxBackgroundLayers: DEVICE_EFFECT_BUDGETS.desktop.maxLayers,
				},
				policy: DEFAULT_RUNTIME_POLICY,
			},
			registry,
		);
		const androidPlan = buildRenderPlan(
			{
				background: composition,
				capabilities: {
					...DEFAULT_CAPABILITIES,
					maxBackgroundLayers: DEVICE_EFFECT_BUDGETS.android.maxLayers,
				},
				policy: DEFAULT_RUNTIME_POLICY,
			},
			registry,
		);
		expect(androidPlan.backgroundLayers.length).toBeLessThan(
			desktopPlan.backgroundLayers.length,
		);
		expect(composition.composition.layers).toHaveLength(6);
	});
});
