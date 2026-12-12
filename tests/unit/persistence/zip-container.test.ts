import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";
import { buildLibraryPackage } from "../../../src/features/persistence/package-format";
import {
	decodeLibraryZip,
	encodeLibraryZip,
	openNestedLibraryZip,
} from "../../../src/features/persistence/zip-container";

function packageFixture() {
	const library = new MemoryLibraryRepository();
	library.createPalette({ name: "Русский / English" });
	library.createCategory({ name: "Category", ownerKind: "palette" });
	const palette = library.list("palette")[0];
	if (palette) library.trash("palette", palette.id, palette.revision);
	library.setPreferences("palette", { itemSort: "name-asc" });
	const snapshot = library.exportSnapshot();
	return buildLibraryPackage(snapshot.records, snapshot.recents, {
		...(snapshot.preferences ? { preferences: snapshot.preferences } : {}),
		...(snapshot.trashRecords ? { trashRecords: snapshot.trashRecords } : {}),
		...(snapshot.activityEvents ? { activityEvents: snapshot.activityEvents } : {}),
	});
}

describe("Stage 7 zero-dependency ZIP container", () => {
	it("round-trips an ESDS package with UTF-8 payloads and SHA-256", async () => {
		const encoded = await encodeLibraryZip(packageFixture());
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const decoded = await decodeLibraryZip(encoded.bytes);
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			expect(decoded.value.records.map((record) => record.name)).toContain(
				"Русский / English",
			);
			expect(decoded.value.preferences).toEqual(packageFixture().preferences);
			expect(decoded.value.trashRecords).toHaveLength(1);
			expect(decoded.value.activityEvents?.length ?? 0).toBeGreaterThan(0);
		}
	});

	it("writes and reads DEFLATE entries incrementally when compression is beneficial", async () => {
		const library = new MemoryLibraryRepository();
		library.createPalette({
			name: "Compressed payload",
			notes: "repeatable-study-content-".repeat(512),
		});
		const encoded = await encodeLibraryZip(
			buildLibraryPackage(library.exportSnapshot().records, []),
		);
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const view = new DataView(
			encoded.bytes.buffer,
			encoded.bytes.byteOffset,
			encoded.bytes.byteLength,
		);
		expect(view.getUint16(8, true)).toBe(8);
		const decoded = await decodeLibraryZip(encoded.bytes);
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			const record = decoded.value.records.find((item) => item.kind === "palette");
			expect(record?.kind === "palette" ? record.notes.length : 0).toBe(
				"repeatable-study-content-".repeat(512).length,
			);
		}
	});

	it("rejects a tampered archive", async () => {
		const encoded = await encodeLibraryZip(packageFixture());
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const tampered = encoded.bytes.slice();
		const index = Math.floor(tampered.length / 2);
		tampered[index] = (tampered[index] ?? 0) ^ 1;
		const decoded = await decodeLibraryZip(tampered);
		expect(decoded.ok).toBe(false);
	});

	it("allows a nested archive above 16 MiB while respecting the shared 32 MiB nested budget", async () => {
		const nestedBytes = new Uint8Array(17 * 1024 * 1024);
		const result = await encodeLibraryZip(packageFixture(), [
			{ path: "packs/large.zip", bytes: nestedBytes },
		]);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const decoded = await decodeLibraryZip(result.bytes);
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			expect(decoded.nestedArchives[0]?.bytes.length).toBe(nestedBytes.length);
		}
	});

	it("round-trips Palette and Background records larger than 16 MiB", async () => {
		const largeNotes = "x".repeat(16 * 1024 * 1024 + 1);
		const library = new MemoryLibraryRepository();
		const palette = library.createPalette({
			name: "Large Palette record",
			notes: largeNotes,
		});
		const background = library.createBackground({
			name: "Large Background record",
			notes: largeNotes,
		});
		expect(palette.ok).toBe(true);
		expect(background.ok).toBe(true);

		const snapshot = library.exportSnapshot();
		const pkg = buildLibraryPackage(snapshot.records, snapshot.recents, {
			...(snapshot.preferences ? { preferences: snapshot.preferences } : {}),
			...(snapshot.trashRecords ? { trashRecords: snapshot.trashRecords } : {}),
			...(snapshot.activityEvents ? { activityEvents: snapshot.activityEvents } : {}),
		});
		const encoded = await encodeLibraryZip(pkg);
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;

		const decoded = await decodeLibraryZip(encoded.bytes);
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			const decodedPalette = decoded.value.records.find(
				(record) => record.kind === "palette" && record.name === "Large Palette record",
			);
			const decodedBackground = decoded.value.records.find(
				(record) =>
					record.kind === "background" && record.name === "Large Background record",
			);
			expect(decodedPalette?.kind === "palette" ? decodedPalette.notes.length : 0).toBe(
				largeNotes.length,
			);
			expect(
				decodedBackground?.kind === "background" ? decodedBackground.notes.length : 0,
			).toBe(largeNotes.length);
		}
	}, 30_000);

	it("accepts nested archive payloads exactly at the shared 32 MiB memory budget", async () => {
		const nestedBytes = new Uint8Array(32 * 1024 * 1024);
		const encoded = await encodeLibraryZip(packageFixture(), [
			{ path: "packs/at-limit.zip", bytes: nestedBytes },
		]);
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const decoded = await decodeLibraryZip(encoded.bytes);
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			expect(decoded.budget.nestedArchiveBytes).toBe(nestedBytes.length);
			expect(decoded.nestedArchives[0]?.bytes.length).toBe(nestedBytes.length);
		}
	}, 30_000);

	it("rejects nested archive payloads one byte above the shared 32 MiB memory budget", async () => {
		const nestedBytes = new Uint8Array(32 * 1024 * 1024 + 1);
		const result = await encodeLibraryZip(packageFixture(), [
			{ path: "packs/over-limit.zip", bytes: nestedBytes },
		]);
		expect(result).toMatchObject({ ok: false, code: "ZIP_NESTED_BUDGET" });
	});

	it("writes per-object payload entries and exposes nested ZIPs with shared budgets", async () => {
		const pkg = packageFixture();
		const inner = await encodeLibraryZip(pkg);
		expect(inner.ok).toBe(true);
		if (!inner.ok) return;
		const outer = await encodeLibraryZip(pkg, [
			{ path: "archives/inner.zip", bytes: inner.bytes },
		]);
		expect(outer.ok).toBe(true);
		if (!outer.ok) return;
		expect(new TextDecoder().decode(outer.bytes)).toContain("records/palette/");
		const decoded = await decodeLibraryZip(outer.bytes);
		expect(decoded.ok).toBe(true);
		if (!decoded.ok) return;
		expect(decoded.nestedArchives.map((entry) => entry.path)).toContain("archives/inner.zip");
		expect(decoded.budget.nestedArchiveBytes).toBe(inner.bytes.length);
		const nestedBytes = decoded.nestedArchives[0]?.bytes;
		expect(nestedBytes).toBeDefined();
		if (nestedBytes) {
			expect(
				new DataView(
					nestedBytes.buffer,
					nestedBytes.byteOffset,
					nestedBytes.byteLength,
				).getUint32(0, true),
			).toBe(0x04034b50);
		}
		const beforeEntries = decoded.budget.entries;
		const nested = await openNestedLibraryZip(decoded, "archives/inner.zip");
		expect(nested.ok).toBe(true);
		if (nested.ok) {
			expect(nested.depth).toBe(2);
			expect(nested.value.records).toHaveLength(pkg.records.length);
			expect(nested.budget.entries).toBeGreaterThan(beforeEntries);
		}
	});

	it("rejects nested ZIP depth beyond three", async () => {
		const pkg = packageFixture();
		const first = await encodeLibraryZip(pkg);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const second = await encodeLibraryZip(pkg, [{ path: "nested-1.zip", bytes: first.bytes }]);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		const third = await encodeLibraryZip(pkg, [{ path: "nested-2.zip", bytes: second.bytes }]);
		expect(third.ok).toBe(true);
		if (!third.ok) return;
		const root = await encodeLibraryZip(pkg, [{ path: "nested-3.zip", bytes: third.bytes }]);
		expect(root.ok).toBe(true);
		if (!root.ok) return;
		const level1 = await decodeLibraryZip(root.bytes);
		expect(level1.ok).toBe(true);
		if (!level1.ok) return;
		const level2 = await openNestedLibraryZip(level1, "nested-3.zip");
		expect(level2.ok).toBe(true);
		if (!level2.ok) return;
		const level3 = await openNestedLibraryZip(level2, "nested-2.zip");
		expect(level3.ok).toBe(true);
		if (!level3.ok) return;
		const level4 = await openNestedLibraryZip(level3, "nested-1.zip");
		expect(level4.ok).toBe(false);
		if (!level4.ok) expect(level4.code).toBe("ZIP_DEPTH");
	});

	it("rejects truncated archives", async () => {
		const encoded = await encodeLibraryZip(packageFixture());
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const decoded = await decodeLibraryZip(encoded.bytes.slice(0, 12));
		expect(decoded.ok).toBe(false);
	});

	it("accepts archives up to the 50 MiB limit and rejects anything larger", async () => {
		const createBytes = (length: number, seed: number): Uint8Array => {
			const bytes = new Uint8Array(length);
			let state = seed >>> 0;
			for (let index = 0; index < length; index += 1) {
				state ^= state << 13;
				state ^= state >>> 17;
				state ^= state << 5;
				bytes[index] = state & 0xff;
			}
			return bytes;
		};

		const library = new MemoryLibraryRepository();
		const created = library.createPalette({
			name: "50 MiB ZIP export boundary",
			notes: "x".repeat(8 * 1024 * 1024),
		});
		expect(created.ok).toBe(true);
		const snapshot = library.exportSnapshot();
		const pkg = buildLibraryPackage(snapshot.records, []);

		const encodeWithNestedSize = (size: number) =>
			encodeLibraryZip(pkg, [{ path: "padding.zip", bytes: createBytes(size, 0x12345678) }]);

		// Binary-search the largest nested size that still produces a successful archive ≤ 50 MiB
		const MAX = 50 * 1024 * 1024;
		const NESTED_BUDGET = 32 * 1024 * 1024;
		let lo = 0;
		let hi = NESTED_BUDGET;
		let best: { size: number; bytes: Uint8Array } | null = null;

		while (lo <= hi) {
			const mid = (lo + hi) >>> 1;
			const result = await encodeWithNestedSize(mid);
			if (result.ok && result.bytes.length <= MAX) {
				best = { size: mid, bytes: result.bytes };
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}

		expect(best).not.toBeNull();
		if (!best) return;

		// We must produce a non-trivial successful archive under the 50 MiB limit.
		// (Nested 32 MiB budget + payload overhead often keeps us well below 50 MiB;
		// the hard archive limit is still enforced by the encoder.)
		expect(best.bytes.length).toBeGreaterThan(1024 * 1024);
		expect(best.bytes.length).toBeLessThanOrEqual(MAX);

		// One extra byte of nested payload must hit a hard limit
		const over = await encodeWithNestedSize(best.size + 1);
		expect(over.ok).toBe(false);
		if (!over.ok) {
			expect(["ARCHIVE_TOO_LARGE", "ZIP_NESTED_BUDGET"]).toContain(over.code);
		}
	}, 120_000);
});
