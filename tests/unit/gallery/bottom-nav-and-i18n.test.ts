import { describe, expect, it } from "vitest";
import { RU } from "../../../src/features/shared-ui/i18n-ru";
import { createUiRuntime, findByAttr, flush } from "../../helpers/ui-harness";

describe("Gallery UX — bottom navigation and Russian i18n", () => {
	it("renders bottom nav with five Russian tabs", () => {
		const ui = createUiRuntime();
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const nav = findByAttr(ui.root, "aria-label", "Основная навигация");
		expect(nav).not.toBeNull();
		expect(nav!.tagName).toBe("NAV");
		for (const id of ["palettes", "backgrounds", "favorites", "recents", "menu"]) {
			expect(findByAttr(ui.root, "data-esds-nav-tab", id)).not.toBeNull();
		}
		expect(ui.root.textContent).toContain(RU.navPalettes);
		expect(ui.root.textContent).toContain(RU.navBackgrounds);
		expect(ui.root.textContent).toContain(RU.navFavorites);
		expect(ui.root.textContent).toContain(RU.navRecents);
		expect(ui.root.textContent).toContain(RU.navMenu);
	});

	it("home screen uses Russian chrome labels", () => {
		const ui = createUiRuntime();
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent).toContain(RU.libraryHome);
		expect(ui.root.textContent).toContain(RU.paletteLibrary);
		expect(ui.root.textContent).toContain(RU.backgroundLibrary);
		expect(ui.root.textContent).toContain(RU.importZip);
		expect(ui.root.textContent).not.toContain("Palette Library");
		expect(ui.root.textContent).not.toContain("Library Home");
	});

	it("favorites tab navigates to favorites destination", async () => {
		const ui = createUiRuntime();
		ui.renderer.render(ui.root as unknown as HTMLElement);
		const fav = findByAttr(ui.root, "data-esds-nav-tab", "favorites");
		expect(fav).not.toBeNull();
		fav!.dispatch("click");
		await flush();
		expect(ui.nav.getState().destination).toBe("favorites");
	});

	it("palette library shows Russian title and search", () => {
		const ui = createUiRuntime();
		ui.nav.navigate("palette-library", { libraryKind: "palette" });
		ui.renderer.render(ui.root as unknown as HTMLElement);
		expect(ui.root.textContent).toContain(RU.paletteLibrary);
		expect(ui.root.textContent).toContain(RU.search);
		expect(ui.root.textContent).toContain(RU.filters);
	});
});
