import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";
import { loadLibraryFromPluginData } from "../../../src/features/persistence/plugin-data-adapter";
import { RU } from "../../../src/features/shared-ui/i18n-ru";
import {
	buttonByLabel,
	createUiRuntime,
	findByAttr,
	flush,
	itemCards,
} from "../../helpers/ui-harness";

describe("catalog layout persistence", () => {
	it("renders a one-item catalog in Grid and List and persists independent preferences", async () => {
		const ui = createUiRuntime();
		const created = ui.library.createPalette({ name: "One palette" });
		expect(created.ok).toBe(true);
		ui.session.syncCatalogFromLibrary();
		ui.nav.navigate("palette-library", { libraryKind: "palette", categoryId: null });
		ui.renderer.render(ui.root as unknown as HTMLElement);

		const grid = findByAttr(ui.root, "data-layout", "grid");
		expect(grid).not.toBeNull();
		expect(itemCards(grid!)).toHaveLength(1);

		const listButton = buttonByLabel(ui.root, RU.layoutList);
		expect(listButton).not.toBeNull();
		listButton!.dispatch("click");
		await flush();

		const list = findByAttr(ui.root, "data-layout", "list");
		expect(list).not.toBeNull();
		expect(itemCards(list!)).toHaveLength(1);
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

		const compactButton = buttonByLabel(ui.root, RU.densityCompact);
		expect(compactButton).not.toBeNull();
		compactButton!.dispatch("click");
		await flush();
		expect(ui.library.getPreferences("palette").layout).toBe("list");
		expect(ui.library.getPreferences("palette").density).toBe("compact");
		const persistedAgain = new MemoryLibraryRepository();
		const secondReadback = await loadLibraryFromPluginData(
			{ loadData: async () => ui.stored.data, saveData: async () => {} },
			persistedAgain,
		);
		expect(secondReadback.ok).toBe(true);
		expect(persistedAgain.getPreferences("palette").layout).toBe("list");
		expect(persistedAgain.getPreferences("palette").density).toBe("compact");
	});
});
