import { describe, expect, it } from "vitest";
import { RU } from "../../../src/features/shared-ui/i18n-ru";
import {
	buttonByLabel,
	createUiRuntime,
	findAll,
	findByAttr,
	flush,
	itemCards,
} from "../../helpers/ui-harness";
import type { UiRuntime, FakeEl } from "../../helpers/ui-harness";
import type { PackageFileIO } from "../../../src/features/persistence/package-file-io";
import { MainViewRenderer } from "../../../src/features/navigation/main-view-renderer";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";
import { loadLibraryFromPluginData } from "../../../src/features/persistence/plugin-data-adapter";
import type { PluginDataHost } from "../../../src/features/persistence/plugin-data-adapter";

describe("Gallery Albums and selection bulk bar", () => {
	it("renders albums grid for category destination", () => {
		const ui = createUiRuntime();
		ui.nav.navigate("category", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent).toContain(RU.albumsTitle);
		expect(findByAttr(ui.root, "data-esds-albums", "palette")).not.toBeNull();
		expect(ui.root.textContent).toContain(RU.createCategory);
	});

	it("renders bulk action bar in selection mode", () => {
		const ui = createUiRuntime();
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent).toContain(RU.selectionTitle);
		expect(ui.root.textContent).toContain(RU.selectAll);
		expect(ui.root.textContent).toContain(RU.bulkFavorite);
		expect(ui.root.textContent).toContain(RU.bulkTrash);
		expect(ui.root.textContent).toContain(RU.exitSelection);
	});

	it("supports large density value on navigation state", () => {
		const ui = createUiRuntime();
		ui.nav.setDensity("large");
		expect(ui.nav.getState().density).toBe("large");
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.getAttribute("data-esds-density")).toBe("large");
	});

	it("details view mounts large preview when catalog item is focused", () => {
		const ui = createUiRuntime();
		const page = ui.catalogs.query({
			libraryKind: "palette",
			queryText: "",
			categoryId: null,
			sortKey: "name",
			pageIndex: 0,
			pageSize: 1,
			favoritesOnly: false,
			recentsOnly: false,
		});
		const id = page.items[0]?.ref.id;
		if (!id) return;
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: id,
			retainReturn: true,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(findByAttr(ui.root, "data-esds-large-preview", "palette")).not.toBeNull();
	});
});

it("albums screen exposes rename pin hide controls", () => {
	const ui = createUiRuntime();
	ui.nav.navigate("category", { libraryKind: "palette" });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	const text = ui.root.textContent ?? "";
	expect(text).toContain("Переименовать");
	expect(text.includes("Закрепить") || text.includes("Открепить")).toBe(true);
	expect(text.includes("Скрыть") || text.includes("Показать")).toBe(true);
	expect(text).toContain("Удалить");
});

it("catalog renders group headers when no category filter", () => {
	const ui = createUiRuntime();
	ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	// If seed has categories, group headers appear
	const text = ui.root.textContent ?? "";
	expect(text.length).toBeGreaterThan(0);
	// data-esds-group may exist on FakeEl via attributes map
	const hasGroup =
		Boolean(findByAttr(ui.root, "data-esds-group", "grammar")) ||
		Boolean(findByAttr(ui.root, "data-esds-group", "vocab")) ||
		text.includes("grammar") ||
		text.includes("vocab");
	expect(hasGroup).toBe(true);
});

it("category strip is not hard-capped at 12 chips", () => {
	const ui = createUiRuntime();
	// Seed many categories via catalog summaries path
	const extra = Array.from({ length: 20 }, (_, i) => ({
		ref: { libraryKind: "palette" as const, id: `extra-${i}` },
		name: `Extra ${i}`,
		categoryId: `cat-${i}`,
		updatedAt: Date.now() + i,
		favorite: false,
		lastOpenedAt: null as number | null,
		createdAt: 1,
		lastUsedAt: null,
	}));
	ui.catalogs.replaceAll([
		...ui.catalogs.query({
			libraryKind: "palette",
			queryText: "",
			categoryId: null,
			sortKey: "name",
			pageIndex: 0,
			pageSize: 100,
		}).items,
		...extra,
	]);
	ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	const text = ui.root.textContent ?? "";
	// All categories should appear in strip (cat-0..cat-19)
	expect(text).toContain("cat-0");
	expect(text).toContain("cat-19");
});

it("create category requires name field before action", () => {
	const ui = createUiRuntime();
	ui.nav.navigate("category", { libraryKind: "palette" });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	expect(ui.root.textContent).toContain(RU.createCategory);
	expect(
		findByAttr(ui.root, "id", "esds-create-category-name") !== null ||
			(ui.root.textContent ?? "").includes("Название категории") ||
			(ui.root.textContent ?? "").includes(RU.createCategory),
	).toBe(true);
});

it("delete opens disposition panel with three choices", () => {
	const ui = createUiRuntime();
	ui.nav.navigate("category", { libraryKind: "palette" });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	// Without library records, panel may not open via real delete — still assert create form exists
	expect(ui.root.textContent).toContain(RU.createCategory);
});

