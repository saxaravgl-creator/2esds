import { describe, expect, it } from "vitest";
import { semanticClassIds } from "../../../src/core/semantic-classes/ids";
import type { PaletteColorRole, PaletteV2 } from "../../../src/core/palette/types";
import type { SemanticClassId } from "../../../src/core/semantic-classes/ids";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";

function validPalettePayload(id: string, name: string): PaletteV2 {
	const semanticRoles = {} as Record<SemanticClassId, PaletteColorRole>;
	for (const semanticId of semanticClassIds) {
		semanticRoles[semanticId] = { color: "#ffffff" };
	}
	return {
		schemaVersion: "2.0",
		type: "esds-palette",
		id,
		name,
		paletteVersion: "1.0",
		semanticRoles,
	};
}

describe("MemoryLibraryRepository", () => {
	it("creates palette and background with separate ids and kinds", () => {
		const repo = new MemoryLibraryRepository();
		const pal = repo.createPalette({ name: "P1" });
		const bg = repo.createBackground({ name: "B1" });
		expect(pal.ok && pal.value?.kind).toBe("palette");
		expect(bg.ok && bg.value?.kind).toBe("background");
		expect(repo.list("palette")).toHaveLength(1);
		expect(repo.list("background")).toHaveLength(1);
	});

	it("detects revision conflicts and preserves prior state", () => {
		const repo = new MemoryLibraryRepository();
		const created = repo.createPalette({ name: "P1" });
		const id = created.value!.id;
		const ok = repo.update("palette", id, 1, { name: "P2" });
		expect(ok.ok).toBe(true);
		const conflict = repo.update("palette", id, 1, { name: "P3" });
		expect(conflict.ok).toBe(false);
		expect(conflict.code).toBe("REVISION_CONFLICT");
		expect(repo.get("palette", id)?.name).toBe("P2");
	});

	it("updates description and tags atomically with one revision and undo record", () => {
		const repo = new MemoryLibraryRepository();
		const payload = validPalettePayload("p-meta", "Metadata");
		const created = repo.createPalette({ name: "Metadata", payload });
		const current = repo.get("palette", created.value!.id)!;
		const updated = repo.update("palette", current.id, current.revision, {
			payload: { ...payload, description: "Updated description" },
			tags: ["study", "english", "study"],
		});
		expect(updated.ok).toBe(true);
		if (!updated.ok || !updated.value || updated.value.kind !== "palette") return;
		expect(updated.value.revision).toBe(current.revision + 1);
		expect(updated.value.payload?.description).toBe("Updated description");
		expect(updated.value.tags).toEqual(["study", "english"]);
		expect(repo.listObjectVersions("palette", current.id)).toHaveLength(1);
		expect(
			repo
				.listActivity()
				.some((event) => event.recordId === current.id && event.operation === "update"),
		).toBe(true);
	});

	it("rejects over-limit tags and category metadata patches", () => {
		const repo = new MemoryLibraryRepository();
		const palette = repo.createPalette({ name: "P" }).value!;
		const category = repo.createCategory({ name: "C", ownerKind: "palette" }).value!;
		const tooMany = repo.update("palette", palette.id, palette.revision, {
			tags: Array.from({ length: 33 }, (_, index) => "tag-" + index),
		});
		expect(tooMany.ok).toBe(false);
		expect(tooMany.code).toBe("INVALID_TAGS");
		const categoryPatch = repo.update("category", category.id, category.revision, {
			tags: ["not-supported"],
		});
		expect(categoryPatch.ok).toBe(false);
		expect(categoryPatch.code).toBe("PATCH_KIND_MISMATCH");
	});

	it("stores a recoverable trash record and preserves full payload through restore", () => {
		const repo = new MemoryLibraryRepository();
		const payload = validPalettePayload("p", "Full");
		const created = repo.createPalette({ name: "Full", payload });
		const id = created.value!.id;
		expect(repo.trash("palette", id, 1).ok).toBe(true);
		const trash = repo.listTrash();
		expect(trash).toHaveLength(1);
		expect(trash[0]?.record.kind).toBe("palette");
		expect(trash[0]?.record.kind === "palette" ? trash[0].record.payload : null).toEqual(
			payload,
		);
		const trashed = repo.get("palette", id)!;
		expect(repo.restoreFromTrash("palette", id, trashed.revision).ok).toBe(true);
		expect(repo.listTrash()).toHaveLength(0);
		const restored = repo.get("palette", id);
		expect(restored?.kind === "palette" ? restored.payload : null).toEqual(payload);
	});

	it("trashes, restores, and permanent-deletes only from trash", () => {
		const repo = new MemoryLibraryRepository();
		const created = repo.createBackground({ name: "B1" });
		const id = created.value!.id;
		expect(repo.permanentDelete("background", id, 1).ok).toBe(false);
		expect(repo.trash("background", id, 1).ok).toBe(true);
		const trashed = repo.get("background", id)!;
		expect(trashed.trashedAt).not.toBeNull();
		expect(repo.list("background")).toHaveLength(0);
		expect(repo.list("background", { includeTrashed: true })).toHaveLength(1);
		expect(repo.restoreFromTrash("background", id, trashed.revision).ok).toBe(true);
		const live = repo.get("background", id)!;
		expect(live.trashedAt).toBeNull();
		repo.trash("background", id, live.revision);
		const again = repo.get("background", id)!;
		expect(repo.permanentDelete("background", id, again.revision).ok).toBe(true);
		expect(repo.get("background", id)).toBeNull();
	});

	it("persists favorites and recents without clearing library on history clear", () => {
		const repo = new MemoryLibraryRepository();
		const created = repo.createPalette({ name: "P1" });
		const id = created.value!.id;
		repo.setFavorite("palette", id, true, 1);
		repo.recordRecent({ recordId: id, kind: "palette", eventType: "open" });
		repo.recordRecent({ recordId: id, kind: "palette", eventType: "apply" });
		expect(repo.listRecents("palette")).toHaveLength(2);
		repo.clearRecents();
		expect(repo.listRecents()).toHaveLength(0);
		expect(repo.get("palette", id)?.favorite).toBe(true);
	});

	it("updates lastUsedAt only for apply/use, never for open", () => {
		const repo = new MemoryLibraryRepository();
		const created = repo.createPalette({ name: "Usage signal" });
		expect(created.ok).toBe(true);
		const record = created.value!;
		repo.recordRecent({
			kind: "palette",
			recordId: record.id,
			eventType: "open",
			at: 100,
		});
		expect(repo.get("palette", record.id)?.lastUsedAt).toBeNull();
		repo.recordRecent({
			kind: "palette",
			recordId: record.id,
			eventType: "apply",
			at: 200,
		});
		expect(repo.get("palette", record.id)?.lastUsedAt).toBe(200);
		const restored = new MemoryLibraryRepository();
		expect(restored.importSnapshot(repo.exportSnapshot(), "replace").ok).toBe(true);
		expect(restored.get("palette", record.id)?.lastUsedAt).toBe(200);
		expect(restored.listRecents()).toHaveLength(2);
	});

	it("round-trips every canonical catalog sort preference through snapshots", () => {
		const sortKeys = [
			"default",
			"name",
			"nameDesc",
			"updatedAt",
			"updatedAtOld",
			"createdAt",
			"createdAtOld",
			"lastUsedAt",
			"lastUsedAtOld",
		] as const;
		for (const itemSort of sortKeys) {
			const repo = new MemoryLibraryRepository();
			expect(repo.setPreferences("palette", { itemSort }).ok).toBe(true);
			const snapshot = repo.exportSnapshot();
			const restored = new MemoryLibraryRepository();
			expect(restored.importSnapshot(snapshot, "replace").ok).toBe(true);
			expect(restored.getPreferences("palette").itemSort).toBe(itemSort);
		}
	});

	it("continues accepting legacy sort values in older snapshots", () => {
		const repo = new MemoryLibraryRepository();
		for (const itemSort of [
			"name-asc",
			"name-desc",
			"created-desc",
			"updated-desc",
			"last-used-desc",
		] as const) {
			expect(repo.setPreferences("palette", { itemSort }).ok).toBe(true);
			expect(repo.getPreferences("palette").itemSort).toBe(itemSort);
		}
	});

	it("persists separate Palette and Background preferences and activity events in snapshots", () => {
		const repo = new MemoryLibraryRepository();
		expect(repo.setPreferences("palette", { layout: "list", density: "compact" }).ok).toBe(
			true,
		);
		expect(repo.setPreferences("background", { layout: "grid", density: "large" }).ok).toBe(
			true,
		);
		const palette = repo.createPalette({ name: "Tracked" });
		expect(palette.ok).toBe(true);
		expect(
			repo
				.listActivity()
				.some(
					(event) => event.operation === "create" && event.recordId === palette.value?.id,
				),
		).toBe(true);
		const snapshot = repo.exportSnapshot();
		const restored = new MemoryLibraryRepository();
		expect(restored.importSnapshot(snapshot, "replace").ok).toBe(true);
		expect(restored.getPreferences("palette").layout).toBe("list");
		expect(restored.getPreferences("palette").density).toBe("compact");
		expect(restored.getPreferences("background").layout).toBe("grid");
		expect(restored.getPreferences("background").density).toBe("large");
		expect(restored.listActivity()).toHaveLength(snapshot.activityEvents?.length ?? 0);
		restored.clearActivity();
		restored.clearRecents();
		expect(restored.listTrash()).toHaveLength(0);
		expect(restored.list("palette")).toHaveLength(1);
	});

	it("rejects snapshots with invalid independent layout values without mutating state", () => {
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

	it("exports and imports snapshots with merge skip of existing ids", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		const snap = repo.exportSnapshot();
		const other = new MemoryLibraryRepository();
		other.createPalette({ name: "Existing" });
		const merge = other.importSnapshot(snap, "merge");
		expect(merge.ok).toBe(true);
		expect(merge.value!.imported).toBeGreaterThan(0);
		const replace = other.importSnapshot(snap, "replace");
		expect(replace.ok).toBe(true);
		expect(other.list("palette").every((item) => item.name === "P1")).toBe(true);
	});

	it("keeps the previous generation when replacement validation fails", () => {
		const repo = new MemoryLibraryRepository();
		const original = repo.createPalette({ name: "Original" });
		const malformed = {
			schemaVersion: 1,
			records: [{ id: "broken", kind: "palette" }],
			recents: [],
		};
		const result = repo.importSnapshot(malformed as never, "replace");
		expect(result).toMatchObject({ ok: false, code: "RECORD_SHAPE" });
		expect(repo.get("palette", original.value!.id)?.name).toBe("Original");
	});

	it("rejects imported records that reference a category of the other library", () => {
		const repo = new MemoryLibraryRepository();
		const category = repo.createCategory({ name: "Backgrounds", ownerKind: "background" });
		const palette = repo.createPalette({ name: "Wrong owner", categoryId: category.value!.id });
		const target = new MemoryLibraryRepository();
		const result = target.importSnapshot(
			{
				schemaVersion: 1,
				records: [category.value!, palette.value!],
				recents: [],
			},
			"replace",
		);
		expect(result).toMatchObject({ ok: false, code: "CATEGORY_REFERENCE" });
		expect(target.list("palette")).toHaveLength(0);
		expect(target.list("category")).toHaveLength(0);
	});

	it("duplicates with a new stable id", () => {
		const repo = new MemoryLibraryRepository();
		const created = repo.createPalette({ name: "P1", roleColors: { text: "#ffffff" } });
		const dup = repo.duplicate("palette", created.value!.id);
		expect(dup.ok).toBe(true);
		expect(dup.value!.id).not.toBe(created.value!.id);
		expect(dup.value!.name).toContain("copy");
	});
});

describe("MemoryLibraryRepository category merge", () => {
	it("previews and merges only within same owner kind", () => {
		const repo = new MemoryLibraryRepository();
		const a = repo.createCategory({ name: "A", ownerKind: "palette" });
		const b = repo.createCategory({ name: "B", ownerKind: "palette" });
		const bg = repo.createCategory({ name: "BG", ownerKind: "background" });
		repo.createPalette({ name: "P", categoryId: a.value!.id });
		const preview = repo.mergeCategories(a.value!.id, b.value!.id, true);
		expect(preview.ok && preview.value?.preview).toBe(true);
		expect(preview.value?.moved).toBe(1);
		expect(repo.mergeCategories(a.value!.id, bg.value!.id).ok).toBe(false);
		const merged = repo.mergeCategories(a.value!.id, b.value!.id, false);
		expect(merged.ok).toBe(true);
		expect(repo.get("category", a.value!.id)).toBeNull();
		const pal = repo.list("palette")[0];
		expect(pal?.categoryId).toBe(b.value!.id);
	});
});

describe("category trash lifecycle", () => {
	it("trashes a category with dependency snapshots and restores links without overwriting moved items", () => {
		const repo = new MemoryLibraryRepository();
		const category = repo.createCategory({ name: "Study", ownerKind: "palette" });
		const item = repo.createPalette({ name: "Core", categoryId: category.value!.id });
		const categoryId = category.value!.id;
		expect(repo.trashCategory(categoryId, "uncategorized", 1).ok).toBe(true);
		expect(repo.get("palette", item.value!.id)?.categoryId).toBeNull();
		expect(
			repo
				.listTrash()
				.some(
					(entry) =>
						entry.recordKind === "category" &&
						entry.relatedRecordIds.includes(item.value!.id),
				),
		).toBe(true);
		const trashed = repo.get("category", categoryId)!;
		expect(repo.restoreCategoryFromTrash(categoryId, trashed.revision).ok).toBe(true);
		expect(repo.get("palette", item.value!.id)?.categoryId).toBe(categoryId);
		expect(repo.listTrash()).toHaveLength(0);
	});

	it("permanently deletes only a trashed category", () => {
		const repo = new MemoryLibraryRepository();
		const category = repo.createCategory({ name: "Old", ownerKind: "background" });
		expect(repo.permanentDeleteCategory(category.value!.id, 1).code).toBe("NOT_IN_TRASH");
		expect(repo.trashCategory(category.value!.id, "uncategorized", 1).ok).toBe(true);
		const trashed = repo.get("category", category.value!.id)!;
		expect(repo.permanentDeleteCategory(category.value!.id, trashed.revision).ok).toBe(true);
		expect(repo.get("category", category.value!.id)).toBeNull();
		expect(repo.listTrash()).toHaveLength(0);
	});

	it("blocks category trash with members when the disposition is block", () => {
		const repo = new MemoryLibraryRepository();
		const category = repo.createCategory({ name: "Study", ownerKind: "palette" });
		repo.createPalette({ name: "Core", categoryId: category.value!.id });
		expect(repo.trashCategory(category.value!.id, "block", 1).code).toBe("NOT_EMPTY");
		expect(repo.get("category", category.value!.id)?.trashedAt).toBeNull();
	});
});

describe("category reorder and rename", () => {
	it("reorders and renames with revision checks", () => {
		const repo = new MemoryLibraryRepository();
		const cat = repo.createCategory({ name: "A", ownerKind: "palette", order: 0 });
		const id = cat.value!.id;
		expect(repo.reorderCategory(id, 5, 1).ok).toBe(true);
		expect((repo.get("category", id) as { order?: number } | null)?.order).toBe(5);
		expect(repo.reorderCategory(id, 1, 1).code).toBe("REVISION_CONFLICT");
		const rev = repo.get("category", id)!.revision;
		expect(repo.renameCategory(id, "Alpha", rev).ok).toBe(true);
		expect(repo.listCategoriesOrdered("palette")[0]?.name).toBe("Alpha");
	});
});

describe("deleteCategory disposition", () => {
	it("blocks delete when members exist and reassigns when uncategorized", () => {
		const repo = new MemoryLibraryRepository();
		const cat = repo.createCategory({ name: "C", ownerKind: "palette" });
		const id = cat.value!.id;
		repo.createPalette({ name: "P", categoryId: id });
		expect(repo.deleteCategory(id, "block", 1).code).toBe("NOT_EMPTY");
		const del = repo.deleteCategory(id, "uncategorized", 1);
		expect(del.ok).toBe(true);
		expect(del.value?.reassigned).toBe(1);
		expect(repo.list("palette")[0]?.categoryId).toBeNull();
	});
});

describe("moveToCategory", () => {
	it("moves only within matching owner kind", () => {
		const repo = new MemoryLibraryRepository();
		const cat = repo.createCategory({ name: "C", ownerKind: "palette" });
		const bgCat = repo.createCategory({ name: "B", ownerKind: "background" });
		const pal = repo.createPalette({ name: "P" });
		const id = pal.value!.id;
		expect(repo.moveToCategory("palette", id, cat.value!.id, 1).ok).toBe(true);
		expect(repo.moveToCategory("palette", id, bgCat.value!.id, 2).code).toBe("KIND_MISMATCH");
	});
});

describe("category pin hide cover", () => {
	it("pins hides and validates cover membership", () => {
		const repo = new MemoryLibraryRepository();
		const cat = repo.createCategory({ name: "C", ownerKind: "palette" });
		const id = cat.value!.id;
		const pal = repo.createPalette({ name: "P", categoryId: id });
		expect(repo.setCategoryPinned(id, true, 1).ok).toBe(true);
		const pinned = repo.get("category", id);
		expect(pinned && pinned.kind === "category" && pinned.isPinned).toBe(true);
		const rev = (repo.get("category", id) as { revision: number }).revision;
		expect(repo.setCategoryHidden(id, true, rev).ok).toBe(true);
		const rev2 = (repo.get("category", id) as { revision: number }).revision;
		expect(repo.setCategoryCover(id, pal.value!.id, rev2).ok).toBe(true);
		const other = repo.createPalette({ name: "Other" });
		const rev3 = (repo.get("category", id) as { revision: number }).revision;
		expect(repo.setCategoryCover(id, other.value!.id, rev3).code).toBe("COVER_KIND");
	});
});

describe("cover cleared when cover item trashed", () => {
	it("nulls coverItemId", () => {
		const repo = new MemoryLibraryRepository();
		const cat = repo.createCategory({ name: "C", ownerKind: "palette" });
		const pal = repo.createPalette({ name: "P", categoryId: cat.value!.id });
		repo.setCategoryCover(cat.value!.id, pal.value!.id, 1);
		repo.trash("palette", pal.value!.id, 1);
		const category = repo.get("category", cat.value!.id);
		expect(category && category.kind === "category" && category.coverItemId).toBeNull();
	});
});
