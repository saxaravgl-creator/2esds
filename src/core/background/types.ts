/**
 * Background Schema v1 types (Stage 3 Extension).
 * Source: schemas/background-schema-v1.md
 */

export type BackgroundSchemaVersion = "1.0";

/** Effect type string; core providers use solid/linear/radial/conic and repeating variants. */
export type CoreEffectType = string;

export interface LayerDescriptor {
	readonly id: string;
	readonly providerId: string;
	readonly effectType: CoreEffectType;
	/** Optional major/minor provider API version declared by the source descriptor. */
	readonly providerApiVersion?: string;
	/** Capabilities required by this effect in addition to its effectType. */
	readonly requiredCapabilities?: readonly string[];
	readonly params: Readonly<Record<string, unknown>>;
	readonly opacity: number;
	readonly blendMode?: string;
	readonly order: number;
	readonly priority: number;
	readonly fallback?: LayerDescriptor | Readonly<Record<string, unknown>>;
}

export interface BackgroundFallback {
	readonly type: "solid";
	readonly color: string;
}

export interface BackgroundV1 {
	readonly schemaVersion: BackgroundSchemaVersion;
	readonly type: "esds-background";
	readonly id: string;
	readonly name: string;
	readonly description?: string;
	readonly author?: string;
	readonly backgroundVersion: string;
	readonly metadata?: Readonly<Record<string, unknown>>;
	readonly baseColor: string;
	readonly composition: {
		readonly layers: readonly LayerDescriptor[];
	};
	readonly fallback: BackgroundFallback;
	readonly capabilities?: readonly string[];
	readonly accessibilityProfile?: Readonly<Record<string, unknown>>;
}

export type { ValidationIssue, ValidationResult } from "../palette/types";