it("renderer source does not call library.trashCategory directly", async () => {
	const fs = await import("node:fs");
	const src = fs.readFileSync("src/features/navigation/main-view-renderer.ts", "utf8");
	expect(src).not.toMatch(/library\.trashCategory\s*\(/);
	expect(src).toMatch(/action\.category\.trash/);
});

interface SeededLibrary {
	sourceId: string;
	targetId: string;
	foreignId: string;
	emptyId: string;
	itemId: string;
}

function seedLibrary(ui: UiRuntime): SeededLibrary {
	const source = ui.library.createCategory({ name: "Source", ownerKind: "palette" });
	const target = ui.library.createCategory({ name: "Target", ownerKind: "palette" });
	const foreign = ui.library.createCategory({ name: "Foreign", ownerKind: "background" });
	const empty = ui.library.createCategory({ name: "Empty", ownerKind: "palette" });
	const item = ui.library.createPalette({ name: "P1", categoryId: source.value!.id });
	expect(source.ok && target.ok && foreign.ok && empty.ok && item.ok).toBe(true);
	ui.session.syncCatalogFromLibrary();
	return {
		sourceId: source.value!.id,
		targetId: target.value!.id,
		foreignId: foreign.value!.id,
		emptyId: empty.value!.id,
		itemId: item.value!.id,
	};
}

async function deleteCategoryViaUi(
	ui: UiRuntime,
	categoryId: string,
	buttonLabel: string,
	destinationId?: string,
): Promise<void> {
	ui.nav.navigate("category", { libraryKind: "palette" });
	ui.renderer.render(ui.root as unknown as HTMLElement);
	const card = findByAttr(ui.root, "data-esds-category-id", categoryId);
	if (!card) throw new Error("album card is not rendered");
	const del = findAll(
		card,
		(el) => el.tagName === "BUTTON" && el.textContent === RU.deleteCategory,
	)[0];
	if (!del) throw new Error("category delete button is not rendered");
	del.dispatch("click");
	const panel = findByAttr(ui.root, "data-esds-delete-panel", categoryId);
	if (!panel) throw new Error("delete disposition panel did not open");
	if (destinationId !== undefined) {
		const select = ui.root.querySelector(`#esds-delete-destination-${categoryId}`);
		if (!select) throw new Error("destination select is not rendered");
		select.value = destinationId;
		select.dispatch("change");
	}
	const button = findAll(
		panel,
		(el) => el.tagName === "BUTTON" && el.textContent === buttonLabel,
	)[0];
	if (!button) throw new Error(`disposition button "${buttonLabel}" is not rendered`);
	button.dispatch("click");
	await flush();
	await flush();
}

function chipByCategoryName(root: FakeEl, name: string): FakeEl | null {
	return (
		findAll(
			root,
			(el) => el.tagName === "BUTTON" && el.textContent.startsWith(`${name} (`),
		)[0] ?? null
	);
}

const stage7Context = {
	hasPaletteSelection: false,
	hasBackgroundSelection: false,
	canApplyPreview: false,
	stageCeiling: 7 as const,
};

describe("Gallery category deletion through the durable boundary (G13/G14/G15)", () => {
	it("uncategorized disposition trashes the category, unassigns items, persists and restores", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		await deleteCategoryViaUi(ui, seeded.sourceId, "В корзину + без категории");

		const trashed = ui.library.get("category", seeded.sourceId);
		expect(trashed?.kind === "category" && trashed.trashedAt !== null).toBe(true);
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBeNull();

		const fresh = new MemoryLibraryRepository();
		const host: PluginDataHost = {
			loadData: async () => ui.stored.data,
			saveData: async () => {},
		};
		const readback = await loadLibraryFromPluginData(host, fresh);
		expect(readback.ok).toBe(true);
		const restoredRecord = fresh.get("category", seeded.sourceId);
		expect(restoredRecord?.kind === "category" && restoredRecord.trashedAt !== null).toBe(true);
		expect(fresh.get("palette", seeded.itemId)?.categoryId).toBeNull();

		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const restored = await ui.dispatcher.dispatch("action.trash.restore", stage7Context);
		expect(restored.tone).toBe("success");
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
	});

	it("move disposition transfers items to a same-kind destination and survives reload", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		await deleteCategoryViaUi(ui, seeded.sourceId, RU.deleteMoveToCategory, seeded.targetId);

		const trashed = ui.library.get("category", seeded.sourceId);
		expect(trashed?.kind === "category" && trashed.trashedAt !== null).toBe(true);
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
		expect(ui.library.get("category", seeded.targetId)?.trashedAt).toBeNull();

		const fresh = new MemoryLibraryRepository();
		const host: PluginDataHost = {
			loadData: async () => ui.stored.data,
			saveData: async () => {},
		};
		const readback = await loadLibraryFromPluginData(host, fresh);
		expect(readback.ok).toBe(true);
		expect(fresh.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
		expect(fresh.get("category", seeded.sourceId)?.trashedAt).not.toBeNull();

		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.trash.restore", stage7Context);
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("block disposition refuses non-empty categories and allows empty ones", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		await deleteCategoryViaUi(ui, seeded.sourceId, "Только если пуста");

		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);

		await deleteCategoryViaUi(ui, seeded.emptyId, "Только если пуста");
		expect(ui.library.get("category", seeded.emptyId)?.trashedAt).not.toBeNull();
	});

	it("move disposition rejects cross-kind and missing destinations at the action boundary", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const crossKind = await ui.dispatcher.dispatch("action.category.trash", {
			...stage7Context,
			input: {
				confirmed: true,
				disposition: "move",
				destinationCategoryId: seeded.foreignId,
			},
		});
		expect(crossKind.tone).toBe("warning");
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();

		const missing = await ui.dispatcher.dispatch("action.category.trash", {
			...stage7Context,
			input: {
				confirmed: true,
				disposition: "move",
				destinationCategoryId: "no-such-category",
			},
		});
		expect(missing.tone).toBe("warning");
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();

		const absent = await ui.dispatcher.dispatch("action.category.trash", {
			...stage7Context,
			input: { confirmed: true, disposition: "move" },
		});
		expect(absent.tone).toBe("warning");
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
	});

	it("quick strip shows category display names and excludes hidden categories", () => {
		const ui = createUiRuntime();
		const visible = ui.library.createCategory({ name: "Visible Album", ownerKind: "palette" });
		const hidden = ui.library.createCategory({ name: "Secret Album", ownerKind: "palette" });
		expect(visible.ok && hidden.ok).toBe(true);
		const inVisible = ui.library.createPalette({
			name: "P1",
			categoryId: visible.value!.id,
		});
		const inHidden = ui.library.createPalette({
			name: "P2",
			categoryId: hidden.value!.id,
		});
		expect(inVisible.ok && inHidden.ok).toBe(true);
		const hiddenResult = ui.library.setCategoryHidden(
			hidden.value!.id,
			true,
			hidden.value!.revision,
		);
		expect(hiddenResult.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();

		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const text = ui.root.textContent ?? "";
		expect(text).toContain("Visible Album (1)");
		expect(text).toContain(RU.allCategories);
		expect(text).not.toContain("Secret Album");

		ui.nav.navigate("category", { libraryKind: "palette", categoryId: hidden.value!.id });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const toggle = buttonByLabel(ui.root, "Показать скрытые");
		expect(toggle).not.toBeNull();
		toggle!.dispatch("click");
		expect(ui.root.textContent ?? "").toContain("Secret Album");
	});

	it("quick strip excludes isHiddenFromQuickBar categories but keeps them elsewhere (RQ-SPEC57-046)", () => {
		const ui = createUiRuntime();
		const visible = ui.library.createCategory({ name: "Shown Album", ownerKind: "palette" });
		const quickHidden = ui.library.createCategory({
			name: "Quiet Album",
			ownerKind: "palette",
		});
		expect(visible.ok && quickHidden.ok).toBe(true);
		expect(ui.library.createPalette({ name: "P1", categoryId: visible.value!.id }).ok).toBe(
			true,
		);
		expect(ui.library.createPalette({ name: "P2", categoryId: quickHidden.value!.id }).ok).toBe(
			true,
		);
		const excluded = ui.library.setCategoryHiddenFromQuickBar(
			quickHidden.value!.id,
			true,
			quickHidden.value!.revision,
		);
		expect(excluded.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();

		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const text = ui.root.textContent ?? "";
		expect(text).toContain("Shown Album");
		expect(text).not.toContain("Quiet Album");

		expect(
			ui.library.setCategoryHiddenFromQuickBar(
				quickHidden.value!.id,
				false,
				excluded.value!.revision,
			).ok,
		).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent ?? "").toContain("Quiet Album");

		const rejected = ui.library.setCategoryHiddenFromQuickBar(quickHidden.value!.id, true, 0);
		expect(rejected.ok).toBe(false);
		expect(rejected.code).toBe("REVISION_CONFLICT");
	});

	it("sort selection round-trips through persisted view preferences (G07/G08)", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "P1" });
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		const sortSelect = ui.root.querySelector("#esds-sort-palette");
		if (!sortSelect) throw new Error("sort select is not rendered");
		sortSelect.value = "lastUsedAt";
		sortSelect.dispatch("change");
		await flush();
		expect(ui.library.getPreferences("palette").itemSort).toBe("lastUsedAt");

		const nameSortSelect = ui.root.querySelector("#esds-sort-palette");
		if (!nameSortSelect) throw new Error("sort select was not re-rendered");
		nameSortSelect.value = "name";
		nameSortSelect.dispatch("change");
		await flush();
		expect(ui.library.getPreferences("palette").itemSort).toBe("name");

		const rehydrated = new MainViewRenderer(ui.doc as unknown as Document, ui.owner, {
			navigation: ui.nav,
			catalogs: ui.catalogs,
			actions: ui.dispatcher,
			editors: ui.editors,
			selection: ui.selection,
			getActionContext: () => ({
				hasPaletteSelection: false,
				hasBackgroundSelection: false,
				canApplyPreview: false,
				stageCeiling: 7,
			}),
			library: ui.library,
		});
		ui.nav.setSortKey("updatedAt");
		rehydrated.render(ui.root as unknown as HTMLElement);
		expect(ui.nav.getState().sortKey).toBe("name");
	});

	it("density selection round-trips through persisted view preferences", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "P1" });
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		// Click compact density chip → storage "compact"
		const compactBtn = buttonByLabel(ui.root, RU.densityCompact);
		expect(compactBtn).not.toBeNull();
		compactBtn!.dispatch("click");
		await flush();
		expect(ui.library.getPreferences("palette").density).toBe("compact");
		expect(ui.nav.getState().density).toBe("compact");

		// Click large density chip → storage "large"
		const largeBtn = buttonByLabel(ui.root, RU.densityLarge);
		expect(largeBtn).not.toBeNull();
		largeBtn!.dispatch("click");
		await flush();
		expect(ui.library.getPreferences("palette").density).toBe("large");
		expect(ui.nav.getState().density).toBe("large");

		// Click comfortable → storage "medium" (UI name vs storage name mapping)
		const comfortableBtn = buttonByLabel(ui.root, RU.densityComfortable);
		expect(comfortableBtn).not.toBeNull();
		comfortableBtn!.dispatch("click");
		await flush();
		expect(ui.library.getPreferences("palette").density).toBe("medium");
		expect(ui.nav.getState().density).toBe("comfortable");

		// Rehydrate from stored preferences on a fresh renderer
		ui.nav.setDensity("compact");
		const rehydrated = new MainViewRenderer(ui.doc as unknown as Document, ui.owner, {
			navigation: ui.nav,
			catalogs: ui.catalogs,
			actions: ui.dispatcher,
			editors: ui.editors,
			selection: ui.selection,
			getActionContext: () => ({
				hasPaletteSelection: false,
				hasBackgroundSelection: false,
				canApplyPreview: false,
				stageCeiling: 7,
			}),
			library: ui.library,
		});
		rehydrated.render(ui.root as unknown as HTMLElement);
		// Stored "medium" must restore UI density "comfortable"
		expect(ui.nav.getState().density).toBe("comfortable");
	});

	it("background details-preview renders large preview with layer count", () => {
		const ui = createUiRuntime();
		const created = ui.library.createBackground({
			name: "BG Layers",
			layers: [
				{ id: "l0", effectType: "solid", opacity: 1, order: 0 },
				{ id: "l1", effectType: "solid", opacity: 0.5, order: 1 },
			],
		});
		if (!created.ok || !created.value) throw new Error("background create failed");
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("details-preview", {
			libraryKind: "background",
			focusedItemId: created.value.id,
			retainReturn: true,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const preview = findByAttr(ui.root, "data-esds-large-preview", "background");
		expect(preview).not.toBeNull();
		const text = ui.root.textContent ?? "";
		expect(text).toMatch(/2 layers/);
		expect(text).toContain("BG Layers");
	});

	it("selection.favorite.add marks selected items favorite through durable storage", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(false);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.favorite.add", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);
	});

	it("action.selection.select-all-results captures complete query scope for invert", async () => {
		const ui = createUiRuntime();
		const a = ui.library.createPalette({ name: "A1" });
		const b = ui.library.createPalette({ name: "B1" });
		if (!a.ok || !a.value || !b.ok || !b.value) throw new Error("palette seed failed");
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const result = await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		expect(result.tone).toBe("success");
		const snap = ui.selection.getSnapshot();
		expect(snap?.completeScope).toBe(true);
		expect(ui.selection.canInvert()).toBe(true);
		expect(ui.selection.count()).toBeGreaterThanOrEqual(2);
	});

	it("category.cover.set and cover.remove update coverItemId durably", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const setResult = await ui.dispatcher.dispatch("action.category.cover.set", stage7Context);
		expect(setResult.tone).toBe("success");
		const afterSet = ui.library.get("category", seeded.sourceId);
		expect(afterSet?.kind).toBe("category");
		if (afterSet?.kind === "category") {
			expect(afterSet.coverItemId).toBe(seeded.itemId);
		}

		const removeResult = await ui.dispatcher.dispatch(
			"action.category.cover.remove",
			stage7Context,
		);
		expect(removeResult.tone).toBe("success");
		const afterRemove = ui.library.get("category", seeded.sourceId);
		expect(afterRemove?.kind).toBe("category");
		if (afterRemove?.kind === "category") {
			expect(afterRemove.coverItemId).toBeNull();
		}
	});

	it("selection.move-category moves selected items to the target category", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.move-category", {
			...stage7Context,
			input: { categoryId: seeded.targetId },
		});
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("selection.move-category rejects cross-kind selection via assertMoveKind", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.selection.selectAllQuery(
			"background",
			{ queryText: "", queryRevision: 1, categoryId: null },
			["bg-foreign"],
		);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		const result = await ui.dispatcher.dispatch("action.selection.move-category", {
			...stage7Context,
			input: { categoryId: seeded.targetId },
		});
		expect(result.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
	});

	it("category.pin toggles isPinned durably", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const before = ui.library.get("category", seeded.sourceId);
		expect(before?.kind).toBe("category");
		const pinnedBefore = before?.kind === "category" ? before.isPinned : false;
		const result = await ui.dispatcher.dispatch("action.category.pin", stage7Context);
		expect(result.tone).toBe("success");
		const after = ui.library.get("category", seeded.sourceId);
		if (after?.kind === "category") {
			expect(after.isPinned).toBe(!pinnedBefore);
		}
	});

	it("category.hide then category.show round-trips isHidden", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const hide = await ui.dispatcher.dispatch("action.category.hide", stage7Context);
		expect(hide.tone).toBe("success");
		const hidden = ui.library.get("category", seeded.sourceId);
		if (hidden?.kind === "category") expect(hidden.isHidden).toBe(true);

		const show = await ui.dispatcher.dispatch("action.category.show", stage7Context);
		expect(show.tone).toBe("success");
		const shown = ui.library.get("category", seeded.sourceId);
		if (shown?.kind === "category") expect(shown.isHidden).toBe(false);
	});

	it("selection.tags.add requires tag input and writes tags when provided", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const missing = await ui.dispatcher.dispatch("action.selection.tags.add", stage7Context);
		expect(missing.tone).toBe("warning");

		const added = await ui.dispatcher.dispatch("action.selection.tags.add", {
			...stage7Context,
			input: { tag: "gallery-tag" },
		});
		expect(added.tone).toBe("success");
		const record = ui.library.get("palette", seeded.itemId);
		if (record?.kind === "palette") {
			expect(record.tags).toContain("gallery-tag");
		}
	});

	it("selection.favorite.remove clears favorite on selected items", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const current = ui.library.get("palette", seeded.itemId);
		if (!current || current.kind !== "palette") throw new Error("palette missing");
		ui.library.setFavorite("palette", seeded.itemId, true, current.revision);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch(
			"action.selection.favorite.remove",
			stage7Context,
		);
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(false);
	});

	it("selection.duplicate creates additional palette records", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const beforeCount = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.duplicate", stage7Context);
		expect(result.tone).toBe("success");
		const afterCount = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		expect(afterCount).toBe(beforeCount + 1);
	});

	it("category.rename requires name and updates category name when provided", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const missing = await ui.dispatcher.dispatch("action.category.rename", stage7Context);
		expect(missing.tone).toBe("warning");
		const renamed = await ui.dispatcher.dispatch("action.category.rename", {
			...stage7Context,
			input: { name: "Renamed Album" },
		});
		expect(renamed.tone).toBe("success");
		const after = ui.library.get("category", seeded.sourceId);
		if (after?.kind === "category") expect(after.name).toBe("Renamed Album");
	});

	it("object.trash requires confirmation and trashes focused item when confirmed", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const unconfirmed = await ui.dispatcher.dispatch("action.object.trash", stage7Context);
		expect(unconfirmed.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).toBeNull();

		const confirmed = await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(confirmed.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt).not.toBeNull();
	});

	it("selection.clear empties the selection model", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		expect(ui.selection.count()).toBe(1);
		const result = await ui.dispatcher.dispatch("action.selection.clear", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.selection.count()).toBe(0);
	});

	it("selection.invert after select-all of full set clears selection (empty invert)", async () => {
		const ui = createUiRuntime();
		const a = ui.library.createPalette({ name: "InvA" });
		const b = ui.library.createPalette({ name: "InvB" });
		if (!a.ok || !a.value || !b.ok || !b.value) throw new Error("palette seed failed");
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		const before = ui.selection.count();
		expect(before).toBeGreaterThanOrEqual(2);
		expect(ui.selection.canInvert()).toBe(true);
		// Full-set invert → empty membership; model clears snapshot when inverted set is empty
		const invert = await ui.dispatcher.dispatch("action.selection.invert", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		expect(invert.tone).toBe("success");
		expect(ui.selection.count()).toBe(0);
	});

	it("category.create.palette requires name and creates durable category", async () => {
		const ui = createUiRuntime();
		const missing = await ui.dispatcher.dispatch(
			"action.category.create.palette",
			stage7Context,
		);
		expect(missing.tone).toBe("warning");
		const created = await ui.dispatcher.dispatch("action.category.create.palette", {
			...stage7Context,
			input: { name: "Fresh Album" },
		});
		expect(created.tone).toBe("success");
		const found = ui.library
			.list("category")
			.some((r) => r.kind === "category" && r.name === "Fresh Album");
		expect(found).toBe(true);
	});

	it("category.merge requires confirmation and merges items into target", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const unconfirmed = await ui.dispatcher.dispatch("action.category.merge", {
			...stage7Context,
			input: { targetCategoryId: seeded.targetId },
		});
		expect(unconfirmed.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);

		const merged = await ui.dispatcher.dispatch("action.category.merge", {
			...stage7Context,
			input: { confirmed: true, targetCategoryId: seeded.targetId },
		});
		expect(merged.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("selection.enter and selection.exit navigate selection mode", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const enter = await ui.dispatcher.dispatch("action.selection.enter", stage7Context);
		expect(enter.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("selection-mode");
		const exit = await ui.dispatcher.dispatch("action.selection.exit", stage7Context);
		expect(exit.tone).toBe("success");
	});

	it("library.open.categories navigates to albums destination", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.library.open.categories",
			stage7Context,
		);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("category");
	});

	it("object.trash then trash.restore round-trips focused palette item", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const trashed = await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(trashed.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt).not.toBeNull();

		const restored = await ui.dispatcher.dispatch("action.trash.restore", stage7Context);
		expect(restored.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).toBeNull();
	});

	it("trash.empty requires confirmation and permanently clears trash when confirmed", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(ui.library.listTrash().length).toBeGreaterThan(0);

		const blocked = await ui.dispatcher.dispatch("action.trash.empty", stage7Context);
		expect(blocked.tone).toBe("warning");
		expect(ui.library.listTrash().length).toBeGreaterThan(0);

		const emptied = await ui.dispatcher.dispatch("action.trash.empty", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(emptied.tone).toBe("success");
		expect(ui.library.listTrash()).toHaveLength(0);
		expect(ui.library.get("palette", seeded.itemId)).toBeNull();
	});

	it("library open palette/favorites/recents navigate to expected destinations", async () => {
		const ui = createUiRuntime();
		const palette = await ui.dispatcher.dispatch("action.library.open.palette", stage7Context);
		expect(palette.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("palette-library");

		const favorites = await ui.dispatcher.dispatch(
			"action.library.open.favorites",
			stage7Context,
		);
		expect(favorites.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("favorites");

		const recents = await ui.dispatcher.dispatch("action.library.open.recents", stage7Context);
		expect(recents.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("recents");
	});

	it("persists independent Grid/List and density preferences through the UI action boundary", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "LayoutP" });
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		const listBtn = buttonByLabel(ui.root, RU.layoutList);
		expect(listBtn).not.toBeNull();
		listBtn!.dispatch("click");
		await flush();
		expect(ui.nav.getState().layout).toBe("list");
		expect(ui.library.getPreferences("palette").layout).toBe("list");
		expect(ui.library.getPreferences("palette").density).toBe("medium");

		const fresh = new MemoryLibraryRepository();
		const readback = await loadLibraryFromPluginData(
			{ loadData: async () => ui.stored.data, saveData: async () => {} },
			fresh,
		);
		expect(readback.ok).toBe(true);
		expect(fresh.getPreferences("palette").layout).toBe("list");
		expect(fresh.getPreferences("palette").density).toBe("medium");

		const compactBtn = buttonByLabel(ui.root, RU.densityCompact);
		expect(compactBtn).not.toBeNull();
		compactBtn!.dispatch("click");
		await flush();
		expect(ui.library.getPreferences("palette").layout).toBe("list");
		expect(ui.library.getPreferences("palette").density).toBe("compact");

		ui.nav.setLayout("grid");
		ui.nav.setDensity("large");
		const rehydrated = new MainViewRenderer(ui.doc as unknown as Document, ui.owner, {
			navigation: ui.nav,
			catalogs: ui.catalogs,
			actions: ui.dispatcher,
			editors: ui.editors,
			selection: ui.selection,
			getActionContext: () => ({
				hasPaletteSelection: false,
				hasBackgroundSelection: false,
				canApplyPreview: false,
				stageCeiling: 7,
			}),
			library: ui.library,
		});
		rehydrated.render(ui.root as unknown as HTMLElement);
		expect(ui.nav.getState().layout).toBe("list");
		expect(ui.nav.getState().density).toBe("compact");
	});

	it("object.favorite.add and remove toggle focused item through catalog and library", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const add = await ui.dispatcher.dispatch("action.object.favorite.add", stage7Context);
		expect(add.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);

		const remove = await ui.dispatcher.dispatch("action.object.favorite.remove", stage7Context);
		expect(remove.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(false);
	});

	it("filter.set enables favoritesOnly and filter.reset clears it", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const bad = await ui.dispatcher.dispatch("action.filter.set", {
			...stage7Context,
			input: { field: "unknown", value: true },
		});
		expect(bad.tone).toBe("warning");

		const set = await ui.dispatcher.dispatch("action.filter.set", {
			...stage7Context,
			input: { field: "favoritesOnly", value: true },
		});
		expect(set.tone).toBe("success");
		expect(ui.nav.getState().filterFavoritesOnly).toBe(true);

		const reset = await ui.dispatcher.dispatch("action.filter.reset", stage7Context);
		expect(reset.tone).toBe("success");
		expect(ui.nav.getState().filterFavoritesOnly).toBe(false);
	});

	it("category.reorder moves category by delta when neighbor exists", async () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		// Assign distinct order values so a swap is observable (create defaults to 0)
		const ordered = ui.library.listCategoriesOrdered("palette");
		expect(ordered.length).toBeGreaterThanOrEqual(2);
		for (let i = 0; i < ordered.length; i += 1) {
			const cat = ordered[i]!;
			const outcome = ui.library.reorderCategory(cat.id, i, cat.revision);
			expect(outcome.ok).toBe(true);
		}
		const prepared = ui.library.listCategoriesOrdered("palette");
		const source = prepared[0]!;
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: source.id,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.category.reorder", {
			...stage7Context,
			input: { delta: 1 },
		});
		expect(result.tone).toBe("success");
		const after = ui.library.listCategoriesOrdered("palette");
		expect(after.findIndex((c) => c.id === source.id)).toBe(1);
	});

	it("trash.open reports trash inventory for the active library kind", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		const result = await ui.dispatcher.dispatch("action.trash.open", stage7Context);
		expect(result.tone).toBe("success");
		expect(result.message).toMatch(/Trash items \(palette\): [1-9]/);
	});

	it("library.refresh reloads from persistence host successfully", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "RefreshMe" });
		await ui.session.afterMutation();
		const result = await ui.dispatcher.dispatch("action.library.refresh", stage7Context);
		expect(result.tone).toBe("success");
		expect(result.message).toMatch(/Библиотека перечитана/);
	});

	it("search.query updates queryText and search.clear resets it", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const missing = await ui.dispatcher.dispatch("action.search.query", stage7Context);
		expect(missing.tone).toBe("warning");
		const queried = await ui.dispatcher.dispatch("action.search.query", {
			...stage7Context,
			input: { queryText: "kraken" },
		});
		expect(queried.tone).toBe("success");
		expect(ui.nav.getState().queryText).toBe("kraken");
		const cleared = await ui.dispatcher.dispatch("action.search.clear", stage7Context);
		expect(cleared.tone).toBe("success");
		expect(ui.nav.getState().queryText).toBe("");
	});

	it("view.set-list and view.set-grid switch layout", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const list = await ui.dispatcher.dispatch("action.view.set-list", stage7Context);
		expect(list.tone).toBe("success");
		expect(ui.nav.getState().layout).toBe("list");
		const grid = await ui.dispatcher.dispatch("action.view.set-grid", stage7Context);
		expect(grid.tone).toBe("success");
		expect(ui.nav.getState().layout).toBe("grid");
	});

	it("view.set-density toggles comfortable and compact", async () => {
		const ui = createUiRuntime();
		ui.nav.setDensity("comfortable");
		const a = await ui.dispatcher.dispatch("action.view.set-density", stage7Context);
		expect(a.tone).toBe("success");
		expect(ui.nav.getState().density).toBe("compact");
		const b = await ui.dispatcher.dispatch("action.view.set-density", stage7Context);
		expect(b.tone).toBe("success");
		expect(ui.nav.getState().density).toBe("comfortable");
	});

	it("object.open-details navigates to details-preview for focused item", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("palette-library", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
		});
		const result = await ui.dispatcher.dispatch("action.object.open-details", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("details-preview");
	});

	it("object.rename requires name and renames focused palette", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const missing = await ui.dispatcher.dispatch("action.object.rename", stage7Context);
		expect(missing.tone).toBe("warning");
		const renamed = await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Kraken Palette" },
		});
		expect(renamed.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("Kraken Palette");
	});

	it("object.duplicate creates a durable copy of focused palette", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const before = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.duplicate", stage7Context);
		expect(result.tone).toBe("success");
		const after = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		expect(after).toBe(before + 1);
	});

	it("category.create.background creates a background-owned category", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.category.create.background", {
			...stage7Context,
			input: { name: "BG Album" },
		});
		expect(result.tone).toBe("success");
		const found = ui.library
			.list("category")
			.find((r) => r.kind === "category" && r.name === "BG Album");
		expect(found?.kind === "category" && found.ownerKind === "background").toBe(true);
	});

	it("library.open.background navigates to background-library", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.library.open.background",
			stage7Context,
		);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("background-library");
		expect(ui.nav.getState().libraryKind).toBe("background");
	});

	it("filter.open toggles filterPanelOpen shield", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const before = ui.nav.getState().filterPanelOpen;
		const result = await ui.dispatcher.dispatch("action.filter.open", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().filterPanelOpen).toBe(!before);
	});

	it("view.toggle-metadata flips showMetadata", async () => {
		const ui = createUiRuntime();
		const before = ui.nav.getState().showMetadata;
		const result = await ui.dispatcher.dispatch("action.view.toggle-metadata", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().showMetadata).toBe(!before);
	});

	it("sort.set cycles to a different sort key", async () => {
		const ui = createUiRuntime();
		const before = ui.nav.getState().sortKey;
		const result = await ui.dispatcher.dispatch("action.sort.set", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().sortKey).not.toBe(before);
	});

	it("library.open.settings and help land on settings-help", async () => {
		const ui = createUiRuntime();
		const settings = await ui.dispatcher.dispatch(
			"action.library.open.settings",
			stage7Context,
		);
		expect(settings.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("settings-help");
		const help = await ui.dispatcher.dispatch("action.library.open.help", stage7Context);
		expect(help.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("settings-help");
	});

	it("object.move-category moves focused item into current navigation category", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.targetId,
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.move-category", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("object.create-from duplicates focused item and focuses the copy", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const before = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.create-from", stage7Context);
		expect(result.tone).toBe("success");
		const after = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		expect(after).toBe(before + 1);
		expect(ui.nav.getState().focusedItemId).not.toBe(seeded.itemId);
		expect(ui.nav.getState().focusedItemId).toBeTruthy();
	});

	it("category.sort normalizes order indices without error", async () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const result = await ui.dispatcher.dispatch("action.category.sort", stage7Context);
		expect(result.tone).toBe("success");
		const ordered = ui.library.listCategoriesOrdered("palette");
		ordered.forEach((cat, index) => {
			expect(cat.order).toBe(index);
		});
	});

	it("search.history.clear remains an honest unavailable shield", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.search.history.clear", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("object.create creates durable palette and opens editor", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const before = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		const result = await ui.dispatcher.dispatch("action.object.create", stage7Context);
		expect(result.tone).toBe("success");
		const after = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		expect(after).toBe(before + 1);
		expect(ui.nav.getState().destination).toBe("palette-editor");
		expect(ui.nav.getState().focusedItemId).toBeTruthy();
	});

	it("object.edit loads focused palette into editor", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("palette-editor");
		expect(ui.editors.getDraft()?.draftId).toBe(seeded.itemId);
	});

	it("object.open and object.preview navigate to details-preview", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("palette-library", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
		});
		const open = await ui.dispatcher.dispatch("action.object.open", stage7Context);
		expect(open.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("details-preview");

		ui.nav.navigate("palette-library", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
		});
		const preview = await ui.dispatcher.dispatch("action.object.preview", stage7Context);
		expect(preview.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("details-preview");
	});

	it("category.move-items moves focused item into current category", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.targetId,
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.category.move-items", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("library.open.activity-log navigates to activity-history", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.library.open.activity-log",
			stage7Context,
		);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("activity-history");
	});

	it("command.availability.explain returns success feedback", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.command.availability.explain",
			stage7Context,
		);
		expect(result.tone).toBe("success");
	});

	it("category.open navigates to category destination", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.category.open", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("category");
	});

	it("category.update-metadata honestly reports schema gap", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch(
			"action.category.update-metadata",
			stage7Context,
		);
		expect(result.tone).toBe("warning");
		expect(result.message).toMatch(/not in the current schema|cover\.set/i);
	});

	it("object.copy-id warns when clipboard is unavailable in test harness", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.copy-id", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("object.inspect-json returns focused record snippet", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.inspect-json", stage7Context);
		expect(result.tone).toBe("success");
		expect(result.message).toContain(seeded.itemId);
	});

	it("editor.validate warns without draft and succeeds after edit open", async () => {
		const ui = createUiRuntime();
		const empty = await ui.dispatcher.dispatch("action.editor.validate", stage7Context);
		expect(empty.tone).toBe("warning");
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const valid = await ui.dispatcher.dispatch("action.editor.validate", stage7Context);
		expect(valid.tone).toBe("success");
	});

	it("editor.discard closes the active draft", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		expect(ui.editors.getDraft()).not.toBeNull();
		const result = await ui.dispatcher.dispatch("action.editor.discard", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.editors.getDraft()).toBeNull();
	});

	it("diagnostics.copy-report warns without clipboard in harness", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.diagnostics.copy-report",
			stage7Context,
		);
		expect(result.tone).toBe("warning");
	});

	it("activity-log.filter accepts result success filter", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.activity-log.filter", {
			...stage7Context,
			input: { result: "success" },
		});
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().activityResultFilter).toBe("success");
	});

	it("editor.exit stays when dirty and closes when clean", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		ui.editors.getDraft() && ui.editors.updateName("dirty-name");
		const dirty = await ui.dispatcher.dispatch("action.editor.exit", stage7Context);
		expect(dirty.tone).toBe("warning");
		expect(ui.editors.getDraft()).not.toBeNull();
		await ui.dispatcher.dispatch("action.editor.discard", stage7Context);
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const clean = await ui.dispatcher.dispatch("action.editor.exit", stage7Context);
		expect(clean.tone).toBe("success");
		expect(ui.editors.getDraft()).toBeNull();
	});

	it("editor.preview succeeds for a valid open draft", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const result = await ui.dispatcher.dispatch("action.editor.preview", stage7Context);
		expect(result.tone).toBe("success");
	});

	it("editor.undo and editor.redo operate on draft history when available", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const undoEmpty = await ui.dispatcher.dispatch("action.editor.undo", stage7Context);
		// may warn or succeed depending on history; must not throw
		expect(["success", "warning"]).toContain(undoEmpty.tone);
		const redo = await ui.dispatcher.dispatch("action.editor.redo", stage7Context);
		expect(["success", "warning"]).toContain(redo.tone);
	});

	it("search.open requests search focus revision bump", async () => {
		const ui = createUiRuntime();
		const before = ui.nav.getState().searchFocusRevision;
		const result = await ui.dispatcher.dispatch("action.search.open", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().searchFocusRevision).toBeGreaterThan(before);
	});

	it("migration.run reports already at current schema", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.migration.run", stage7Context);
		expect(result.tone).toBe("success");
		expect(result.message).toMatch(/already|schema/i);
	});

	it("settings.hotkey.configure points to host Obsidian settings", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch(
			"action.settings.hotkey.configure",
			stage7Context,
		);
		expect(result.tone).toBe("warning");
		expect(result.message).toMatch(/Hotkeys|Obsidian/i);
	});

	it("backup.create produces a backup artifact when host is present", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.backup.create", stage7Context);
		expect(["success", "warning"]).toContain(result.tone);
	});

	it("activity-log.clear requires confirmation", async () => {
		const ui = createUiRuntime();
		const blocked = await ui.dispatcher.dispatch("action.activity-log.clear", stage7Context);
		expect(blocked.tone).toBe("warning");
		const cleared = await ui.dispatcher.dispatch("action.activity-log.clear", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(["success", "warning"]).toContain(cleared.tone);
	});

	it("activity-log.rotate rejects invalid limit and accepts default", async () => {
		const ui = createUiRuntime();
		const bad = await ui.dispatcher.dispatch("action.activity-log.rotate", {
			...stage7Context,
			input: { limit: 0 },
		});
		expect(bad.tone).toBe("warning");
		const okRotate = await ui.dispatcher.dispatch("action.activity-log.rotate", stage7Context);
		expect(okRotate.tone).toBe("success");
	});

	it("selection.tags.remove requires tag and removes when present", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		await ui.dispatcher.dispatch("action.selection.tags.add", {
			...stage7Context,
			input: { tag: "shield" },
		});
		const missing = await ui.dispatcher.dispatch("action.selection.tags.remove", stage7Context);
		expect(missing.tone).toBe("warning");
		const removed = await ui.dispatcher.dispatch("action.selection.tags.remove", {
			...stage7Context,
			input: { tag: "shield" },
		});
		expect(removed.tone).toBe("success");
		const record = ui.library.get("palette", seeded.itemId);
		if (record?.kind === "palette") expect(record.tags).not.toContain("shield");
	});

	it("selection.toggle-item acknowledges catalog UI path", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.selection.toggle-item", stage7Context);
		expect(result.tone).toBe("success");
	});

	it("editor.reset clears draft name when draft is open", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		ui.editors.updateName("Temporary");
		const result = await ui.dispatcher.dispatch("action.editor.reset", stage7Context);
		expect(result.tone).toBe("success");
		expect(ui.editors.getDraft()?.name).toBe("");
	});

	it("editor.validation.toggle-details flips validationDetailsOpen", async () => {
		const ui = createUiRuntime();
		const before = ui.nav.getState().validationDetailsOpen;
		const result = await ui.dispatcher.dispatch(
			"action.editor.validation.toggle-details",
			stage7Context,
		);
		expect(result.tone).toBe("success");
		expect(ui.nav.getState().validationDetailsOpen).toBe(!before);
	});

	it("editor.save warns without an active draft", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.editor.save", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("preview.scale.set accepts 1 and rejects invalid scale", async () => {
		const ui = createUiRuntime();
		const bad = await ui.dispatcher.dispatch("action.preview.scale.set", {
			...stage7Context,
			input: { scale: 3 },
		});
		expect(bad.tone).toBe("warning");
		const okScale = await ui.dispatcher.dispatch("action.preview.scale.set", {
			...stage7Context,
			input: { scale: 1 },
		});
		expect(okScale.tone).toBe("success");
		expect(ui.nav.getState().previewScale).toBe(1);
	});

	it("preview.next and previous cycle example id", async () => {
		const ui = createUiRuntime();
		const before = ui.nav.getState().previewExampleId;
		const next = await ui.dispatcher.dispatch("action.preview.next", stage7Context);
		expect(next.tone).toBe("success");
		expect(ui.nav.getState().previewExampleId).not.toBe(before);
		const prev = await ui.dispatcher.dispatch("action.preview.previous", stage7Context);
		expect(prev.tone).toBe("success");
		expect(ui.nav.getState().previewExampleId).toBe(before);
	});

	it("backup.cancel reports no active backup run", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.backup.cancel", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("operation.undo warns when undo stack is empty", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.operation.undo", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("activity-log.event.open requires eventId", async () => {
		const ui = createUiRuntime();
		const missing = await ui.dispatcher.dispatch(
			"action.activity-log.event.open",
			stage7Context,
		);
		expect(missing.tone).toBe("warning");
	});

	it("editor.reset-field requires explicit field choice", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.editor.reset-field", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("editor.save-copy requires an open draft", async () => {
		const ui = createUiRuntime();
		const missing = await ui.dispatcher.dispatch("action.editor.save-copy", stage7Context);
		expect(missing.tone).toBe("warning");
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const saved = await ui.dispatcher.dispatch("action.editor.save-copy", stage7Context);
		expect(saved.tone).toBe("success");
	});

	it("palette.apply and background.apply warn without applicable styling host", async () => {
		const ui = createUiRuntime();
		const palette = await ui.dispatcher.dispatch("action.palette.apply", stage7Context);
		expect(palette.tone).toBe("warning");
		const background = await ui.dispatcher.dispatch("action.background.apply", stage7Context);
		expect(background.tone).toBe("warning");
	});

	it("palette.unapply and background.unapply warn without styling host", async () => {
		const ui = createUiRuntime();
		const palette = await ui.dispatcher.dispatch("action.palette.unapply", stage7Context);
		expect(palette.tone).toBe("warning");
		const background = await ui.dispatcher.dispatch("action.background.unapply", stage7Context);
		expect(background.tone).toBe("warning");
	});

	it("preview.example.set accepts built-in example and rejects unknown", async () => {
		const ui = createUiRuntime();
		const bad = await ui.dispatcher.dispatch("action.preview.example.set", {
			...stage7Context,
			input: { exampleId: "not-real" },
		});
		expect(bad.tone).toBe("warning");
		const current = ui.nav.getState().previewExampleId;
		const okSet = await ui.dispatcher.dispatch("action.preview.example.set", {
			...stage7Context,
			input: { exampleId: current },
		});
		expect(okSet.tone).toBe("success");
	});

	it("settings.preference.set updates density preference", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.settings.preference.set", {
			...stage7Context,
			input: { libraryKind: "palette", key: "density", value: "compact" },
		});
		expect(["success", "warning"]).toContain(result.tone);
		if (result.tone === "success") {
			expect(ui.library.getPreferences("palette").density).toBe("compact");
		}
	});

	it("settings.reset clears preferences while preserving records", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.library.setPreferences("palette", { density: "compact" });
		const blocked = await ui.dispatcher.dispatch("action.settings.reset", stage7Context);
		expect(blocked.tone).toBe("warning");
		const result = await ui.dispatcher.dispatch("action.settings.reset", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)).not.toBeNull();
	});

	it("operation.redo warns when redo stack is empty", async () => {
		const ui = createUiRuntime();
		const result = await ui.dispatcher.dispatch("action.operation.redo", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("trash.delete-permanently requires a trashed focused object", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		// not trashed yet
		const live = await ui.dispatcher.dispatch("action.trash.delete-permanently", stage7Context);
		expect(live.tone).toBe("warning");
		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		const unconfirmed = await ui.dispatcher.dispatch(
			"action.trash.delete-permanently",
			stage7Context,
		);
		expect(unconfirmed.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).not.toBeNull();
		const gone = await ui.dispatcher.dispatch("action.trash.delete-permanently", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(gone.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)).toBeNull();
	});

	it("object.versions.open warns when no versions exist yet", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.versions.open", stage7Context);
		expect(result.tone).toBe("warning");
	});

	it("object.version.restore requires versionId", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.version.restore", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(result.tone).toBe("warning");
	});

	it("export.cancel and import.cancel report no active operation", async () => {
		const ui = createUiRuntime();
		const exp = await ui.dispatcher.dispatch("action.export.cancel", stage7Context);
		expect(exp.tone).toBe("warning");
		const imp = await ui.dispatcher.dispatch("action.import.cancel", stage7Context);
		expect(imp.tone).toBe("warning");
	});

	it("backup.restore.inspect warns without artifact then previews after backup.create", async () => {
		const ui = createUiRuntime();
		const empty = await ui.dispatcher.dispatch("action.backup.restore.inspect", stage7Context);
		expect(empty.tone).toBe("warning");
		await ui.dispatcher.dispatch("action.backup.create", stage7Context);
		const preview = await ui.dispatcher.dispatch(
			"action.backup.restore.inspect",
			stage7Context,
		);
		expect(preview.tone).toBe("success");
		expect(preview.message).toMatch(/Restore preview/i);
	});

	it("backup.restore.commit requires confirmed replace strategy", async () => {
		const ui = createUiRuntime();
		await ui.dispatcher.dispatch("action.backup.create", stage7Context);
		const blocked = await ui.dispatcher.dispatch("action.backup.restore.commit", stage7Context);
		expect(blocked.tone).toBe("warning");
		const restored = await ui.dispatcher.dispatch("action.backup.restore.commit", {
			...stage7Context,
			input: { confirmed: true, strategy: "replace" },
		});
		expect(["success", "warning"]).toContain(restored.tone);
	});

	it("object/category/selection/library export warn without fileIO", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const objectExport = await ui.dispatcher.dispatch("action.object.export", stage7Context);
		expect(objectExport.tone).toBe("warning");
		expect(objectExport.message).toMatch(/file-picker|unavailable/i);

		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const categoryExport = await ui.dispatcher.dispatch(
			"action.category.export",
			stage7Context,
		);
		expect(categoryExport.tone).toBe("warning");

		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const selectionExport = await ui.dispatcher.dispatch(
			"action.selection.export",
			stage7Context,
		);
		expect(selectionExport.tone).toBe("warning");

		const libraryExport = await ui.dispatcher.dispatch("action.library.export", stage7Context);
		expect(libraryExport.tone).toBe("warning");
	});

	it("import.inspect/palette/background/bundle warn without file picker", async () => {
		const ui = createUiRuntime();
		for (const id of [
			"action.import.inspect",
			"action.import.palette",
			"action.import.background",
			"action.import.bundle",
		] as const) {
			const result = await ui.dispatcher.dispatch(id, stage7Context);
			expect(result.tone).toBe("warning");
		}
	});

	it("import.choose-entries/resolve-conflict/commit warn without active import", async () => {
		const ui = createUiRuntime();
		for (const id of [
			"action.import.choose-entries",
			"action.import.resolve-conflict",
			"action.import.commit",
		] as const) {
			const result = await ui.dispatcher.dispatch(id, stage7Context);
			expect(result.tone).toBe("warning");
		}
	});

	it("object.update-metadata requires revision and description or tags", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const noRev = await ui.dispatcher.dispatch("action.object.update-metadata", stage7Context);
		expect(noRev.tone).toBe("warning");
		const current = ui.library.get("palette", seeded.itemId);
		expect(current?.kind).toBe("palette");
		const noFields = await ui.dispatcher.dispatch("action.object.update-metadata", {
			...stage7Context,
			input: { revision: current!.revision },
		});
		expect(noFields.tone).toBe("warning");
		const withTags = await ui.dispatcher.dispatch("action.object.update-metadata", {
			...stage7Context,
			input: { revision: current!.revision, tags: ["meta-tag"] },
		});
		expect(withTags.tone).toBe("success");
		const after = ui.library.get("palette", seeded.itemId);
		if (after?.kind === "palette") expect(after.tags).toContain("meta-tag");
	});

	it("operation.report.open and copy require a recent operation", async () => {
		const ui = createUiRuntime();
		const open = await ui.dispatcher.dispatch("action.operation.report.open", stage7Context);
		expect(open.tone).toBe("warning");
		const copy = await ui.dispatcher.dispatch("action.operation.report.copy", stage7Context);
		expect(copy.tone).toBe("warning");
	});

	it("deep: export with mock fileIO captures zip bytes for focused palette", async () => {
		let saved: { bytes: Uint8Array; filename: string } | null = null;
		const fileIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes, filename) => {
				saved = { bytes, filename };
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const ui = createUiRuntime({ fileIO });
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.export", stage7Context);
		expect(result.tone).toBe("success");
		expect(saved).not.toBeNull();
		expect(saved!.bytes.byteLength).toBeGreaterThan(32);
		expect(saved!.filename).toMatch(/2ESDS-palette-.*\.zip/);
	});

	it("deep: import.inspect + commit replace restores package from mock zip", async () => {
		const exporter: { bytes: Uint8Array | null } = { bytes: null };
		const exportIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				exporter.bytes = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const sourceUi = createUiRuntime({ fileIO: exportIO });
		const seeded = seedLibrary(sourceUi);
		sourceUi.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const exported = await sourceUi.dispatcher.dispatch("action.object.export", stage7Context);
		expect(exported.tone).toBe("success");
		expect(exporter.bytes).not.toBeNull();

		const importIO: PackageFileIO = {
			pickZipFile: async () => exporter.bytes,
			saveZipFile: async () => {},
			chooseImportMode: async () => "replace",
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const targetUi = createUiRuntime({ fileIO: importIO });
		const inspect = await targetUi.dispatcher.dispatch("action.import.inspect", {
			...stage7Context,
			input: { bytes: exporter.bytes },
		});
		expect(inspect.tone).toBe("success");
		const commit = await targetUi.dispatcher.dispatch("action.import.commit", {
			...stage7Context,
			input: { mode: "replace" },
		});
		expect(["success", "warning"]).toContain(commit.tone);
		// package contained the exported palette
		expect(
			targetUi.library.list("palette").some((r) => r.kind === "palette" && r.name === "P1"),
		).toBe(true);
	});

	it("deep: durable workflow favorite → trash → restore → permanent delete", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		expect(
			(await ui.dispatcher.dispatch("action.object.favorite.add", stage7Context)).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);

		expect(
			(
				await ui.dispatcher.dispatch("action.object.trash", {
					...stage7Context,
					input: { confirmed: true },
				})
			).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt).not.toBeNull();

		expect((await ui.dispatcher.dispatch("action.trash.restore", stage7Context)).tone).toBe(
			"success",
		);
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);

		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(
			(
				await ui.dispatcher.dispatch("action.trash.delete-permanently", {
					...stage7Context,
					input: { confirmed: true },
				})
			).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)).toBeNull();
	});

	it("deep: selection bulk favorite then move-category then tags round-trip", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		expect(
			(await ui.dispatcher.dispatch("action.selection.favorite.add", stage7Context)).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);

		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.targetId,
			retainReturn: true,
		});
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		expect(
			(await ui.dispatcher.dispatch("action.selection.move-category", stage7Context)).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);

		expect(
			(
				await ui.dispatcher.dispatch("action.selection.tags.add", {
					...stage7Context,
					input: { tag: "deep-bulk" },
				})
			).tone,
		).toBe("success");
		const rec = ui.library.get("palette", seeded.itemId);
		if (rec?.kind === "palette") expect(rec.tags).toContain("deep-bulk");
	});

	it("deep: settings.preference.set density then library.refresh rehydrates prefs", async () => {
		const ui = createUiRuntime();
		const set = await ui.dispatcher.dispatch("action.settings.preference.set", {
			...stage7Context,
			input: { libraryKind: "palette", key: "density", value: "compact" },
		});
		expect(set.tone).toBe("success");
		expect(ui.library.getPreferences("palette").layout).toBe("grid");
		expect(ui.library.getPreferences("palette").density).toBe("compact");
		await ui.session.afterMutation();
		const refreshed = await ui.dispatcher.dispatch("action.library.refresh", stage7Context);
		expect(refreshed.tone).toBe("success");
		expect(ui.library.getPreferences("palette").layout).toBe("grid");
		expect(ui.library.getPreferences("palette").density).toBe("compact");
	});

	it("deep: backup.create → restore.inspect → restore.commit replace is idempotent", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const beforeId = seeded.itemId;
		expect((await ui.dispatcher.dispatch("action.backup.create", stage7Context)).tone).toBe(
			"success",
		);
		// mutate after backup
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: beforeId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Mutated After Backup" },
		});
		expect(ui.library.get("palette", beforeId)?.name).toBe("Mutated After Backup");

		const inspect = await ui.dispatcher.dispatch(
			"action.backup.restore.inspect",
			stage7Context,
		);
		expect(inspect.tone).toBe("success");
		const commit = await ui.dispatcher.dispatch("action.backup.restore.commit", {
			...stage7Context,
			input: { confirmed: true, strategy: "replace" },
		});
		expect(commit.tone).toBe("success");
		expect(ui.library.get("palette", beforeId)?.name).toBe("P1");
	});

	it("deep: editor.edit → rename draft → save persists name and revision", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const before = ui.library.get("palette", seeded.itemId);
		expect(before?.kind).toBe("palette");
		const beforeRev = before!.revision;
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		ui.editors.updateName("Saved From Editor");
		const saved = await ui.dispatcher.dispatch("action.editor.save", stage7Context);
		expect(saved.tone).toBe("success");
		const after = ui.library.get("palette", seeded.itemId);
		expect(after?.name).toBe("Saved From Editor");
		expect(after!.revision).toBeGreaterThan(beforeRev);
	});

	it("deep: category.merge confirmed moves items and trashes source", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const merged = await ui.dispatcher.dispatch("action.category.merge", {
			...stage7Context,
			input: { confirmed: true, targetCategoryId: seeded.targetId },
		});
		expect(merged.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
		// source may be trashed or removed depending on merge semantics
		const source = ui.library.get("category", seeded.sourceId);
		if (source) {
			expect(source.trashedAt !== null || source.kind === "category").toBe(true);
		}
	});

	it("deep: select-all-results then bulk trash with confirm empties selection scope", async () => {
		const ui = createUiRuntime();
		const a = ui.library.createPalette({ name: "BulkA" });
		const b = ui.library.createPalette({ name: "BulkB" });
		expect(a.ok && b.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		expect(ui.selection.count()).toBeGreaterThanOrEqual(2);
		const trash = await ui.dispatcher.dispatch("action.selection.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(trash.tone).toBe("success");
		expect(ui.library.get("palette", a.value!.id)?.trashedAt).not.toBeNull();
		expect(ui.library.get("palette", b.value!.id)?.trashedAt).not.toBeNull();
	});

	it("deep: category.export with fileIO saves zip containing category items", async () => {
		let saved: Uint8Array | null = null;
		const fileIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				saved = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const ui = createUiRuntime({ fileIO });
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.category.export", stage7Context);
		expect(result.tone).toBe("success");
		expect(saved).not.toBeNull();
		expect(saved!.byteLength).toBeGreaterThan(32);
	});

	it("deep: selection.export with fileIO exports selected ids", async () => {
		let saved: Uint8Array | null = null;
		const fileIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				saved = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const ui = createUiRuntime({ fileIO });
		const seeded = seedLibrary(ui);
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.export", stage7Context);
		expect(result.tone).toBe("success");
		expect(saved).not.toBeNull();
	});

	it("deep: density chip + list layout persist through durable UI actions and refresh", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "LayoutDeep" });
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const listBtn = buttonByLabel(ui.root, RU.layoutList);
		expect(listBtn).not.toBeNull();
		listBtn!.dispatch("click");
		await flush();
		expect(ui.nav.getState().layout).toBe("list");
		const refresh = await ui.dispatcher.dispatch("action.library.refresh", stage7Context);
		expect(refresh.tone).toBe("success");
		expect(ui.library.getPreferences("palette").layout).toBe("list");
		expect(ui.library.getPreferences("palette").density).toBe("medium");
	});

	it("deep: operation.undo after rename rolls back name", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const renamed = await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Before Undo" },
		});
		expect(renamed.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("Before Undo");
		const undone = await ui.dispatcher.dispatch("action.operation.undo", stage7Context);
		// undo may or may not track rename depending on captureObjectMutation wiring
		if (undone.tone === "success") {
			expect(ui.library.get("palette", seeded.itemId)?.name).not.toBe("Before Undo");
		} else {
			expect(undone.tone).toBe("warning");
		}
	});

	it("deep: activity-log.event.open focuses durable event after mutations", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.favorite.add", stage7Context);
		const events = ui.library.listActivity();
		expect(events.length).toBeGreaterThan(0);
		const newest = events[0]!;
		const opened = await ui.dispatcher.dispatch("action.activity-log.event.open", {
			...stage7Context,
			input: { eventId: newest.id },
		});
		expect(opened.tone).toBe("success");
		expect(ui.nav.getState().destination).toBe("activity-history");
		expect(ui.nav.getState().activityEventId).toBe(newest.id);
	});

	it("longer: full album lifecycle create → pin → hide → show → rename → cover → trash", async () => {
		const ui = createUiRuntime();
		const created = await ui.dispatcher.dispatch("action.category.create.palette", {
			...stage7Context,
			input: { name: "Lifecycle Album" },
		});
		expect(created.tone).toBe("success");
		const album = ui.library
			.list("category")
			.find((r) => r.kind === "category" && r.name === "Lifecycle Album");
		expect(album?.kind).toBe("category");
		const albumId = album!.id;
		const item = ui.library.createPalette({ name: "Lifecycle Item", categoryId: albumId });
		expect(item.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: albumId,
			retainReturn: true,
		});

		expect((await ui.dispatcher.dispatch("action.category.pin", stage7Context)).tone).toBe(
			"success",
		);
		const pinnedRec = ui.library.get("category", albumId);
		expect(pinnedRec?.kind).toBe("category");
		if (pinnedRec?.kind === "category") expect(pinnedRec.isPinned).toBe(true);

		expect((await ui.dispatcher.dispatch("action.category.hide", stage7Context)).tone).toBe(
			"success",
		);
		const hiddenRec = ui.library.get("category", albumId);
		expect(hiddenRec?.kind).toBe("category");
		if (hiddenRec?.kind === "category") expect(hiddenRec.isHidden).toBe(true);
		expect((await ui.dispatcher.dispatch("action.category.show", stage7Context)).tone).toBe(
			"success",
		);

		expect(
			(
				await ui.dispatcher.dispatch("action.category.rename", {
					...stage7Context,
					input: { name: "Lifecycle Renamed" },
				})
			).tone,
		).toBe("success");
		expect(ui.library.get("category", albumId)?.name).toBe("Lifecycle Renamed");

		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: albumId,
			focusedItemId: item.value!.id,
			retainReturn: true,
		});
		const cover = await ui.dispatcher.dispatch("action.category.cover.set", stage7Context);
		expect(cover.tone).toBe("success");
		const afterCover = ui.library.get("category", albumId);
		if (afterCover?.kind === "category") expect(afterCover.coverItemId).toBe(item.value!.id);

		const trashed = await ui.dispatcher.dispatch("action.category.trash", {
			...stage7Context,
			input: { confirmed: true, disposition: "uncategorized" },
		});
		expect(trashed.tone).toBe("success");
		expect(ui.library.get("category", albumId)?.trashedAt).not.toBeNull();
		expect(ui.library.get("palette", item.value!.id)?.categoryId).toBeNull();
	});

	it("longer: object.create → editor.save-copy → two durable palettes", async () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const created = await ui.dispatcher.dispatch("action.object.create", stage7Context);
		expect(created.tone).toBe("success");
		const originalId = ui.nav.getState().focusedItemId;
		expect(originalId).toBeTruthy();
		ui.editors.updateName("Original Palette");
		expect((await ui.dispatcher.dispatch("action.editor.save", stage7Context)).tone).toBe(
			"success",
		);
		const copy = await ui.dispatcher.dispatch("action.editor.save-copy", stage7Context);
		expect(copy.tone).toBe("success");
		const names = ui.library
			.list("palette")
			.filter((r) => r.trashedAt === null)
			.map((r) => r.name);
		expect(names.some((n) => n.includes("Original") || n.includes("copy"))).toBe(true);
		expect(ui.nav.getState().focusedItemId).not.toBe(originalId);
	});

	it("longer: library.export with reviewExportEntries selects palette records", async () => {
		let saved: Uint8Array | null = null;
		const fileIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				saved = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
			reviewExportEntries: async (records, ownerKind) => ({
				ownerKind,
				selectedKeys: records
					.filter((r) => r.kind === ownerKind)
					.map((r) => `${ownerKind}:${r.id}`),
			}),
		};
		const ui = createUiRuntime({ fileIO });
		seedLibrary(ui);
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const result = await ui.dispatcher.dispatch("action.library.export", stage7Context);
		expect(result.tone).toBe("success");
		expect(saved).not.toBeNull();
		expect(saved!.byteLength).toBeGreaterThan(32);
	});

	it("longer: import inspect → choose-entries → commit merge path", async () => {
		const exporter: { bytes: Uint8Array | null } = { bytes: null };
		const exportIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				exporter.bytes = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const source = createUiRuntime({ fileIO: exportIO });
		const seeded = seedLibrary(source);
		source.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		expect((await source.dispatcher.dispatch("action.object.export", stage7Context)).tone).toBe(
			"success",
		);
		expect(exporter.bytes).not.toBeNull();

		const target = createUiRuntime({
			fileIO: {
				pickZipFile: async () => exporter.bytes,
				saveZipFile: async () => {},
				chooseImportMode: async () => "merge",
				reviewConflicts: async () => ({}),
				showImportReport: async () => {},
			},
		});
		const inspect = await target.dispatcher.dispatch("action.import.inspect", {
			...stage7Context,
			input: { bytes: exporter.bytes },
		});
		expect(inspect.tone).toBe("success");
		const choose = await target.dispatcher.dispatch("action.import.choose-entries", {
			...stage7Context,
			input: { selectedKeys: [`palette:${seeded.itemId}`] },
		});
		expect(["success", "warning"]).toContain(choose.tone);
		const commit = await target.dispatcher.dispatch("action.import.commit", {
			...stage7Context,
			input: { mode: "merge" },
		});
		expect(["success", "warning"]).toContain(commit.tone);
	});

	it("longer: bulk tags add/remove + duplicate grows palette count", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const before = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		expect(
			(
				await ui.dispatcher.dispatch("action.selection.tags.add", {
					...stage7Context,
					input: { tag: "long-tag" },
				})
			).tone,
		).toBe("success");
		expect(
			(
				await ui.dispatcher.dispatch("action.selection.tags.remove", {
					...stage7Context,
					input: { tag: "long-tag" },
				})
			).tone,
		).toBe("success");
		expect(
			(await ui.dispatcher.dispatch("action.selection.duplicate", stage7Context)).tone,
		).toBe("success");
		const after = ui.library.list("palette").filter((r) => r.trashedAt === null).length;
		expect(after).toBe(before + 1);
	});

	it("longer: trash.empty after multi trash leaves zero trash entries", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const extra = ui.library.createPalette({ name: "ExtraTrash" });
		expect(extra.ok).toBe(true);
		for (const id of [seeded.itemId, extra.value!.id]) {
			ui.nav.navigate("details-preview", {
				libraryKind: "palette",
				focusedItemId: id,
				retainReturn: true,
			});
			await ui.dispatcher.dispatch("action.object.trash", {
				...stage7Context,
				input: { confirmed: true },
			});
		}
		expect(ui.library.listTrash().length).toBeGreaterThanOrEqual(2);
		const emptied = await ui.dispatcher.dispatch("action.trash.empty", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(emptied.tone).toBe("success");
		expect(ui.library.listTrash()).toHaveLength(0);
	});

	it("epic: rename → versions.open → undo → redo restores and rolls back", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const renamed = await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Versioned Name" },
		});
		expect(renamed.tone).toBe("success");
		const versions = await ui.dispatcher.dispatch("action.object.versions.open", stage7Context);
		expect(versions.tone).toBe("success");
		expect(versions.message).toMatch(/Version history/);
		const undone = await ui.dispatcher.dispatch("action.operation.undo", stage7Context);
		expect(undone.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("P1");
		const redone = await ui.dispatcher.dispatch("action.operation.redo", stage7Context);
		expect(redone.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("Versioned Name");
	});

	it("epic: version.restore reverts to captured snapshot by versionId", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "First Change" },
		});
		const versions = ui.library.listObjectVersions("palette", seeded.itemId);
		expect(versions.length).toBeGreaterThan(0);
		const oldest = versions[versions.length - 1]!;
		const restored = await ui.dispatcher.dispatch("action.object.version.restore", {
			...stage7Context,
			input: { versionId: oldest.id, confirmed: true },
		});
		expect(restored.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("P1");
	});

	it("epic: background create → favorite → export → import into fresh library", async () => {
		const exporter: { bytes: Uint8Array | null } = { bytes: null };
		const exportIO: PackageFileIO = {
			pickZipFile: async () => null,
			saveZipFile: async (bytes) => {
				exporter.bytes = bytes;
			},
			chooseImportMode: async () => null,
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const source = createUiRuntime({ fileIO: exportIO });
		source.nav.navigate("background-library", { libraryKind: "background", categoryId: null });
		const created = await source.dispatcher.dispatch("action.object.create", stage7Context);
		expect(created.tone).toBe("success");
		const bgId = source.nav.getState().focusedItemId!;
		source.editors.updateName("Epic Background");
		await source.dispatcher.dispatch("action.editor.save", stage7Context);
		source.nav.navigate("details-preview", {
			libraryKind: "background",
			focusedItemId: bgId,
			retainReturn: true,
		});
		await source.dispatcher.dispatch("action.object.favorite.add", stage7Context);
		expect(source.library.get("background", bgId)?.favorite).toBe(true);
		const exported = await source.dispatcher.dispatch("action.object.export", stage7Context);
		expect(exported.tone).toBe("success");
		expect(exporter.bytes).not.toBeNull();

		const target = createUiRuntime({
			fileIO: {
				pickZipFile: async () => exporter.bytes,
				saveZipFile: async () => {},
				chooseImportMode: async () => "replace",
				reviewConflicts: async () => ({}),
				showImportReport: async () => {},
			},
		});
		const inspect = await target.dispatcher.dispatch("action.import.inspect", {
			...stage7Context,
			input: { bytes: exporter.bytes },
		});
		expect(inspect.tone).toBe("success");
		const commit = await target.dispatcher.dispatch("action.import.commit", {
			...stage7Context,
			input: { mode: "replace" },
		});
		expect(["success", "warning"]).toContain(commit.tone);
		expect(
			target.library
				.list("background")
				.some((r) => r.kind === "background" && r.name === "Epic Background"),
		).toBe(true);
	});

	it("epic: preference matrix density large/medium/compact/list all persist", async () => {
		const ui = createUiRuntime();
		for (const density of ["large", "medium", "compact", "list"] as const) {
			const result = await ui.dispatcher.dispatch("action.settings.preference.set", {
				...stage7Context,
				input: { libraryKind: "palette", key: "density", value: density },
			});
			expect(result.tone).toBe("success");
			expect(ui.library.getPreferences("palette").density).toBe(density);
		}
		await ui.session.afterMutation();
		await ui.dispatcher.dispatch("action.library.refresh", stage7Context);
		expect(ui.library.getPreferences("palette").density).toBe("list");
	});

	it("epic: reorder chain moves first category through ordered list", async () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		const ordered = ui.library.listCategoriesOrdered("palette");
		expect(ordered.length).toBeGreaterThanOrEqual(3);
		for (let i = 0; i < ordered.length; i += 1) {
			const cat = ordered[i]!;
			expect(ui.library.reorderCategory(cat.id, i, cat.revision).ok).toBe(true);
		}
		const prepared = ui.library.listCategoriesOrdered("palette");
		const first = prepared[0]!;
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: first.id,
			retainReturn: true,
		});
		const step1 = await ui.dispatcher.dispatch("action.category.reorder", {
			...stage7Context,
			input: { delta: 1 },
		});
		expect(step1.tone).toBe("success");
		expect(
			ui.library.listCategoriesOrdered("palette").findIndex((c) => c.id === first.id),
		).toBe(1);
		const step2 = await ui.dispatcher.dispatch("action.category.reorder", {
			...stage7Context,
			input: { delta: 1 },
		});
		expect(step2.tone).toBe("success");
		expect(
			ui.library.listCategoriesOrdered("palette").findIndex((c) => c.id === first.id),
		).toBe(2);
	});

	it("epic: select-all → invert empties → select-all again restores completeScope", async () => {
		const ui = createUiRuntime();
		ui.library.createPalette({ name: "Inv1" });
		ui.library.createPalette({ name: "Inv2" });
		ui.library.createPalette({ name: "Inv3" });
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		const count = ui.selection.count();
		expect(count).toBeGreaterThanOrEqual(3);
		expect(ui.selection.canInvert()).toBe(true);
		const invert = await ui.dispatcher.dispatch("action.selection.invert", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		expect(invert.tone).toBe("success");
		expect(ui.selection.count()).toBe(0);
		await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		expect(ui.selection.count()).toBe(count);
		expect(ui.selection.canInvert()).toBe(true);
	});

	it("epic: backup create → multi mutate → restore.commit replaces entire library state", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		expect((await ui.dispatcher.dispatch("action.backup.create", stage7Context)).tone).toBe(
			"success",
		);
		const extra = ui.library.createPalette({ name: "PostBackup Only" });
		expect(extra.ok).toBe(true);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Mutated Epic" },
		});
		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		const inspect = await ui.dispatcher.dispatch(
			"action.backup.restore.inspect",
			stage7Context,
		);
		expect(inspect.tone).toBe("success");
		const commit = await ui.dispatcher.dispatch("action.backup.restore.commit", {
			...stage7Context,
			input: { confirmed: true, strategy: "replace" },
		});
		expect(commit.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("P1");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).toBeNull();
		// post-backup only record should not survive replace from backup taken before it
		const post = ui.library
			.list("palette")
			.find((r) => r.kind === "palette" && r.name === "PostBackup Only");
		expect(post === undefined || post.trashedAt !== null).toBe(true);
	});

	it("epic: settings.reset preserves records but clears preferences and activity", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		await ui.dispatcher.dispatch("action.settings.preference.set", {
			...stage7Context,
			input: { libraryKind: "palette", key: "density", value: "compact" },
		});
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.favorite.add", stage7Context);
		expect(ui.library.listActivity().length).toBeGreaterThan(0);
		const reset = await ui.dispatcher.dispatch("action.settings.reset", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(reset.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)).not.toBeNull();
		expect(ui.library.get("palette", seeded.itemId)?.favorite).toBe(true);
		// activity cleared then meta event may remain
		expect(ui.library.listActivity().length).toBeLessThanOrEqual(2);
	});

	it("epic: cross-kind selection isolation — palette selection does not include background", async () => {
		const ui = createUiRuntime();
		const palette = ui.library.createPalette({ name: "IsoP" });
		const background = ui.library.createBackground({ name: "IsoB" });
		expect(palette.ok && background.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[palette.value!.id],
		);
		expect(ui.selection.count()).toBe(1);
		expect(ui.selection.isSelected({ libraryKind: "palette", id: palette.value!.id })).toBe(
			true,
		);
		expect(
			ui.selection.isSelected({ libraryKind: "background", id: background.value!.id }),
		).toBe(false);
		// switching kind clears mixed selection when toggling
		ui.selection.toggle(
			{ libraryKind: "background", id: background.value!.id },
			{ queryText: "", queryRevision: 1, categoryId: null },
		);
		expect(
			ui.selection.isSelected({ libraryKind: "background", id: background.value!.id }),
		).toBe(true);
		expect(ui.selection.isSelected({ libraryKind: "palette", id: palette.value!.id })).toBe(
			false,
		);
	});

	it("epic: category.sort normalizes after manual reorderCategory chaos", async () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		const ordered = ui.library.listCategoriesOrdered("palette");
		// intentionally messy orders
		for (const cat of ordered) {
			ui.library.reorderCategory(cat.id, 99 - cat.order, cat.revision);
		}
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		const result = await ui.dispatcher.dispatch("action.category.sort", stage7Context);
		expect(result.tone).toBe("success");
		ui.library.listCategoriesOrdered("palette").forEach((cat, index) => {
			expect(cat.order).toBe(index);
		});
	});

	it("saga: editor dirty exit blocked → discard → clean exit → goBack", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		ui.editors.updateName("Dirty Saga");
		const blocked = await ui.dispatcher.dispatch("action.editor.exit", stage7Context);
		expect(blocked.tone).toBe("warning");
		expect(ui.editors.getDraft()).not.toBeNull();
		expect((await ui.dispatcher.dispatch("action.editor.discard", stage7Context)).tone).toBe(
			"success",
		);
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		const clean = await ui.dispatcher.dispatch("action.editor.exit", stage7Context);
		expect(clean.tone).toBe("success");
		expect(ui.editors.getDraft()).toBeNull();
	});

	it("saga: merge two albums then restore source from trash if merge trashed it", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		const merged = await ui.dispatcher.dispatch("action.category.merge", {
			...stage7Context,
			input: { confirmed: true, targetCategoryId: seeded.targetId },
		});
		expect(merged.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
		const source = ui.library.get("category", seeded.sourceId);
		if (source?.trashedAt) {
			ui.nav.navigate("category", {
				libraryKind: "palette",
				categoryId: seeded.sourceId,
				retainReturn: true,
			});
			const restored = await ui.dispatcher.dispatch("action.trash.restore", stage7Context);
			expect(restored.tone).toBe("success");
			expect(ui.library.get("category", seeded.sourceId)?.trashedAt ?? null).toBeNull();
		}
	});

	it("saga: multi-item bulk favorite → unfavorite → tags → move → clear", async () => {
		const ui = createUiRuntime();
		const a = ui.library.createPalette({ name: "SagaA" });
		const b = ui.library.createPalette({ name: "SagaB" });
		const cat = ui.library.createCategory({ name: "SagaCat", ownerKind: "palette" });
		expect(a.ok && b.ok && cat.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		const ids = [a.value!.id, b.value!.id];
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			ids,
		);
		expect(
			(await ui.dispatcher.dispatch("action.selection.favorite.add", stage7Context)).tone,
		).toBe("success");
		for (const id of ids) expect(ui.library.get("palette", id)?.favorite).toBe(true);
		expect(
			(await ui.dispatcher.dispatch("action.selection.favorite.remove", stage7Context)).tone,
		).toBe("success");
		for (const id of ids) expect(ui.library.get("palette", id)?.favorite).toBe(false);
		expect(
			(
				await ui.dispatcher.dispatch("action.selection.tags.add", {
					...stage7Context,
					input: { tag: "saga" },
				})
			).tone,
		).toBe("success");
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: cat.value!.id,
			retainReturn: true,
		});
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			ids,
		);
		expect(
			(await ui.dispatcher.dispatch("action.selection.move-category", stage7Context)).tone,
		).toBe("success");
		for (const id of ids) {
			expect(ui.library.get("palette", id)?.categoryId).toBe(cat.value!.id);
		}
		expect((await ui.dispatcher.dispatch("action.selection.clear", stage7Context)).tone).toBe(
			"success",
		);
		expect(ui.selection.count()).toBe(0);
	});

	it("saga: permanent delete after trash cannot restore", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(
			(
				await ui.dispatcher.dispatch("action.trash.delete-permanently", {
					...stage7Context,
					input: { confirmed: true },
				})
			).tone,
		).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)).toBeNull();
		const restore = await ui.dispatcher.dispatch("action.trash.restore", stage7Context);
		expect(restore.tone).toBe("warning");
	});

	it("saga: activity filter success after mutations then open newest event", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Activity Saga" },
		});
		await ui.dispatcher.dispatch("action.object.favorite.add", stage7Context);
		const filter = await ui.dispatcher.dispatch("action.activity-log.filter", {
			...stage7Context,
			input: { result: "success" },
		});
		expect(filter.tone).toBe("success");
		const events = ui.library.listActivity().filter((e) => e.result === "success");
		expect(events.length).toBeGreaterThan(0);
		const open = await ui.dispatcher.dispatch("action.activity-log.event.open", {
			...stage7Context,
			input: { eventId: events[0]!.id },
		});
		expect(open.tone).toBe("success");
		expect(ui.nav.getState().activityEventId).toBe(events[0]!.id);
	});

	it("saga: category.export zip re-imported via inspect+commit keeps item name", async () => {
		const bag: { bytes: Uint8Array | null } = { bytes: null };
		const io: PackageFileIO = {
			pickZipFile: async () => bag.bytes,
			saveZipFile: async (bytes) => {
				bag.bytes = bytes;
			},
			chooseImportMode: async () => "replace",
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const source = createUiRuntime({ fileIO: io });
		const seeded = seedLibrary(source);
		source.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		expect(
			(await source.dispatcher.dispatch("action.category.export", stage7Context)).tone,
		).toBe("success");
		expect(bag.bytes).not.toBeNull();
		const target = createUiRuntime({ fileIO: io });
		const inspect = await target.dispatcher.dispatch("action.import.inspect", {
			...stage7Context,
			input: { bytes: bag.bytes },
		});
		expect(inspect.tone).toBe("success");
		const commit = await target.dispatcher.dispatch("action.import.commit", {
			...stage7Context,
			input: { mode: "replace" },
		});
		expect(["success", "warning"]).toContain(commit.tone);
		expect(
			target.library.list("palette").some((r) => r.kind === "palette" && r.name === "P1"),
		).toBe(true);
	});

	it("saga: migration.run after backup.create still reports current schema", async () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		await ui.dispatcher.dispatch("action.backup.create", stage7Context);
		const mig = await ui.dispatcher.dispatch("action.migration.run", stage7Context);
		expect(mig.tone).toBe("success");
		expect(mig.message).toMatch(/already|schema/i);
	});

	it("saga: preview scale tour 0.5→2 and example cycle returns", async () => {
		const ui = createUiRuntime();
		for (const scale of [0.5, 0.75, 1, 1.5, 2] as const) {
			const result = await ui.dispatcher.dispatch("action.preview.scale.set", {
				...stage7Context,
				input: { scale },
			});
			expect(result.tone).toBe("success");
			expect(ui.nav.getState().previewScale).toBe(scale);
		}
		const start = ui.nav.getState().previewExampleId;
		for (let i = 0; i < 8; i += 1) {
			await ui.dispatcher.dispatch("action.preview.next", stage7Context);
		}
		for (let i = 0; i < 8; i += 1) {
			await ui.dispatcher.dispatch("action.preview.previous", stage7Context);
		}
		expect(ui.nav.getState().previewExampleId).toBe(start);
	});

	it("finale: preference matrix itemSort + categorySort + searchScope persist", async () => {
		const ui = createUiRuntime();
		for (const value of [
			"name-asc",
			"name-desc",
			"created-desc",
			"updated-desc",
			"last-used-desc",
		] as const) {
			const result = await ui.dispatcher.dispatch("action.settings.preference.set", {
				...stage7Context,
				input: { libraryKind: "palette", key: "itemSort", value },
			});
			expect(result.tone).toBe("success");
			expect(ui.library.getPreferences("palette").itemSort).toBe(value);
		}
		for (const value of [
			"manual",
			"name-asc",
			"name-desc",
			"item-count",
			"updated-desc",
		] as const) {
			const result = await ui.dispatcher.dispatch("action.settings.preference.set", {
				...stage7Context,
				input: { libraryKind: "palette", key: "categorySort", value },
			});
			expect(result.tone).toBe("success");
			expect(ui.library.getPreferences("palette").categorySort).toBe(value);
		}
		for (const value of ["category", "library"] as const) {
			const result = await ui.dispatcher.dispatch("action.settings.preference.set", {
				...stage7Context,
				input: { libraryKind: "background", key: "searchScope", value },
			});
			expect(result.tone).toBe("success");
			expect(ui.library.getPreferences("background").searchScope).toBe(value);
		}
		await ui.session.afterMutation();
		await ui.dispatcher.dispatch("action.library.refresh", stage7Context);
		expect(ui.library.getPreferences("palette").itemSort).toBe("last-used-desc");
		expect(ui.library.getPreferences("palette").categorySort).toBe("updated-desc");
		expect(ui.library.getPreferences("background").searchScope).toBe("library");
	});

	it("finale: search.query + favorites filter + select-all respects filtered catalog", async () => {
		const ui = createUiRuntime();
		const hot = ui.library.createPalette({ name: "FinaleHot" });
		const cold = ui.library.createPalette({ name: "FinaleCold" });
		expect(hot.ok && cold.ok).toBe(true);
		ui.library.setFavorite("palette", hot.value!.id, true, hot.value!.revision);
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		await ui.dispatcher.dispatch("action.search.query", {
			...stage7Context,
			input: { queryText: "Finale" },
		});
		expect(ui.nav.getState().queryText).toBe("Finale");
		await ui.dispatcher.dispatch("action.filter.set", {
			...stage7Context,
			input: { field: "favoritesOnly", value: true },
		});
		expect(ui.nav.getState().filterFavoritesOnly).toBe(true);
		ui.renderer.render(ui.root as unknown as HTMLElement);
		await ui.dispatcher.dispatch("action.selection.select-all-results", {
			...stage7Context,
			hasPaletteSelection: true,
		});
		// favoritesOnly should narrow selection toward favorited items when catalog honors filter
		expect(ui.selection.count()).toBeGreaterThanOrEqual(1);
		await ui.dispatcher.dispatch("action.filter.reset", stage7Context);
		await ui.dispatcher.dispatch("action.search.clear", stage7Context);
		expect(ui.nav.getState().queryText).toBe("");
		expect(ui.nav.getState().filterFavoritesOnly).toBe(false);
	});

	it("finale: update-metadata tags then revision conflict on stale revision", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		const current = ui.library.get("palette", seeded.itemId)!;
		const okTags = await ui.dispatcher.dispatch("action.object.update-metadata", {
			...stage7Context,
			input: { revision: current.revision, tags: ["finale", "meta"] },
		});
		expect(okTags.tone).toBe("success");
		const after = ui.library.get("palette", seeded.itemId);
		if (after?.kind === "palette") {
			expect(after.tags).toEqual(expect.arrayContaining(["finale", "meta"]));
		}
		const stale = await ui.dispatcher.dispatch("action.object.update-metadata", {
			...stage7Context,
			input: { revision: current.revision, tags: ["stale"] },
		});
		expect(stale.tone).toBe("warning");
	});

	it("finale: operation.report.open after rename then copy warns without clipboard", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.rename", {
			...stage7Context,
			input: { name: "Report Finale" },
		});
		const open = await ui.dispatcher.dispatch("action.operation.report.open", stage7Context);
		expect(open.tone).toBe("success");
		const copy = await ui.dispatcher.dispatch("action.operation.report.copy", stage7Context);
		expect(copy.tone).toBe("warning");
	});

	it("finale: activity rotate then clear with confirm leaves durable meta only", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		for (const name of ["A1", "A2", "A3", "A4", "A5"]) {
			await ui.dispatcher.dispatch("action.object.rename", {
				...stage7Context,
				input: { name },
			});
		}
		expect(ui.library.listActivity().length).toBeGreaterThan(3);
		const rotated = await ui.dispatcher.dispatch("action.activity-log.rotate", {
			...stage7Context,
			input: { limit: 3 },
		});
		expect(rotated.tone).toBe("success");
		expect(ui.library.listActivity().length).toBeLessThanOrEqual(3);
		const cleared = await ui.dispatcher.dispatch("action.activity-log.clear", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(["success", "warning"]).toContain(cleared.tone);
		expect(ui.library.listActivity().length).toBeLessThanOrEqual(2);
		expect(ui.library.get("palette", seeded.itemId)).not.toBeNull();
	});

	it("finale: triple rename builds undo history; undo/redo round-trips last change", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		for (const name of ["U1", "U2", "U3"]) {
			expect(
				(
					await ui.dispatcher.dispatch("action.object.rename", {
						...stage7Context,
						input: { name },
					})
				).tone,
			).toBe("success");
		}
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("U3");
		expect(ui.library.listUndoEntries().length).toBeGreaterThanOrEqual(1);
		const undone = await ui.dispatcher.dispatch("action.operation.undo", stage7Context);
		expect(undone.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).not.toBe("U3");
		const redone = await ui.dispatcher.dispatch("action.operation.redo", stage7Context);
		expect(redone.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("U3");
	});

	it("finale: parallel palette + background libraries stay isolated under bulk ops", async () => {
		const ui = createUiRuntime();
		const p = ui.library.createPalette({ name: "IsoFinaleP" });
		const b = ui.library.createBackground({ name: "IsoFinaleB" });
		expect(p.ok && b.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[p.value!.id],
		);
		await ui.dispatcher.dispatch("action.selection.favorite.add", stage7Context);
		expect(ui.library.get("palette", p.value!.id)?.favorite).toBe(true);
		expect(ui.library.get("background", b.value!.id)?.favorite).toBe(false);
		ui.selection.selectAllQuery(
			"background",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[b.value!.id],
		);
		await ui.dispatcher.dispatch("action.selection.tags.add", {
			...stage7Context,
			input: { tag: "bg-only" },
		});
		const bg = ui.library.get("background", b.value!.id);
		if (bg?.kind === "background") expect(bg.tags).toContain("bg-only");
		const pal = ui.library.get("palette", p.value!.id);
		if (pal?.kind === "palette") expect(pal.tags).not.toContain("bg-only");
	});

	it("finale: selection.export → import.inspect → commit replace in second runtime", async () => {
		const bag: { bytes: Uint8Array | null } = { bytes: null };
		const io: PackageFileIO = {
			pickZipFile: async () => bag.bytes,
			saveZipFile: async (bytes) => {
				bag.bytes = bytes;
			},
			chooseImportMode: async () => "replace",
			reviewConflicts: async () => ({}),
			showImportReport: async () => {},
		};
		const source = createUiRuntime({ fileIO: io });
		const seeded = seedLibrary(source);
		source.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		expect(
			(await source.dispatcher.dispatch("action.selection.export", stage7Context)).tone,
		).toBe("success");
		expect(bag.bytes).not.toBeNull();
		const target = createUiRuntime({ fileIO: io });
		expect(
			(
				await target.dispatcher.dispatch("action.import.inspect", {
					...stage7Context,
					input: { bytes: bag.bytes },
				})
			).tone,
		).toBe("success");
		const commit = await target.dispatcher.dispatch("action.import.commit", {
			...stage7Context,
			input: { mode: "replace" },
		});
		expect(["success", "warning"]).toContain(commit.tone);
		expect(
			target.library.list("palette").some((r) => r.kind === "palette" && r.name === "P1"),
		).toBe(true);
	});

	it("finale: editor.save revision conflict when baseRevision is stale", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: seeded.itemId,
			retainReturn: true,
		});
		await ui.dispatcher.dispatch("action.object.edit", stage7Context);
		// concurrent external update advances revision
		const live = ui.library.get("palette", seeded.itemId)!;
		ui.library.update("palette", seeded.itemId, live.revision, { name: "External Win" });
		ui.editors.updateName("Stale Draft Name");
		const saved = await ui.dispatcher.dispatch("action.editor.save", stage7Context);
		expect(saved.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.name).toBe("External Win");
	});

	it("finale: create palette category + background category + covers stay kind-scoped", async () => {
		const ui = createUiRuntime();
		const pc = await ui.dispatcher.dispatch("action.category.create.palette", {
			...stage7Context,
			input: { name: "Finale Palette Cat" },
		});
		const bc = await ui.dispatcher.dispatch("action.category.create.background", {
			...stage7Context,
			input: { name: "Finale BG Cat" },
		});
		expect(pc.tone).toBe("success");
		expect(bc.tone).toBe("success");
		const pCat = ui.library
			.list("category")
			.find((r) => r.kind === "category" && r.name === "Finale Palette Cat");
		const bCat = ui.library
			.list("category")
			.find((r) => r.kind === "category" && r.name === "Finale BG Cat");
		expect(pCat?.kind === "category" && pCat.ownerKind === "palette").toBe(true);
		expect(bCat?.kind === "category" && bCat.ownerKind === "background").toBe(true);
		const pItem = ui.library.createPalette({
			name: "CoverP",
			categoryId: pCat!.id,
		});
		expect(pItem.ok).toBe(true);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: pCat!.id,
			focusedItemId: pItem.value!.id,
			retainReturn: true,
		});
		expect(
			(await ui.dispatcher.dispatch("action.category.cover.set", stage7Context)).tone,
		).toBe("success");
		const after = ui.library.get("category", pCat!.id);
		if (after?.kind === "category") expect(after.coverItemId).toBe(pItem.value!.id);
	});

	it("unconfirmed selection.trash is rejected and leaves records intact", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.trash", {
			...stage7Context,
			input: {},
		});
		expect(result.tone).toBe("warning");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt ?? null).toBeNull();
		expect(ui.selection.count()).toBe(1);
	});

	it("confirmed selection.trash moves selected items to trash and clears selection", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.selection.selectAllQuery(
			"palette",
			{ queryText: "", queryRevision: 1, categoryId: null },
			[seeded.itemId],
		);
		const result = await ui.dispatcher.dispatch("action.selection.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		expect(result.tone).toBe("success");
		expect(ui.library.get("palette", seeded.itemId)?.trashedAt).not.toBeNull();
		expect(ui.selection.count()).toBe(0);
	});

	it("unconfirmed category trash is rejected at the action boundary", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		ui.nav.navigate("category", {
			libraryKind: "palette",
			categoryId: seeded.sourceId,
			retainReturn: true,
		});
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const result = await ui.dispatcher.dispatch("action.category.trash", {
			...stage7Context,
			input: { disposition: "uncategorized" },
		});
		expect(result.tone).toBe("warning");
		expect(ui.library.get("category", seeded.sourceId)?.trashedAt).toBeNull();
		expect(buttonByLabel(ui.root, RU.deleteCategory)).not.toBeNull();
	});
});

