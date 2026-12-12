import { describe, expect, it } from "vitest";
import { MemoryLibraryRepository } from "../../../src/features/persistence/library-repository";
import { buildLibraryPackage } from "../../../src/features/persistence/package-format";
import { defaultLibraryPreferences } from "../../../src/features/persistence/types";
import {
	createZipImportBudget,
	decodeLibraryZip,
	encodeLibraryZip,
} from "../../../src/features/persistence/zip-container";

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit += 1) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
	const size = parts.reduce((total, part) => total + part.length, 0);
	const out = new Uint8Array(size);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

export interface RawZipEntry {
	readonly name: string;
	readonly data: Uint8Array;
	readonly method?: number;
	readonly flags?: number;
	/** Declared uncompressed size (defaults to data.length). */
	readonly declaredUncompressed?: number;
	readonly checksumOverride?: number;
}

/** Raw ZIP writer with explicit method/flags/declared-size control for hostile fixtures. */
function buildRawZip(entries: readonly RawZipEntry[]): Uint8Array {
	const chunks: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const entry of entries) {
		const nameBytes = encoder.encode(entry.name);
		const method = entry.method ?? 0;
		const flags = entry.flags ?? 0x0800;
		const declared = entry.declaredUncompressed ?? entry.data.length;
		const checksum = entry.checksumOverride ?? crc32(entry.data);
		const local = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, flags, true);
		lv.setUint16(8, method, true);
		lv.setUint32(14, checksum, true);
		lv.setUint32(18, entry.data.length, true);
		lv.setUint32(22, declared, true);
		lv.setUint16(26, nameBytes.length, true);
		local.set(nameBytes, 30);
		const cent = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(cent.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, flags, true);
		cv.setUint16(10, method, true);
		cv.setUint32(16, checksum, true);
		cv.setUint32(20, entry.data.length, true);
		cv.setUint32(24, declared, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		cent.set(nameBytes, 46);
		chunks.push(local, entry.data.slice());
		central.push(cent);
		offset += local.length + entry.data.length;
	}
	const centralBytes = concat(central);
	const end = new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, centralBytes.length, true);
	ev.setUint32(16, offset, true);
	return concat([...chunks, centralBytes, end]);
}

async function validManifestEntries(): Promise<{
	manifest: Uint8Array;
	recents: Uint8Array;
	record: Uint8Array;
	recordPath: string;
}> {
	const library = new MemoryLibraryRepository();
	library.createPalette({ name: "Interop palette" });
	const record = library.list("palette")[0];
	if (!record) throw new Error("fixture record missing");
	const recordBytes = encoder.encode(JSON.stringify(record));
	const recentsBytes = encoder.encode("[]");
	const manifestObject = {
		format: "2esds-zip",
		version: 1,
		packageManifest: {
			schemaVersion: 1,
			packageId: "pkg-interop",
			createdAt: 1765152000000,
		},
		entries: [
			{
				kind: "palette",
				id: record.id,
				schemaVersion: record.schemaVersion,
				path: `records/palette/${record.id}.json`,
				byteSize: recordBytes.length,
				sha256: await sha256Hex(recordBytes),
			},
		],
		preferences: defaultLibraryPreferences(),
		trashRecords: [],
		activityEvents: [],
		recents: {
			path: "recents.json",
			byteSize: recentsBytes.length,
			sha256: await sha256Hex(recentsBytes),
		},
	};
	return {
		manifest: encoder.encode(JSON.stringify(manifestObject)),
		recents: recentsBytes,
		record: recordBytes,
		recordPath: `records/palette/${record.id}.json`,
	};
}

