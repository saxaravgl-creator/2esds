import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";

describe("independent catalog layout preferences", () => {
	it("round-trips layout independently for Palette and Background", () => {
		const repo = new MemoryLibraryRepository();
		expect(repo.setPreferences("palette", { layout: "list", density: "compact" }).ok).toBe(
			true,
		);
		expect(repo.setPreferences("background", { layout: "grid", density: "large" }).ok).toBe(
			true,
		);
		const restored = new MemoryLibraryRepository();
		const imported = restored.importSnapshot(repo.exportSnapshot(), "replace");
		expect(imported.ok).toBe(true);
		expect(restored.getPreferences("palette").layout).toBe("list");
		expect(restored.getPreferences("palette").density).toBe("compact");
		expect(restored.getPreferences("background").layout).toBe("grid");
		expect(restored.getPreferences("background").density).toBe("large");
	});

	it("rejects invalid layout values without mutating existing library data", () => {
		const source = new MemoryLibraryRepository();
		const snapshot = source.exportSnapshot();
		const malformed = {
			...snapshot,
			preferences: {
				...snapshot.preferences!,
				palette: { ...snapshot.preferences!.palette, layout: "columns" },
			},
		};
		const target = new MemoryLibraryRepository();
		const preserved = target.createPalette({ name: "Preserved" });
		const result = target.importSnapshot(malformed as never, "replace");
		expect(result).toMatchObject({ ok: false, code: "PREFERENCES_SHAPE" });
		expect(target.get("palette", preserved.value!.id)?.name).toBe("Preserved");
	});

	it("rejects unsupported layout at the mutation boundary", () => {
		const repo = new MemoryLibraryRepository();
		expect(repo.setPreferences("palette", { layout: "columns" as never })).toMatchObject({
			ok: false,
			code: "PREFERENCES_INVALID",
		});
	});
});
