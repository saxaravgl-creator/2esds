/**
 * Effect Registry — core contract (Stage 3 Extension ADR-008).
 * Pure. Host registers providers; unknown providerId is rejected unless layer has fallback.
 */

import type { ValidationIssue } from "../palette/types";
import type { LayerDescriptor } from "../background/types";

export interface EffectProvider {
	readonly providerId: string;
	readonly apiVersion: string;
	readonly capabilities: readonly string[];
	validate(params: unknown): { ok: boolean; issues: readonly ValidationIssue[] };
}

export interface RegistryValidationResult {
	readonly ok: boolean;
	readonly issues: readonly ValidationIssue[];
	/** Layers that can be used (unknown providers without fallback are dropped). */
	readonly acceptedLayers: readonly LayerDescriptor[];
	readonly skippedLayerIds: readonly string[];
}

const CORE_PROVIDER_ID = "esds.core";

/** Built-in core provider (linear/radial/conic/solid and repeating variants). */
export const coreEffectProvider: EffectProvider = {
	providerId: CORE_PROVIDER_ID,
	apiVersion: "1.0.0",
	capabilities: [
		"solid",
		"linear",
		"radial",
		"conic",
		"repeating-linear",
		"repeating-radial",
		"repeating-conic",
	],
	validate(params: unknown) {
		const issues: ValidationIssue[] = [];
		if (typeof params !== "object" || params === null) {
			issues.push({
				code: "EFFECT_PARAMS",
				severity: "error",
				path: "params",
				message: "params must be an object",
				safeAction: "reject",
			});
		}
		return { ok: issues.length === 0, issues };
	},
};

export class EffectRegistry {
	private readonly providers = new Map<string, EffectProvider>();

	constructor(initial: readonly EffectProvider[] = [coreEffectProvider]) {
		for (const p of initial) {
			this.register(p);
		}
	}

	register(provider: EffectProvider): void {
		this.providers.set(provider.providerId, provider);
	}

	has(providerId: string): boolean {
		return this.providers.has(providerId);
	}

	get(providerId: string): EffectProvider | undefined {
		return this.providers.get(providerId);
	}

	/**
	 * Validate a list of layers against registered providers.
	 * Unknown provider without layer.fallback → error and layer skipped.
	 * Unknown provider with fallback → warning, layer skipped (caller may use fallback).
	 */
	validateLayers(layers: readonly LayerDescriptor[]): RegistryValidationResult {
		const issues: ValidationIssue[] = [];
		const accepted: LayerDescriptor[] = [];
		const skipped: string[] = [];

		for (const layer of layers) {
			const provider = this.providers.get(layer.providerId);
			if (!provider) {
				const hasFallback = layer.fallback !== undefined;
				issues.push({
					code: "EFFECT_UNKNOWN_PROVIDER",
					severity: hasFallback ? "warning" : "error",
					path: `layer:${layer.id}`,
					message: `Unknown providerId "${layer.providerId}"`,
					safeAction: hasFallback ? "use-layer-fallback" : "skip-layer",
				});
				skipped.push(layer.id);
				continue;
			}
			let paramResult: ReturnType<EffectProvider["validate"]>;
			try {
				paramResult = provider.validate(layer.params);
			} catch {
				// A broken provider must not abort validation of unrelated layers.
				// Keep the diagnostic local to this layer and continue with the registry pass.
				issues.push({
					code: "EFFECT_PROVIDER_VALIDATION_FAILED",
					severity: "error",
					path: `layer:${layer.id}`,
					message: "Provider validation failed unexpectedly; layer skipped",
					safeAction: "skip-layer",
				});
				skipped.push(layer.id);
				continue;
			}
			if (!paramResult.ok) {
				for (const i of paramResult.issues) {
					issues.push({
						...i,
						path: `layer:${layer.id}.${i.path}`,
					});
				}
				skipped.push(layer.id);
				continue;
			}
			accepted.push(layer);
		}

		const ok = !issues.some((i) => i.severity === "error");
		return { ok, issues, acceptedLayers: accepted, skippedLayerIds: skipped };
	}
}

/** Default registry with only esds.core. */
export function createDefaultEffectRegistry(): EffectRegistry {
	return new EffectRegistry([coreEffectProvider]);
}
