/**
 * P1-D behavioral previews: a palette with full payload renders a compact but
 * representative design system (base surface, typography, semantic roles,
 * headings, inline/block code, table without cell fills, standard Callout)
 * through the production validate -> RenderPlan -> scoped stylesheet pipeline
 * with bounded DOM. Payload-less palettes keep the honest swatch fallback,
 * clearly labeled; an invalid payload degrades to the same honest fallback.
 */

import { describe, expect, it } from "vitest";
import { semanticClassIds } from "../../../src/core/semantic-classes/ids";
import { RU } from "../../../src/features/shared-ui/i18n-ru";
import { createUiRuntime, findAll, flush } from "../../helpers/ui-harness";
import type { UiRuntime } from "../../helpers/ui-harness";

function validPayload(): Record<string, unknown> {
	return {
		schemaVersion: "2.0",
		type: "esds-palette",
		id: "pal-p1d",
		name: "P1D Design System",
		paletteVersion: "1.0.0",
		semanticRoles: Object.fromEntries(semanticClassIds.map((id) => [id, { color: "#abcdef" }])),
		surfaces: { default: "#101828" },
		typography: { bodySize: 16 },
		borders: { radius: 6 },
	};
}

async function showPaletteDetails(ui: UiRuntime, paletteName: string): Promise<void> {
	const created = ui.library.createPalette({ name: paletteName });
	if (!created.ok || created.value === undefined) {
		throw new Error(`palette creation failed: ${String(created.code)}`);
	}
	const payloadUpdate = ui.library.update("palette", created.value.id, 1, {
		payload: validPayload() as never,
	});
	if (!payloadUpdate.ok) throw new Error(`payload update failed: ${payloadUpdate.code}`);
	ui.session.syncCatalogFromLibrary();
	await flush();
	ui.nav.navigate("details-preview", {
		libraryKind: "palette",
		focusedItemId: created.value.id,
		retainReturn: true,
	});
	ui.renderer.render(ui.root as unknown as HTMLElement);
}

function largePreview(ui: UiRuntime) {
	return findAll(ui.root, (el) => Boolean(el.getAttribute("data-esds-large-preview")))[0]!;
}

describe("P1-D palette design-system preview", () => {
	it("renders the compact design system through the production pipeline", async () => {
		const ui = createUiRuntime();
		await showPaletteDetails(ui, "DS Full");
		const preview = largePreview(ui);
		const sample = preview.children[0]!;
		expect(sample.getAttribute("data-esds-preview-mode")).toBe("design-system");
		const parts = ["body", "inline-code", "block-code", "table", "callout"];
		for (const part of parts) {
			expect(
				findAll(sample, (el) => el.getAttribute("data-esds-preview-part") === part),
				part,
			).toHaveLength(1);
		}

		const style = findAll(sample, (el) => el.tagName === "STYLE")[0]!;
		const css = style.textContent;
		expect(css).toContain(".esds-design-preview{");
		expect(css).toContain("--esds-surface-default:#101828");
		expect(css).toContain("--esds-type-body-size:16px");
		expect(css).toContain("--esds-border-radius:6px");
		expect(css).toContain('.esds-design-preview .callout:is([data-callout="note" i])');

		const headings = findAll(sample, (el) => ["H1", "H2", "H3"].includes(el.tagName));
		expect(headings).toHaveLength(3);
		expect(headings.map((el) => el.getAttribute("data-esds-preview-heading"))).toEqual([
			"st-le",
			"st-fo",
			"st-lt",
		]);

		const table = findAll(
			sample,
			(el) => el.getAttribute("data-esds-preview-part") === "table",
		)[0]!;
		expect(findAll(table, (el) => el.tagName === "TH")).toHaveLength(2);
		expect(findAll(table, (el) => el.tagName === "TD")).toHaveLength(4);

		const callouts = findAll(
			sample,
			(el) => el.getAttribute("data-esds-preview-part") === "callout",
		);
		expect(callouts.map((callout) => callout.getAttribute("data-callout"))).toEqual([
			"note",
			"tip",
			"important",
			"warning",
		]);
		for (const callout of callouts) {
			expect(findAll(callout, (el) => el.className.includes("callout-title"))).toHaveLength(
				1,
			);
		}

		const roleStrip = findAll(
			sample,
			(el) => el.getAttribute("data-esds-role-count") === "6",
		)[0]!;
		expect(findAll(roleStrip, (el) => Boolean(el.getAttribute("data-esds-role")))).toHaveLength(
			6,
		);
	});

	it("keeps the design-system preview DOM bounded", async () => {
		const ui = createUiRuntime();
		await showPaletteDetails(ui, "DS Bounded");
		const sample = largePreview(ui).children[0]!;
		const all = findAll(sample, () => true);
		expect(all.length).toBeGreaterThan(0);
		expect(all.length).toBeLessThanOrEqual(64);
	});

	it("falls back to honestly labeled role swatches when payload is missing", () => {
		const ui = createUiRuntime();
		const created = ui.library.createPalette({ name: "Swatch Only" });
		if (!created.ok || created.value === undefined) throw new Error("palette creation failed");
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: created.value.id,
			retainReturn: true,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const sample = largePreview(ui).children[0]!;
		expect(sample.getAttribute("data-esds-preview-mode")).toBe("role-swatches");
		expect(findAll(sample, (el) => Boolean(el.getAttribute("data-esds-role")))).toHaveLength(
			30,
		);
		const note = findAll(
			sample,
			(el) => el.getAttribute("data-esds-preview-note") === "swatch-fallback",
		)[0]!;
		expect(note.textContent).toBe(RU.previewSwatchFallback);
	});

	it("rejects an invalid palette payload at the repository boundary", () => {
		const ui = createUiRuntime();
		const invalid = {
			...validPayload(),
			background: { layers: [] },
		};
		const created = ui.library.createPalette({
			name: "Broken Payload",
			payload: invalid as never,
		});
		expect(created.ok).toBe(false);
		if (created.ok) return;
		expect(created.code).toBe("PALETTE_PAYLOAD_INVALID");
	});
});
