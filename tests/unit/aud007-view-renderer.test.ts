import { describe, expect, it, vi } from "vitest";
import {
	createUiRuntime,
	findByAttr,
	findAll,
	findById,
	buttonByLabel,
	itemCards,
	flush,
} from "../helpers/ui-harness";
import type { CatalogItem } from "../../src/features/catalogs/types";
import { semanticClassIds, type SemanticClassId } from "../../src/core/semantic-classes/ids";
import type { PaletteColorRole, PaletteV2 } from "../../src/core/palette/types";

function metadataPalettePayload(): PaletteV2 {
	const semanticRoles = {} as Record<SemanticClassId, PaletteColorRole>;
	for (const id of semanticClassIds) semanticRoles[id] = { color: "#ffffff" };
	return {
		schemaVersion: "2.0",
		type: "esds-palette",
		id: "metadata-ui-palette",
		name: "Metadata UI palette",
		paletteVersion: "1.0",
		semanticRoles,
	};
}

describe("AUD-007 view renderer behavior (Task 29 Batch 1)", () => {
	it("filter panel opens and closes through action.filter.open with visible UI", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(findByAttr(ui.root, "data-esds-filter-panel", "true")).toBeNull();

		const filtersButton = buttonByLabel(ui.root, "Фильтры");
		expect(filtersButton).not.toBeNull();
		filtersButton!.dispatch("click");
		await flush();

		const panel = findByAttr(ui.root, "data-esds-filter-panel", "true");
		expect(panel).not.toBeNull();
		expect(ui.root.textContent).toContain("Filter panel opened");
		expect(findById(ui.root, "esds-filter-favorites")).not.toBeNull();
		expect(findById(ui.root, "esds-filter-recents")).not.toBeNull();

		const close = buttonByLabel(ui.root, "Закрыть фильтры");
		expect(close).not.toBeNull();
		close!.dispatch("click");
		await flush();

		expect(findByAttr(ui.root, "data-esds-filter-panel", "true")).toBeNull();
		expect(ui.root.textContent).toContain("Filter panel closed");
	});

	it("filter checkbox applies favoritesOnly and changes visible results", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(itemCards(ui.root).length).toBe(24);

		const favoritesButton = buttonByLabel(ui.root, "Фильтры")!;
		favoritesButton.dispatch("click");
		await flush();
		const favoritesCheckbox = findById(ui.root, "esds-filter-favorites")!;
		expect(favoritesCheckbox.checked).toBe(false);

		favoritesCheckbox.checked = true;
		favoritesCheckbox.dispatch("change");
		await flush();

		expect(ui.nav.getState().filterFavoritesOnly).toBe(true);
		const visible = itemCards(ui.root);
		expect(visible.length).toBe(4);
		for (const card of visible) {
			expect(card.textContent).toContain("\u2605");
		}
		const panel = findByAttr(ui.root, "data-esds-filter-panel", "true")!;
		expect(panel.getAttribute("data-esds-filter-state")).toBe(
			"favoritesOnly=true;recentsOnly=false",
		);
		const checkboxAfter = findById(ui.root, "esds-filter-favorites")!;
		expect(checkboxAfter.checked).toBe(true);
	});

	it("filter reset clears applied filters and restores the unfiltered page", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		buttonByLabel(ui.root, "Фильтры")!.dispatch("click");
		await flush();
		const favoritesCheckbox = findById(ui.root, "esds-filter-favorites")!;
		favoritesCheckbox.checked = true;
		favoritesCheckbox.dispatch("change");
		await flush();
		expect(itemCards(ui.root).length).toBe(4);

		buttonByLabel(ui.root, "Сбросить фильтры")!.dispatch("click");
		await flush();

		expect(ui.nav.getState().filterFavoritesOnly).toBe(false);
		expect(ui.nav.getState().filterRecentsOnly).toBe(false);
		expect(itemCards(ui.root).length).toBe(24);
		const panel = findByAttr(ui.root, "data-esds-filter-panel", "true")!;
		expect(panel.getAttribute("data-esds-filter-state")).toBe(
			"favoritesOnly=false;recentsOnly=false",
		);
	});

	it("renders the empty-result message when a filter matches nothing", async () => {
		const seed: CatalogItem[] = [
			{
				ref: { libraryKind: "palette", id: "pal-1" },
				name: "Solo Palette",
				categoryId: "default",
				updatedAt: 1,
				favorite: false,
				lastOpenedAt: null,
				createdAt: 1,
				lastUsedAt: null,
			},
		];
		const ui = createUiRuntime({ seed });
		ui.nav.navigate("favorites", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent).toContain("Нет объектов по этому запросу.");
		expect(itemCards(ui.root).length).toBe(0);
	});

	it("validation details toggle shows real issues, then hides them", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-editor", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(findByAttr(ui.root, "data-esds-validation-details", "true")).toBeNull();

		buttonByLabel(ui.root, "Show validation details")!.dispatch("click");
		await flush();

		const details = findByAttr(ui.root, "data-esds-validation-details", "true");
		expect(details).not.toBeNull();
		expect(ui.root.textContent).toContain("PALETTE_NAME_REQUIRED");

		buttonByLabel(ui.root, "Hide validation details")!.dispatch("click");
		await flush();

		expect(findByAttr(ui.root, "data-esds-validation-details", "true")).toBeNull();
	});

	it("validation details render the empty state when the draft has no issues", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-editor", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		ui.editors.updateName("Valid name");
		ui.renderer.render(ui.root as unknown as HTMLElement);
		buttonByLabel(ui.root, "Show validation details")!.dispatch("click");
		await flush();

		const details = findByAttr(ui.root, "data-esds-validation-details", "true");
		expect(details).not.toBeNull();
		expect(ui.root.textContent).toContain("No validation issues.");
		expect(ui.root.textContent).not.toContain("PALETTE_NAME_REQUIRED");
	});

	it("preview scale select changes the real preview surface size", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-editor", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		const select = findById(ui.root, "esds-preview-scale")!;
		expect(select.tagName).toBe("SELECT");
		const options = select.children.filter((c) => c.tagName === "OPTION");
		expect(options.map((o) => o.value)).toEqual(["0.5", "0.75", "1", "1.5", "2"]);

		let surface = findByAttr(ui.root, "data-esds-preview-scale", "1")!;
		expect(surface).not.toBeNull();
		expect(surface.getAttribute("style")).toBe("width: 48px;");

		select.value = "2";
		select.dispatch("change");
		await flush();

		expect(ui.nav.getState().previewScale).toBe(2);
		surface = findByAttr(ui.root, "data-esds-preview-scale", "2")!;
		expect(surface).not.toBeNull();
		expect(surface.getAttribute("style")).toBe("width: 96px;");
		expect(ui.root.textContent).toContain("Preview scale set to 2");
	});

	it("renders and saves the accessible object metadata editor", async () => {
		const ui = createUiRuntime();
		const created = ui.library.createPalette({
			name: "Metadata UI palette",
			payload: metadataPalettePayload(),
		});
		expect(created.ok).toBe(true);
		if (!created.ok || !created.value) return;
		const createdRecord = created.value;
		expect((await ui.session.afterMutation()).ok).toBe(true);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: createdRecord.id,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);

		buttonByLabel(ui.root, "Изменить описание и теги")!.dispatch("click");
		await flush();
		const editor = findByAttr(ui.root, "data-esds-metadata-editor", "true");
		expect(editor).not.toBeNull();
		const description = findById(ui.root, "esds-metadata-description")!;
		const tags = findById(ui.root, "esds-metadata-tags")!;
		description.value = "Описание из редактора";
		description.dispatch("input");
		tags.value = "english, grammar";
		tags.dispatch("input");

		buttonByLabel(ui.root, "Сохранить")!.dispatch("click");
		await flush();
		const updated = ui.library.get("palette", createdRecord.id);
		expect(updated?.kind).toBe("palette");
		if (updated?.kind !== "palette") return;
		expect(updated.payload?.description).toBe("Описание из редактора");
		expect(updated.tags).toEqual(["english", "grammar"]);
		expect(findByAttr(ui.root, "data-esds-metadata-editor", "true")).toBeNull();
		expect(ui.root.textContent).toContain("Метаданные сохранены.");
	});

	it("settings-help offers diagnostics copy and reports clipboard success", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("settings-help", { libraryKind: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const copyButton = buttonByLabel(ui.root, "Копировать диагностику");
		expect(copyButton).not.toBeNull();

		const writeText = vi.fn(async () => undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		try {
			copyButton!.dispatch("click");
			await flush();
			expect(writeText).toHaveBeenCalled();
			expect(ui.root.textContent).toContain("Diagnostics report copied");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("diagnostics copy warns when clipboard access is unavailable", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("settings-help", { libraryKind: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		vi.stubGlobal("navigator", {});
		try {
			buttonByLabel(ui.root, "Копировать диагностику")!.dispatch("click");
			await flush();
			expect(ui.root.textContent).toContain(
				"Clipboard access is unavailable; the diagnostics report was not copied",
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("diagnostics copy warns when the clipboard write promise rejects", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("settings-help", { libraryKind: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		vi.stubGlobal("navigator", {
			clipboard: {
				writeText: async () => {
					throw new Error("denied");
				},
			},
		});
		try {
			buttonByLabel(ui.root, "Копировать диагностику")!.dispatch("click");
			await flush();
			expect(ui.root.textContent).toContain(
				"Clipboard copy failed; the diagnostics report was not copied",
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("diagnostics report content stays sanitized counts-only", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("settings-help", { libraryKind: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		let captured = "";
		const writeText = vi.fn(async (text: string) => {
			captured = text;
		});
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		try {
			buttonByLabel(ui.root, "Копировать диагностику")!.dispatch("click");
			await flush();
		} finally {
			vi.unstubAllGlobals();
		}
		const lines = captured.split("\n");
		expect(lines[0]).toBe("2ESDS diagnostics report");
		for (const line of lines.slice(1)) {
			expect(line).toMatch(/^[A-Za-z]+.*: [A-Za-z0-9:.\-/ ]*$/);
		}
		expect(captured).not.toMatch(/\/(Users|home)\//);
	});

	it("chrome Home navigation survives the renderer extraction", async () => {
		const ui = createUiRuntime();
		expect(ui.root.textContent).toContain("2ESDS \u00b7 library-home");
		buttonByLabel(ui.root, "Библиотека палитр")!.dispatch("click");
		await flush();
		expect(ui.nav.getState().destination).toBe("palette-library");
		expect(ui.root.textContent).toContain("Библиотека палитр");

		buttonByLabel(ui.root, "Главная")!.dispatch("click");
		await flush();
		expect(ui.nav.getState().destination).toBe("library-home");
		expect(ui.root.textContent).toContain("2ESDS \u00b7 library-home");
	});

	it("Back without a return destination renders the warning feedback", async () => {
		const ui = createUiRuntime();
		buttonByLabel(ui.root, "Назад")!.dispatch("click");
		await flush();
		expect(ui.root.textContent).toContain("Назад");
		expect(ui.root.textContent).not.toContain("No return destination");
	});

	it("search focus revision focuses the search input in the renderer", () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.nav.requestSearchFocus();
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const searchInput = findById(ui.root, "esds-search-palette")!;
		expect(searchInput.focused).toBe(true);
		expect(ui.doc.activeElement).toBe(searchInput);
	});
	it("renders a real Grid/List container even when the catalog contains one item", async () => {
		const seed: CatalogItem[] = [
			{
				ref: { libraryKind: "palette", id: "pal-grid-one" },
				name: "Single palette",
				categoryId: "default",
				updatedAt: 1,
				favorite: false,
				lastOpenedAt: null,
				createdAt: 1,
				lastUsedAt: null,
			},
		];
		const ui = createUiRuntime({ seed });
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		let catalog = findByAttr(ui.root, "data-esds-catalog-items", "palette");
		expect(catalog).not.toBeNull();
		expect(catalog!.getAttribute("data-layout")).toBe("grid");
		expect(itemCards(ui.root)).toHaveLength(1);

		buttonByLabel(ui.root, "Список")!.dispatch("click");
		await flush();
		catalog = findByAttr(ui.root, "data-esds-catalog-items", "palette");
		expect(catalog!.getAttribute("data-layout")).toBe("list");
		expect(itemCards(ui.root)).toHaveLength(1);

		buttonByLabel(ui.root, "Сетка")!.dispatch("click");
		await flush();
		catalog = findByAttr(ui.root, "data-esds-catalog-items", "palette");
		expect(catalog!.getAttribute("data-layout")).toBe("grid");

		buttonByLabel(ui.root, "Компактные")!.dispatch("click");
		await flush();
		catalog = findByAttr(ui.root, "data-esds-catalog-items", "palette");
		expect(catalog!.getAttribute("data-layout")).toBe("grid");
		expect(catalog!.getAttribute("data-density")).toBe("compact");
	});

	it("renders four Callout families and semantic heading roles in the large preview", async () => {
		const ui = createUiRuntime();
		const created = ui.library.createPalette({
			name: "Four Callout palette",
			payload: metadataPalettePayload(),
		});
		expect(created.ok).toBe(true);
		if (!created.ok || !created.value) return;
		expect((await ui.session.afterMutation()).ok).toBe(true);

		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: created.value.id,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);

		const callouts = findAll(
			ui.root,
			(element) => element.getAttribute("data-esds-preview-part") === "callout",
		);
		expect(callouts).toHaveLength(4);
		expect(callouts.map((item) => item.getAttribute("data-callout"))).toEqual([
			"note",
			"tip",
			"important",
			"warning",
		]);
		const headings = findAll(
			ui.root,
			(element) => element.getAttribute("data-esds-preview-heading") !== null,
		);
		expect(headings.map((item) => item.className)).toEqual(["st-le", "st-fo", "st-lt"]);
	});

	it("persists layout and density as independent preferences", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		buttonByLabel(ui.root, "Список")!.dispatch("click");
		await flush();
		buttonByLabel(ui.root, "Компактные")!.dispatch("click");
		await flush();

		const stored = ui.library.getPreferences("palette");
		expect(stored.layout).toBe("list");
		expect(stored.density).toBe("compact");

		const reopened = createUiRuntime({ library: ui.library });
		reopened.nav.navigate("palette-library", { libraryKind: "palette" });
		reopened.renderer.render(reopened.root as unknown as HTMLElement);
		expect(reopened.nav.getState().layout).toBe("list");
		expect(reopened.nav.getState().density).toBe("compact");
	});

});
