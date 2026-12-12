/**
 * Effect Registry — Stage 3 Extension provider contract.
 * Providers are trusted, registered TypeScript code. Imported JSON is data only:
 * it may describe effects, but it never supplies CSS, scripts or executable code.
 */

import { layerToBackgroundImage } from "../background/engine";
import type { LayerDescriptor } from "../background/types";
import type { ValidationIssue } from "../palette/types";
import { isUnsafeLayerDescriptor } from "./runtime";

const CORE_PROVIDER_ID = "esds.core";
const SUPPORTED_PROVIDER_API_MAJOR = 1;

export interface EffectRenderContext {
	readonly layer: LayerDescriptor;
	/** Safe primitives supported by the host CSS serializer. */
	readonly availableCorePrimitives: readonly string[];
}

export interface EffectRenderContribution {
	/** A structured, allow-listed primitive; never raw CSS. */
	readonly effectType: string;
	readonly params: Readonly<Record<string, unknown>>;
	readonly opacity?: number;
	readonly blendMode?: string;
	readonly order?: number;
	readonly priority?: number;
}

export interface EffectProvider {
	readonly providerId: string;
	readonly apiVersion: string;
	/** Supported effect IDs and/or required capability identifiers. */
	readonly capabilities: readonly string[];
	validate(params: unknown): { ok: boolean; issues: readonly ValidationIssue[] };
	/** Returns structured safe render contributions, never CSS strings or DOM. */
	buildRenderPlan(
		params: unknown,
		context: EffectRenderContext,
	): readonly EffectRenderContribution[];
	/** Optional provider fallback; a descriptor-level fallback takes precedence. */
	getFallback?(params: unknown, context: EffectRenderContext): EffectRenderContribution | null;
}

export interface RegistryValidationResult {
	readonly ok: boolean;
	readonly issues: readonly ValidationIssue[];
	/** Expanded, validated core primitives ready for the single CSS serializer. */
	readonly acceptedLayers: readonly LayerDescriptor[];
	/** Original source layer IDs skipped (including layers represented by fallback). */
	readonly skippedLayerIds: readonly string[];
	/** Original source layer IDs whose fallback was used. */
	readonly degradedLayerIds: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issue(
	code: string,
	severity: ValidationIssue["severity"],
	path: string,
	message: string,
	safeAction?: string,
): ValidationIssue {
	return { code, severity, path, message, ...(safeAction ? { safeAction } : {}) };
}

function isValidationIssue(value: unknown): value is ValidationIssue {
	if (!isPlainObject(value)) return false;
	const severity = value["severity"];
	return (
		typeof value["code"] === "string" &&
		(severity === "error" || severity === "warning") &&
		typeof value["path"] === "string" &&
		typeof value["message"] === "string" &&
		(value["safeAction"] === undefined || typeof value["safeAction"] === "string")
	);
}

/** Accept major-only descriptors ("1") as well as compatible SemVer strings. */
function parseMajorVersion(value: unknown): number | null {
	if (typeof value !== "string") return null;
	const match =
		/^(0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(
			value,
		);
	return match?.[1] === undefined ? null : Number(match[1]);
}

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
		if (!isPlainObject(params)) {
			issues.push(
				issue("EFFECT_PARAMS", "error", "params", "params must be an object", "reject"),
			);
		}
		return { ok: issues.length === 0, issues };
	},
	buildRenderPlan(_params: unknown, context: EffectRenderContext) {
		return [
			{
				effectType: context.layer.effectType,
				params: context.layer.params,
				opacity: context.layer.opacity,
				blendMode: context.layer.blendMode ?? "normal",
				order: context.layer.order,
				priority: context.layer.priority,
			},
		];
	},
	getFallback() {
		return null;
	},
};