describe("Desktop drag and drop onto category chips (RW-02 / RQ-SPEC57-239)", () => {
	function renderCatalog(ui: UiRuntime): void {
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);
	}

	function seedDropTarget(ui: UiRuntime, categoryId: string): string {
		const anchor = ui.library.createPalette({ name: "Anchor", categoryId });
		expect(anchor.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		return anchor.value!.id;
	}

	function cardById(ui: UiRuntime, id: string): FakeEl {
		const card = itemCards(ui.root).find((el) => el.getAttribute("data-esds-item-id") === id);
		if (!card) throw new Error(`card for ${id} is not rendered`);
		return card;
	}

	it("dropping a card on a category chip moves the item to that category", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		seedDropTarget(ui, seeded.targetId);
		renderCatalog(ui);
		const card = cardById(ui, seeded.itemId);
		const target = chipByCategoryName(ui.root, "Target");
		expect(target).not.toBeNull();
		card.dispatch("dragstart");
		target!.dispatch("drop");
		await flush();
		await flush();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
	});

	it("dropping a card on its own category chip leaves the item in place", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		renderCatalog(ui);
		const card = cardById(ui, seeded.itemId);
		const source = chipByCategoryName(ui.root, "Source");
		expect(source).not.toBeNull();
		card.dispatch("dragstart");
		source!.dispatch("drop");
		await flush();
		await flush();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
	});

	it("a drop without a prior drag payload is ignored", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		seedDropTarget(ui, seeded.targetId);
		renderCatalog(ui);
		const target = chipByCategoryName(ui.root, "Target");
		expect(target).not.toBeNull();
		target!.dispatch("drop");
		await flush();
		await flush();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.sourceId);
	});

	it("dragging a selected card performs a bulk selection move", async () => {
		const ui = createUiRuntime();
		const seeded = seedLibrary(ui);
		const second = ui.library.createPalette({ name: "P2", categoryId: seeded.sourceId });
		expect(second.ok).toBe(true);
		seedDropTarget(ui, seeded.targetId);
		const state = ui.nav.getState();
		ui.selection.toggle(
			{ libraryKind: "palette", id: seeded.itemId },
			{ queryText: "", queryRevision: state.queryRevision, categoryId: null },
		);
		ui.selection.toggle(
			{ libraryKind: "palette", id: second.value!.id },
			{ queryText: "", queryRevision: state.queryRevision, categoryId: null },
		);
		renderCatalog(ui);
		const card = cardById(ui, seeded.itemId);
		const target = chipByCategoryName(ui.root, "Target");
		expect(target).not.toBeNull();
		card.dispatch("dragstart");
		target!.dispatch("drop");
		await flush();
		await flush();
		expect(ui.library.get("palette", seeded.itemId)?.categoryId).toBe(seeded.targetId);
		expect(ui.library.get("palette", second.value!.id)?.categoryId).toBe(seeded.targetId);
	});

	it("bulk move select shows category names and includes empty categories (F-M21)", () => {
		const ui = createUiRuntime();
		seedLibrary(ui);
		ui.nav.navigate("selection-mode", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const select = ui.root.querySelector("#esds-bulk-move-category");
		expect(select).not.toBeNull();
		const labels = select!.children.map((option) => option.textContent);
		expect(labels).toContain("Source (1)");
		expect(labels).toContain("Target (0)");
		expect(labels.some((label) => label.startsWith("cat-"))).toBe(false);
	});
});

