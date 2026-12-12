/**
 * Background Schema v1 runtime validator.
 * Pure. Rejects raw CSS, url(), scripts, missing fallback.
 */

import type { ValidationIssue, ValidationResult } from "../palette/types";
import type { BackgroundV1, LayerDescriptor, BackgroundFallback } from "./types";

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA_RE =
	/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))\s*\)$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAllowedColor(value: string): boolean {
	if (HEX_RE.test(value)) return true;
	const m = RGBA_RE.exec(value);
	if (!m) return false;
	const r = Number(m[1]);
	const g = Number(m[2]);
	const b = Number(m[3]);
	return r <= 255 && g <= 255 && b <= 255;
}

function containsForbiddenPayload(value: unknown): boolean {
	if (typeof value === "string") {
		const v = value.toLowerCase();
		if (v.includes("url(")) return true;
		if (v.includes("var(--")) return true;
		if (v.includes("expression(")) return true;
		if (v.includes("<script")) return true;
		if (v.includes("javascript:")) return true;
		return false;
	}
	if (Array.isArray(value)) {
		return value.some(containsForbiddenPayload);
	}
	if (isPlainObject(value)) {
		// explicit forbidden keys often used in negative fixtures
		if ("rawCss" in value || "script" in value || "css" in value) return true;
		return Object.values(value).some(containsForbiddenPayload);
	}
	return false;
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

function validateLayer(
	layer: unknown,
	path: string,
	issues: ValidationIssue[],
): LayerDescriptor | null {
	if (!isPlainObject(layer)) {
		issues.push(issue("BG_LAYER_SHAPE", "error", path, "layer must be an object", "reject"));
		return null;
	}
	const id = layer["id"];
	const providerId = layer["providerId"];
	const effectType = layer["effectType"];
	const params = layer["params"];
	const opacity = layer["opacity"];
	const order = layer["order"];
	const priority = layer["priority"];

	if (typeof id !== "string" || id.trim() === "") {
		issues.push(
			issue(
				"BG_LAYER_ID",
				"error",
				`${path}.id`,
				"layer.id must be non-empty string",
				"reject",
			),
		);
	}
	if (typeof providerId !== "string" || providerId.trim() === "") {
		issues.push(
			issue(
				"BG_LAYER_PROVIDER",
				"error",
				`${path}.providerId`,
				"providerId must be non-empty string",
				"reject",
			),
		);
	}
	if (typeof effectType !== "string" || effectType.trim() === "") {
		issues.push(
			issue(
				"BG_LAYER_EFFECT",
				"error",
				`${path}.effectType`,
				"effectType must be non-empty string",
				"reject",
			),
		);
	}
	const providerApiVersion = layer["providerApiVersion"];
	if (
		providerApiVersion !== undefined &&
		(typeof providerApiVersion !== "string" || providerApiVersion.trim() === "")
	) {
		issues.push(
			issue(
				"BG_LAYER_PROVIDER_API_VERSION",
				"error",
				`${path}.providerApiVersion`,
				"providerApiVersion must be a non-empty version string when declared",
				"reject",
			),
		);
	}
	const requiredCapabilities = layer["requiredCapabilities"];
	if (
		requiredCapabilities !== undefined &&
		(!Array.isArray(requiredCapabilities) ||
			requiredCapabilities.some(
				(value) => typeof value !== "string" || value.trim() === "",
			))
	) {
		issues.push(
			issue(
				"BG_LAYER_REQUIRED_CAPABILITIES",
				"error",
				`${path}.requiredCapabilities`,
				"requiredCapabilities must be an array of non-empty strings",
				"reject",
			),
		);
	}
	if (!isPlainObject(params)) {
		issues.push(
			issue(
				"BG_LAYER_PARAMS",
				"error",
				`${path}.params`,
				"params must be an object",
				"reject",
			),
		);
	} else if (containsForbiddenPayload(params)) {
		issues.push(
			issue(
				"BG_LAYER_FORBIDDEN_PAYLOAD",
				"error",
				`${path}.params`,
				"params must not contain rawCss, script, url(), or theme variables",
				"reject",
			),
		);
	}
	if (typeof opacity !== "number" || opacity < 0 || opacity > 1 || Number.isNaN(opacity)) {
		issues.push(
			issue(
				"BG_LAYER_OPACITY",
				"error",
				`${path}.opacity`,
				"opacity must be a number in [0, 1]",
				"reject",
			),
		);
	}
	if (typeof order !== "number" || Number.isNaN(order)) {
		issues.push(
			issue("BG_LAYER_ORDER", "error", `${path}.order`, "order must be a number", "reject"),
		);
	}
	if (typeof priority !== "number" || Number.isNaN(priority)) {
		issues.push(
			issue(
				"BG_LAYER_PRIORITY",
				"error",
				`${path}.priority`,
				"priority must be a number",
				"reject",
			),
		);
	}

	if (issues.some((i) => i.severity === "error" && i.path.startsWith(path))) {
		return null;
	}

	// params is validated as a plain object above; narrow for the result type.
	const safeParams: Record<string, unknown> = isPlainObject(params) ? params : {};
	const result: LayerDescriptor = {
		id: String(id),
		providerId: String(providerId),
		effectType: String(effectType),
		params: safeParams,
		opacity: Number(opacity),
		order: Number(order),
		priority: Number(priority),
	};
	const layerExtras: Record<string, unknown> = {};
	if (typeof layer["blendMode"] === "string") {
		layerExtras["blendMode"] = layer["blendMode"];
	}
	if (typeof providerApiVersion === "string") {
		layerExtras["providerApiVersion"] = providerApiVersion;
	}
	if (Array.isArray(requiredCapabilities)) {
		layerExtras["requiredCapabilities"] = requiredCapabilities as string[];
	}
	if (layer["fallback"] !== undefined) {
		layerExtras["fallback"] = layer["fallback"];
	}
	return Object.assign(result, layerExtras);
}

/**
 * Validate unknown JSON against Background Schema v1.
 * Does not resolve providers; unknown providerId is reported as warning here
 * and enforced strictly when an Effect Registry instance is supplied (separate API).
 */
export function validateBackgroundV1(input: unknown): ValidationResult<BackgroundV1> {
	const issues: ValidationIssue[] = [];

	if (!isPlainObject(input)) {
		return {
			ok: false,
			issues: [
				issue("BG_NOT_OBJECT", "error", "", "Background must be a JSON object", "reject"),
			],
		};
	}

	if (input["schemaVersion"] !== "1.0") {
		issues.push(
			issue(
				"BG_SCHEMA_VERSION",
				"error",
				"schemaVersion",
				`Expected schemaVersion "1.0", got ${JSON.stringify(input["schemaVersion"])}`,
				"reject",
			),
		);
	}
	if (input["type"] !== "esds-background") {
		issues.push(
			issue(
				"BG_TYPE",
				"error",
				"type",
				`Expected type "esds-background", got ${JSON.stringify(input["type"])}`,
				"reject",
			),
		);
	}

	const id = input["id"];
	const name = input["name"];
	const backgroundVersion = input["backgroundVersion"];
	if (typeof id !== "string" || id.trim() === "") {
		issues.push(issue("BG_ID", "error", "id", "id must be a non-empty string", "reject"));
	}
	if (typeof name !== "string" || name.trim() === "") {
		issues.push(issue("BG_NAME", "error", "name", "name must be a non-empty string", "reject"));
	}
	if (typeof backgroundVersion !== "string" || backgroundVersion.trim() === "") {
		issues.push(
			issue(
				"BG_VERSION",
				"error",
				"backgroundVersion",
				"backgroundVersion must be a non-empty string",
				"reject",
			),
		);
	}

	const baseColor = input["baseColor"];
	if (typeof baseColor !== "string" || !isAllowedColor(baseColor)) {
		issues.push(
			issue(
				"BG_BASE_COLOR",
				"error",
				"baseColor",
				"baseColor must be a valid hex or rgba colour",
				"reject",
			),
		);
	}

	// fallback mandatory
	const fallbackRaw = input["fallback"];
	let fallback: BackgroundFallback | null = null;
	if (!isPlainObject(fallbackRaw)) {
		issues.push(
			issue("BG_FALLBACK_MISSING", "error", "fallback", "fallback is required", "reject"),
		);
	} else {
		if (fallbackRaw["type"] !== "solid") {
			issues.push(
				issue(
					"BG_FALLBACK_TYPE",
					"error",
					"fallback.type",
					'fallback.type must be "solid"',
					"reject",
				),
			);
		}
		const fc = fallbackRaw["color"];
		if (typeof fc !== "string" || !isAllowedColor(fc)) {
			issues.push(
				issue(
					"BG_FALLBACK_COLOR",
					"error",
					"fallback.color",
					"fallback.color must be a valid colour",
					"reject",
				),
			);
		} else {
			fallback = { type: "solid", color: fc };
		}
	}

	// composition.layers
	const composition = input["composition"];
	const layers: LayerDescriptor[] = [];
	if (!isPlainObject(composition) || !Array.isArray(composition["layers"])) {
		issues.push(
			issue(
				"BG_COMPOSITION",
				"error",
				"composition.layers",
				"composition.layers must be an array",
				"reject",
			),
		);
	} else {
		const arr = composition["layers"] as unknown[];
		if (arr.length === 0) {
			issues.push(
				issue(
					"BG_LAYERS_EMPTY",
					"error",
					"composition.layers",
					"at least one layer is required",
					"reject",
				),
			);
		}
		arr.forEach((layer, index) => {
			const validated = validateLayer(layer, `composition.layers[${index}]`, issues);
			if (validated) layers.push(validated);
		});
	}

	// Forbidden content: semanticRoles / typography / callouts on background
	for (const forbidden of ["semanticRoles", "typography", "callouts"]) {
		if (forbidden in input) {
			issues.push(
				issue(
					"BG_FORBIDDEN_CONTENT",
					"error",
					forbidden,
					`Background must not contain "${forbidden}"`,
					"reject",
				),
			);
		}
	}

	if (issues.some((i) => i.severity === "error")) {
		return { ok: false, issues };
	}

	const value: BackgroundV1 = {
		schemaVersion: "1.0",
		type: "esds-background",
		id: String(id),
		name: String(name),
		backgroundVersion: String(backgroundVersion),
		baseColor: String(baseColor),
		composition: { layers },
		fallback: fallback as BackgroundFallback,
	};

	const bgExtras: Record<string, unknown> = {};
	if (typeof input["description"] === "string") {
		bgExtras["description"] = input["description"];
	}
	if (Array.isArray(input["capabilities"])) {
		bgExtras["capabilities"] = input["capabilities"].filter(
			(x): x is string => typeof x === "string",
		);
	}
	Object.assign(value, bgExtras);

	return { ok: true, value, issues };
}