function makeCoreLayer(
	source: LayerDescriptor,
	contribution: unknown,
	index: number,
	count: number,
): LayerDescriptor | null {
	if (!isPlainObject(contribution)) return null;
	const effectType = contribution["effectType"];
	const params = contribution["params"];
	if (
		typeof effectType !== "string" ||
		!coreEffectProvider.capabilities.includes(effectType) ||
		!isPlainObject(params)
	) {
		return null;
	}
	const opacity = contribution["opacity"] ?? source.opacity;
	const blendMode = contribution["blendMode"] ?? source.blendMode ?? "normal";
	const order = contribution["order"] ?? source.order + index / Math.max(1, count);
	const priority = contribution["priority"] ?? source.priority;
	if (
		typeof opacity !== "number" ||
		!Number.isFinite(opacity) ||
		opacity < 0 ||
		opacity > 1 ||
		typeof blendMode !== "string" ||
		typeof order !== "number" ||
		!Number.isFinite(order) ||
		typeof priority !== "number" ||
		!Number.isFinite(priority)
	) {
		return null;
	}
	const layer: LayerDescriptor = {
		id: count === 1 ? source.id : `${source.id}:${index + 1}`,
		providerId: CORE_PROVIDER_ID,
		effectType,
		params,
		opacity,
		blendMode,
		order,
		priority,
	};
	try {
		if (isUnsafeLayerDescriptor(layer)) return null;
		const validated = coreEffectProvider.validate(layer.params);
		if (!validated.ok) return null;
		// The exact CSS serializer is the final allow-list. A layer is accepted only
		// when this same serializer can already emit it without raw CSS or guessing.
		const css = layerToBackgroundImage({
			...layer,
			blendMode: layer.blendMode ?? "normal",
			status: "applied",
		});
		return css ? layer : null;
	} catch {
		// Provider-produced cyclic or malformed values are rejected, not propagated.
		return null;
	}
}

function sourceFallback(
	layer: LayerDescriptor,
	provider: EffectProvider | undefined,
): EffectRenderContribution | Readonly<Record<string, unknown>> | null {
	if (layer.fallback !== undefined) {
		if (!isPlainObject(layer.fallback)) return null;
		const declaredProvider = layer.fallback["providerId"];
		if (declaredProvider !== undefined && declaredProvider !== CORE_PROVIDER_ID) return null;
		return layer.fallback;
	}
	if (!provider?.getFallback) return null;
	try {
		return provider.getFallback(layer.params, {
			layer,
			availableCorePrimitives: coreEffectProvider.capabilities,
		});
	} catch {
		return null;
	}
}

export class EffectRegistry {
	private readonly providers = new Map<string, EffectProvider>();

	constructor(initial: readonly EffectProvider[] = [coreEffectProvider]) {
		for (const provider of initial) this.register(provider);
	}

	register(provider: EffectProvider): void {
		if (!provider || typeof provider.providerId !== "string" || !provider.providerId.trim()) {
			throw new Error("Effect provider must declare a non-empty providerId");
		}
		this.providers.set(provider.providerId, provider);
	}

	has(providerId: string): boolean {
		return this.providers.has(providerId);
	}

	get(providerId: string): EffectProvider | undefined {
		return this.providers.get(providerId);
	}