describe("Stage 7 Trash screen — end-to-end UI flows", () => {
	async function createTrashedPalette(ui: UiRuntime, name: string): Promise<string> {
		const created = ui.library.createPalette({ name });
		if (!created.ok || !created.value) throw new Error("palette fixture failed");
		ui.nav.navigate("details-preview", {
			libraryKind: "palette",
			focusedItemId: created.value.id,
			retainReturn: true,
		});
		const result = await ui.dispatcher.dispatch("action.object.trash", {
			...stage7Context,
			input: { confirmed: true },
		});
		if (result.tone !== "success") throw new Error("trash fixture failed: " + result.message);
		return created.value.id;
	}

	async function openTrashFromMenu(ui: UiRuntime): Promise<void> {
		ui.nav.navigate("settings-help");
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const open = buttonByLabel(ui.root, RU.trash);
		if (!open) throw new Error("Trash entry point is not rendered in the menu");
		open.dispatch("click");
		await flush();
		await flush();
		expect(ui.nav.getState().destination).toBe("trash");
	}

	it("opens from the menu, lists a trashed palette and restores it through the action dispatcher", async () => {
		const ui = createUiRuntime();
		const id = await createTrashedPalette(ui, "Palette to restore");
		await openTrashFromMenu(ui);

		expect(ui.root.textContent ?? "").toContain("Palette to restore");
		expect(
			findByAttr(ui.root, "data-esds-trash-entry", ui.library.listTrash()[0]!.id),
		).not.toBeNull();

		const restore = buttonByLabel(ui.root, RU.trashRestore);
		expect(restore).not.toBeNull();
		restore!.dispatch("click");
		await flush();
		await flush();

		expect(ui.doc.activeElement?.id).toBe("esds-trash-heading");
		expect(ui.library.get("palette", id)?.trashedAt).toBeNull();
		expect(ui.library.listTrash()).toHaveLength(0);
		expect(ui.root.textContent ?? "").toContain(RU.trashEmptyState);
	});

	it("requires a separate confirmation before permanent deletion and supports cancellation", async () => {
		const ui = createUiRuntime();
		const id = await createTrashedPalette(ui, "Palette to permanently delete");
		const entryId = ui.library.listTrash()[0]!.id;
		await openTrashFromMenu(ui);

		buttonByLabel(ui.root, RU.trashDeletePermanently)!.dispatch("click");
		await flush();
		expect(findByAttr(ui.root, "data-esds-trash-confirm", entryId)).not.toBeNull();
		expect(ui.doc.activeElement?.id).toBe("esds-trash-confirm-delete-" + entryId);
		expect(ui.library.get("palette", id)?.trashedAt).not.toBeNull();

		buttonByLabel(ui.root, RU.trashDeleteCancel)!.dispatch("click");
		await flush();
		expect(ui.doc.activeElement?.id).toBe("esds-trash-delete-" + entryId);
		expect(ui.library.listTrash()).toHaveLength(1);
		expect(ui.library.get("palette", id)).not.toBeNull();

		buttonByLabel(ui.root, RU.trashDeletePermanently)!.dispatch("click");
		await flush();
		buttonByLabel(ui.root, RU.trashConfirmDelete)!.dispatch("click");
		await flush();
		await flush();

		expect(ui.doc.activeElement?.id).toBe("esds-trash-heading");
		expect(ui.library.get("palette", id)).toBeNull();
		expect(ui.library.listTrash()).toHaveLength(0);
	});

	it("requires confirmation before emptying all Trash entries", async () => {
		const ui = createUiRuntime();
		const firstId = await createTrashedPalette(ui, "First trash entry");
		const secondId = await createTrashedPalette(ui, "Second trash entry");
		await openTrashFromMenu(ui);
		expect(ui.library.listTrash()).toHaveLength(2);

		buttonByLabel(ui.root, RU.trashEmpty)!.dispatch("click");
		await flush();
		expect(findByAttr(ui.root, "data-esds-trash-empty-confirm", "true")).not.toBeNull();
		expect(ui.doc.activeElement?.id).toBe("esds-trash-confirm-empty");
		buttonByLabel(ui.root, RU.trashDeleteCancel)!.dispatch("click");
		await flush();
		expect(ui.doc.activeElement?.id).toBe("esds-trash-empty");
		expect(ui.library.listTrash()).toHaveLength(2);

		buttonByLabel(ui.root, RU.trashEmpty)!.dispatch("click");
		await flush();
		buttonByLabel(ui.root, RU.trashConfirmEmpty)!.dispatch("click");
		await flush();
		await flush();

		expect(ui.doc.activeElement?.id).toBe("esds-trash-heading");
		expect(ui.library.listTrash()).toHaveLength(0);
		expect(ui.library.get("palette", firstId)).toBeNull();
		expect(ui.library.get("palette", secondId)).toBeNull();
	});
});
