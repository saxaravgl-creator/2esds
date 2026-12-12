import { describe, expect, it } from "vitest";
import type { LayerDescriptor } from "../../../src/core/background/types";
import { coreEffectProvider } from "../../../src/core/effects";
import { EffectRegistry, type EffectProvider } from "../../../src/core/effects/registry";

function layer(id: string, providerId: string): LayerDescriptor {
	return {
		id,
		providerId,
		effectType: "solid",
		params: { color: "#112233" },
		opacity: 1,
		order: 0,
		priority: 10,
	};
}

describe("EffectRegistry provider fault isolation", () => {
	// Keep one provider crash local: a healthy registered provider must still be validated.
	it("skips a provider that throws and continues validating independent layers", () => {
		const brokenProvider: EffectProvider = {
			providerId: "vendor.example.broken",
			apiVersion: "1.0.0",
			capabilities: ["solid"],
			validate() {
				throw new Error("deliberate provider failure");
			},
			buildRenderPlan() {
				return [];
			},
		};
		const registry = new EffectRegistry([coreEffectProvider, brokenProvider]);

		const result = registry.validateLayers([
			layer("broken-layer", "vendor.example.broken"),
			layer("healthy-layer", "esds.core"),
		]);

		expect(result.skippedLayerIds).toEqual(["broken-layer"]);
		expect(result.acceptedLayers.map((item) => item.id)).toEqual(["healthy-layer"]);
		expect(result.ok).toBe(false);
		expect(result.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "EFFECT_PROVIDER_VALIDATION_FAILED",
					severity: "error",
					path: "layer:broken-layer",
					safeAction: "skip-layer",
				}),
			]),
		);
	});
});