	validateLayers(
		layers: readonly LayerDescriptor[],
		allowedProviderIds?: readonly string[],
	): RegistryValidationResult {
		const issues: ValidationIssue[] = [];
		const accepted: LayerDescriptor[] = [];
		const skipped: string[] = [];
		const degraded: string[] = [];

		const applyFallback = (
			layer: LayerDescriptor,
			provider: EffectProvider | undefined,
			code: string,
			message: string,
		) => {
			const fallback = sourceFallback(layer, provider);
			const fallbackSource = { ...layer, id: `${layer.id}:fallback` };
			const normalized = fallback ? makeCoreLayer(fallbackSource, fallback, 0, 1) : null;
			skipped.push(layer.id);
			if (normalized) {
				accepted.push(normalized);
				degraded.push(layer.id);
				issues.push(
					issue(code, "warning", `layer:${layer.id}`, message, "use-layer-fallback"),
				);
			} else {
				issues.push(
					issue(
						code,
						"error",
						`layer:${layer.id}`,
						`${message}; no valid core fallback could be emitted`,
						"skip-layer",
					),
				);
			}
		};

		for (const layer of layers) {
			const provider = this.providers.get(layer.providerId);
			if (allowedProviderIds && !allowedProviderIds.includes(layer.providerId)) {
				applyFallback(
					layer,
					provider,
					"PLAN_PROVIDER_NOT_IN_CAPABILITIES",
					`Provider "${layer.providerId}" is not enabled by adapter capabilities`,
				);
				continue;
			}
			if (!provider) {
				applyFallback(
					layer,
					undefined,
					"EFFECT_UNKNOWN_PROVIDER",
					`Unknown providerId "${layer.providerId}"`,
				);
				continue;
			}

			const providerMajor = parseMajorVersion(provider.apiVersion);
			const descriptorMajor =
				layer.providerApiVersion === undefined
					? providerMajor
					: parseMajorVersion(layer.providerApiVersion);
			if (
				providerMajor === null ||
				providerMajor !== SUPPORTED_PROVIDER_API_MAJOR ||
				descriptorMajor === null ||
				descriptorMajor !== providerMajor
			) {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_API_VERSION_UNSUPPORTED",
					`Provider API version "${provider.apiVersion}" is incompatible with the declared or supported major version`,
				);
				continue;
			}

			if (
				!Array.isArray(provider.capabilities) ||
				!provider.capabilities.includes(layer.effectType) ||
				(layer.requiredCapabilities ?? []).some(
					(capability) => !provider.capabilities.includes(capability),
				)
			) {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_CAPABILITY_UNSUPPORTED",
					`Provider "${provider.providerId}" does not support effect "${layer.effectType}" or all required capabilities`,
				);
				continue;
			}

			let validation: ReturnType<EffectProvider["validate"]>;
			try {
				validation = provider.validate(layer.params);
			} catch {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_VALIDATION_FAILED",
					"Provider validation failed unexpectedly",
				);
				continue;
			}
			if (!validation || validation.ok !== true) {
				if (validation && Array.isArray(validation.issues)) {
					for (const item of validation.issues as unknown[]) {
						if (!isValidationIssue(item)) continue;
						issues.push({
							...item,
							path: `layer:${layer.id}.${item.path}`,
						});
					}
				}
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_PARAMS_INVALID",
					"Provider rejected the layer parameters",
				);
				continue;
			}

			let contributions: readonly EffectRenderContribution[];
			try {
				contributions = provider.buildRenderPlan(layer.params, {
					layer,
					availableCorePrimitives: coreEffectProvider.capabilities,
				});
			} catch {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_RENDER_PLAN_FAILED",
					"Provider render-plan generation failed unexpectedly",
				);
				continue;
			}
			if (!Array.isArray(contributions) || contributions.length === 0) {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_RENDER_PLAN_EMPTY",
					"Provider returned no renderable contributions",
				);
				continue;
			}

			let rendered: Array<LayerDescriptor | null>;
			try {
				rendered = contributions.map((item, index) =>
					makeCoreLayer(layer, item, index, contributions.length),
				);
			} catch {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_RENDER_PLAN_UNSAFE",
					"Provider render plan contains a malformed or cyclic value",
				);
				continue;
			}
			if (rendered.some((item) => item === null)) {
				applyFallback(
					layer,
					provider,
					"EFFECT_PROVIDER_RENDER_PLAN_UNSAFE",
					"Provider render plan contains an unsupported or unsafe primitive",
				);
				continue;
			}
			accepted.push(...(rendered as LayerDescriptor[]));
		}

		return {
			ok: !issues.some((item) => item.severity === "error"),
			issues,
			acceptedLayers: accepted,
			skippedLayerIds: skipped,
			degradedLayerIds: degraded,
		};
	}
}

/** Default registry with only the trusted core provider. */
export function createDefaultEffectRegistry(): EffectRegistry {
	return new EffectRegistry([coreEffectProvider]);
}
