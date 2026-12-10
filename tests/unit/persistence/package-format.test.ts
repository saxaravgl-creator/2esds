import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";
import {
	buildLibraryPackage,
	integrityHash,
	parseLibraryPackage,
	isLibraryPreferences,
	utf8ByteLength,
	zipContainerStatus,
} from "../../../src/features/persistence/package-format";
import type { LibraryRecord } from "../../../src/features/persistence/types";

describe("library package format", () => {
	it("builds and parses a logical package with integrity entries", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		repo.createBackground({ name: "B1" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		expect(pkg.manifest.entries.length).toBe(2);
		const parsed = parseLibraryPackage(pkg);
		expect(parsed.ok).toBe(true);
	});

	it("accepts independent layout preferences and rejects unsupported layout values", () => {
		const repo = new MemoryLibraryRepository();
		repo.setPreferences("palette", { layout: "list", density: "compact" });
		const preferences = repo.exportSnapshot().preferences;
		expect(isLibraryPreferences(preferences)).toBe(true);
		expect(
			isLibraryPreferences({
				...preferences,
				palette: { ...preferences.palette, layout: "columns" },
			}),
		).toBe(false);
	});

	// prettier-ignore
	it("uses standard SHA-256 for new manifest integrity tokens", () => {
		expect(integrityHash("abc")).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "SHA-256" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		expect(pkg.manifest.entries[0]?.integrityAlgorithm).toBe("SHA-256");
		expect(pkg.manifest.entries[0]?.integrityToken).toMatch(/^[a-f0-9]{64}$/);
		expect(parseLibraryPackage(pkg).ok).toBe(true);
	});

	// prettier-ignore
	it("continues to read legacy FNV-1a manifests without an algorithm marker", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "Legacy package" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const legacy = {
			...pkg,
			manifest: {
				...pkg.manifest,
				entries: pkg.manifest.entries.map((entry) => {
					const body =
						JSON.stringify(pkg.records.find((record) => record.id === entry.stableId)) ?? "";
					let hash = 0x811c9dc5;
					for (let i = 0; i < body.length; i += 1) {
						hash ^= body.charCodeAt(i);
						hash = Math.imul(hash, 0x01000193);
					}
					const { integrityAlgorithm: _algorithm, ...legacyEntry } = entry;
					return {
						...legacyEntry,
						integrityToken: (hash >>> 0).toString(16).padStart(8, "0"),
					};
				}),
			},
		};
		expect(parseLibraryPackage(legacy).ok).toBe(true);
	});

	it("records UTF-8 byte sizes for non-ASCII payloads", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "Русский 🎨" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const record = pkg.records[0];
		const entry = pkg.manifest.entries[0];
		expect(record).toBeDefined();
		expect(entry?.byteSize).toBe(utf8ByteLength(JSON.stringify(record)));
		expect(parseLibraryPackage(pkg).ok).toBe(true);
	});

	it("detects tampering with preferences, trash and activity metadata", () => {
		const repo = new MemoryLibraryRepository();
		repo.setPreferences("palette", { density: "compact" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, [], repo.exportSnapshot());
		const tampered = {
			...pkg,
			preferences: {
				...pkg.preferences,
				palette: { ...pkg.preferences!.palette, density: "large" },
			},
		};
		expect(parseLibraryPackage(tampered)).toMatchObject({ ok: false, code: "STATE_INTEGRITY" });
	});

	it("detects integrity mismatch", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const tampered = {
			...pkg,
			records: pkg.records.map((record) =>
				record.kind === "palette" ? { ...record, name: "Hacked" } : record,
			),
		};
		const parsed = parseLibraryPackage(tampered);
		expect(parsed.ok).toBe(false);
	});

	it("rejects a manifest that omits a payload record", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const malformed = {
			...pkg,
			manifest: { ...pkg.manifest, entries: [] },
		};
		expect(parseLibraryPackage(malformed)).toMatchObject({
			ok: false,
			code: "MANIFEST_ENTRIES",
		});
	});

	it("rejects a manifest entry whose path does not match its record", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const malformed = {
			...pkg,
			manifest: {
				...pkg.manifest,
				entries: pkg.manifest.entries.map((entry) => ({
					...entry,
					relativePath: "../outside.json",
				})),
			},
		};
		expect(parseLibraryPackage(malformed)).toMatchObject({
			ok: false,
			code: "MANIFEST_MISMATCH",
		});
	});

	it("rejects duplicate payload records of the same kind and ID", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "P1" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const record = pkg.records[0];
		const entry = pkg.manifest.entries[0];
		const malformed = {
			...pkg,
			records: [record, record],
			manifest: { ...pkg.manifest, entries: [entry, entry] },
		};
		expect(parseLibraryPackage(malformed)).toMatchObject({
			ok: false,
			code: "DUPLICATE_RECORD",
		});
	});

	it("accepts schema v0 records for the migration pipeline", () => {
		const repo = new MemoryLibraryRepository();
		repo.createPalette({ name: "Legacy" });
		const current = repo.exportSnapshot().records[0];
		if (!current || current.kind !== "palette") throw new Error("Expected palette fixture");
		const {
			favorite: _favorite,
			trashedAt: _trashedAt,
			tags: _tags,
			...legacyFields
		} = current;
		const legacyRecord = { ...legacyFields, schemaVersion: 0 } as LibraryRecord;
		const pkg = buildLibraryPackage([legacyRecord], []);
		expect(parseLibraryPackage(pkg).ok).toBe(true);
	});

	it("rejects malformed recent-event payloads", () => {
		const repo = new MemoryLibraryRepository();
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		const malformed = {
			...pkg,
			recents: [
				{
					id: "evt-1",
					recordId: "p-1",
					kind: "palette",
					eventType: "open",
					at: "yesterday",
				},
			],
		};
		expect(parseLibraryPackage(malformed)).toMatchObject({
			ok: false,
			code: "RECENTS_SHAPE",
		});
	});

	it("reports the zero-dependency STORE ZIP container as available", () => {
		expect(zipContainerStatus()).toMatchObject({
			implemented: true,
			method: "STORE+DEFLATE",
		});
	});
});

describe("package includes categories", () => {
	it("manifest entries cover category records", () => {
		const repo = new MemoryLibraryRepository();
		repo.createCategory({ name: "Cat", ownerKind: "palette" });
		repo.createPalette({ name: "P" });
		const pkg = buildLibraryPackage(repo.exportSnapshot().records, []);
		expect(pkg.manifest.entries.some((e) => e.type === "category")).toBe(true);
		expect(pkg.records.some((r) => r.kind === "category")).toBe(true);
	});
});