describe("P1-F: ZIP interoperability fixtures", () => {
	it("decodes a handcrafted STORE-only valid package end-to-end", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(true);
		if (!decoded.ok) return;
		expect(decoded.value.records).toHaveLength(1);
		expect(decoded.diagnostics).toHaveLength(0);
	});

	it("real encoder picks STORE for small payloads and round-trips them", async () => {
		const library = new MemoryLibraryRepository();
		library.createPalette({ name: "Tiny" });
		const snapshot = library.exportSnapshot();
		const encoded = await encodeLibraryZip(
			buildLibraryPackage(snapshot.records, snapshot.recents),
		);
		expect(encoded.ok).toBe(true);
		if (!encoded.ok) return;
		const view = new DataView(
			encoded.bytes.buffer,
			encoded.bytes.byteOffset,
			encoded.bytes.byteLength,
		);
		const methods = new Set<number>();
		let cursor = 0;
		while (cursor + 4 <= view.byteLength && view.getUint32(cursor, true) === 0x04034b50) {
			methods.add(view.getUint16(cursor + 8, true));
			const nameLength = view.getUint16(cursor + 26, true);
			const extraLength = view.getUint16(cursor + 28, true);
			const compressedSize = view.getUint32(cursor + 18, true);
			cursor += 30 + nameLength + extraLength + compressedSize;
		}
		expect(methods.has(0)).toBe(true);
		const decoded = await decodeLibraryZip(encoded.bytes);
		expect(decoded.ok).toBe(true);
	});

	it("rejects a CRC mismatch with a typed failure", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest, checksumOverride: 0xdeadbeef },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(false);
		if (decoded.ok) return;
		expect(decoded.code).toBe("ZIP_INVALID");
		expect(decoded.message).toMatch(/CRC/i);
	});

	it("rejects encrypted and data-descriptor flag combinations with ZIP_FEATURE", async () => {
		const f = await validManifestEntries();
		for (const flags of [0x0001, 0x0008]) {
			const bytes = buildRawZip([
				{ name: "manifest.json", data: f.manifest, flags },
				{ name: "recents.json", data: f.recents },
				{ name: f.recordPath, data: f.record },
			]);
			const decoded = await decodeLibraryZip(bytes);
			expect(decoded.ok).toBe(false);
			if (!decoded.ok) {
				expect(decoded.code).toBe("ZIP_FEATURE");
			}
		}
	});

	it("rejects unsupported compression methods with ZIP_FEATURE", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest, method: 12 },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_FEATURE");
	});

	it("treats case-colliding paths as distinct entries without aliasing payloads", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
			{ name: f.recordPath.toUpperCase(), data: encoder.encode('{"evil":true}') },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(true);
		if (!decoded.ok) return;
		expect(decoded.value.records).toHaveLength(1);
		expect(
			decoded.diagnostics.some(
				(d) => d.code === "UNLISTED_ENTRY" && d.path === f.recordPath.toUpperCase(),
			),
		).toBe(true);
	});

	it("rejects duplicate entry names with ZIP_PATH", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "manifest.json", data: f.manifest },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_PATH");
	});

	it("rejects traversal entry names with ZIP_PATH", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "../escape.json", data: f.record },
		]);
		const decoded = await decodeLibraryZip(bytes);
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_PATH");
	});

	it("rejects truncated central directories with a typed failure", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const decoded = await decodeLibraryZip(bytes.slice(0, bytes.length - 10));
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_END");
	});

	it("gives a typed diagnostic for ZIP64 placeholder counts", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const patched = bytes.slice();
		const endOffset = bytes.length - 22;
		const view = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
		view.setUint16(endOffset + 8, 0xffff, true);
		view.setUint16(endOffset + 10, 0xffff, true);
		const decoded = await decodeLibraryZip(patched);
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_ENTRY_LIMIT");
	});

	it("gives a typed diagnostic for ZIP64 placeholder offsets", async () => {
		const f = await validManifestEntries();
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
		]);
		const patched = bytes.slice();
		const endOffset = bytes.length - 22;
		const view = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
		view.setUint32(endOffset + 12, 0xffffffff, true);
		view.setUint32(endOffset + 16, 0xffffffff, true);
		const decoded = await decodeLibraryZip(patched);
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_DIRECTORY");
	});

	it("rejects a declared-size zip bomb above the 150 MiB tree budget", async () => {
		const f = await validManifestEntries();
		const fifteenMiB = 15 * 1024 * 1024;
		const bombEntries: RawZipEntry[] = [];
		for (let i = 0; i < 11; i += 1) {
			bombEntries.push({
				name: `records/palette/bomb-${i}.json`,
				data: encoder.encode("0123456789"),
				method: 8,
				declaredUncompressed: fifteenMiB,
			});
		}
		const bytes = buildRawZip([
			{ name: "manifest.json", data: f.manifest },
			{ name: "recents.json", data: f.recents },
			{ name: f.recordPath, data: f.record },
			...bombEntries,
		]);
		const decoded = await decodeLibraryZip(bytes, createZipImportBudget());
		expect(decoded.ok).toBe(false);
		if (!decoded.ok) expect(decoded.code).toBe("ZIP_BOMB");
	});

	it("accepts exactly 150 MiB of declared tree output before later content validation", async () => {
		const entries: RawZipEntry[] = Array.from({ length: 10 }, (_, index) => ({
			name: `objects/entry-${index}.bin`,
			data: Uint8Array.of(index),
			method: 8,
			declaredUncompressed: 15 * 1024 * 1024,
		}));
		const decoded = await decodeLibraryZip(buildRawZip(entries));
		expect(decoded).toMatchObject({ ok: false, code: "ZIP_MANIFEST" });
	});

	it("rejects the 150 MiB tree budget when exceeded by one byte", async () => {
		const entries: RawZipEntry[] = Array.from({ length: 10 }, (_, index) => ({
			name: `objects/entry-${index}.bin`,
			data: Uint8Array.of(index),
			method: 8,
			declaredUncompressed: 15 * 1024 * 1024 + (index === 9 ? 1 : 0),
		}));
		const decoded = await decodeLibraryZip(buildRawZip(entries));
		expect(decoded).toMatchObject({ ok: false, code: "ZIP_BOMB" });
	});

	it("accepts 10,000 entries at the ZIP tree limit", async () => {
		const entries: RawZipEntry[] = Array.from({ length: 10_000 }, (_, index) => ({
			name: `objects/entry-${index}.bin`,
			data: Uint8Array.of(index & 0xff),
		}));
		const decoded = await decodeLibraryZip(buildRawZip(entries));
		expect(decoded).toMatchObject({ ok: false, code: "ZIP_MANIFEST" });
	}, 30_000);

	it("rejects the 10,001st entry in the ZIP tree", async () => {
		const entries: RawZipEntry[] = Array.from({ length: 10_001 }, (_, index) => ({
			name: `objects/entry-${index}.bin`,
			data: Uint8Array.of(index & 0xff),
		}));
		const decoded = await decodeLibraryZip(buildRawZip(entries));
		expect(decoded).toMatchObject({ ok: false, code: "ZIP_ENTRY_LIMIT" });
	}, 30_000);

	it("accepts a valid 50 MiB archive at the size boundary and rejects 50 MiB plus one byte", async () => {
		const name = "boundary.bin";
		const overhead = 30 + encoder.encode(name).length + 46 + encoder.encode(name).length + 22;
		const atLimitBytes = buildRawZip([
			{ name, data: new Uint8Array(50 * 1024 * 1024 - overhead) },
		]);
		expect(atLimitBytes.length).toBe(50 * 1024 * 1024);
		const atLimit = await decodeLibraryZip(atLimitBytes);
		expect(atLimit).toMatchObject({ ok: false, code: "ZIP_MANIFEST" });

		const overLimitBytes = buildRawZip([
			{ name, data: new Uint8Array(50 * 1024 * 1024 - overhead + 1) },
		]);
		expect(overLimitBytes.length).toBe(50 * 1024 * 1024 + 1);
		const overLimit = await decodeLibraryZip(overLimitBytes);
		expect(overLimit).toMatchObject({ ok: false, code: "ARCHIVE_SIZE" });
	}, 30_000);
});
