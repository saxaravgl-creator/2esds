import type { EsdsLibraryPackage, PackageManifest } from "./package-format";
import {
	defaultLibraryPreferences,
	type ActivityEvent,
	type LibraryPreferences,
	type TrashRecord,
} from "./types";
import {
	buildLibraryPackage,
	isLibraryRecord,
	isRecentEvent,
	parseLibraryPackage,
} from "./package-format";

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;
// Bounds metadata entries only. Palette/Background/category records use the shared 150 MiB package budget.
const MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
const MAX_NESTED_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_NESTING_DEPTH = 3;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const MANIFEST_PATH = "manifest.json";
const LEGACY_PACKAGE_PATH = "library.json";
const RECENTS_PATH = "recents.json";

export interface ZipPackageError {
	readonly ok: false;
	readonly code: string;
	readonly message: string;
}
export interface ZipPackageSuccess {
	readonly ok: true;
	readonly bytes: Uint8Array;
}
export interface ZipEntryDiagnostic {
	readonly path: string;
	readonly code: string;
	readonly message: string;
}
export interface ZipImportBudget {
	entries: number;
	uncompressedBytes: number;
	nestedArchiveBytes?: number;
}
export interface NestedZipArchive {
	readonly path: string;
	readonly bytes: Uint8Array;
}
export interface ParsedZipPackage {
	readonly ok: true;
	readonly value: EsdsLibraryPackage;
	readonly diagnostics: readonly ZipEntryDiagnostic[];
	readonly nestedArchives: readonly NestedZipArchive[];
	readonly budget: ZipImportBudget;
	readonly depth: number;
}

interface ZipObjectManifestEntry {
	readonly kind: "palette" | "background" | "category";
	readonly id: string;
	readonly schemaVersion: number;
	readonly path: string;
	readonly byteSize: number;
	readonly sha256: string;
}
interface ZipPayloadManifest {
	readonly format: "2esds-zip";
	readonly version: 1;
	readonly packageManifest: PackageManifest;
	readonly entries: readonly ZipObjectManifestEntry[];
	readonly preferences: LibraryPreferences;
	readonly trashRecords: readonly TrashRecord[];
	readonly activityEvents: readonly ActivityEvent[];
	readonly recents: {
		readonly path: string;
		readonly byteSize: number;
		readonly sha256: string;
	};
}
interface CentralEntry {
	readonly name: string;
	readonly method: number;
	readonly flags: number;
	readonly checksum: number;
	readonly compressedSize: number;
	readonly uncompressedSize: number;
	readonly localOffset: number;
	readonly externalAttributes: number;
	readonly isDirectory: boolean;
}

export function createZipImportBudget(): ZipImportBudget {
	return { entries: 0, uncompressedBytes: 0, nestedArchiveBytes: 0 };
}
function fail(code: string, message: string): ZipPackageError {
	return { ok: false, code, message };
}
function write16(view: DataView, offset: number, value: number): void {
	view.setUint16(offset, value, true);
}
function write32(view: DataView, offset: number, value: number): void {
	view.setUint32(offset, value >>> 0, true);
}
function read16(view: DataView, offset: number): number {
	return view.getUint16(offset, true);
}
function read32(view: DataView, offset: number): number {
	return view.getUint32(offset, true);
}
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
async function sha256(bytes: Uint8Array): Promise<string> {
	if (!crypto?.subtle) throw new Error("Web Crypto SHA-256 is unavailable");
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
function concat(parts: readonly Uint8Array[]): Uint8Array {
	const size = parts.reduce((total, part) => total + part.length, 0);
	const result = new Uint8Array(size);
	let offset = 0;
	for (const part of parts) {
		result.set(part, offset);
		offset += part.length;
	}
	return result;
}

/** Compress in bounded chunks; STORE remains the fallback when compression is unavailable or larger. */
// prettier-ignore
async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
	if (typeof CompressionStream === "undefined") return null;
	try {
		const source = new ReadableStream<Uint8Array>({
			start(controller) {
				for (let offset = 0; offset < data.length; offset += 64 * 1024) {
					controller.enqueue(data.subarray(offset, Math.min(offset + 64 * 1024, data.length)));
				}
				controller.close();
			},
		});
		const reader = source.pipeThrough(new CompressionStream("deflate-raw")).getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				total += value.length;
				if (total >= data.length) {
					await reader.cancel();
					return null;
				}
				chunks.push(value);
			}
		} finally {
			reader.releaseLock();
		}
		return total > 0 ? concat(chunks) : null;
	} catch {
		return null;
	}
}

/** Inflate raw DEFLATE incrementally and enforce the declared output size while reading. */
// prettier-ignore
async function inflateRaw(data: Uint8Array, expectedSize: number): Promise<Uint8Array> {
	if (typeof DecompressionStream === "undefined") {
		throw new Error("This runtime does not support DEFLATE ZIP entries");
	}
	const source = new ReadableStream<Uint8Array>({
		start(controller) {
			for (let offset = 0; offset < data.length; offset += 64 * 1024) {
				controller.enqueue(data.subarray(offset, Math.min(offset + 64 * 1024, data.length)));
			}
			controller.close();
		},
	});
	let decompressor: DecompressionStream;
	try {
		decompressor = new DecompressionStream("deflate-raw");
	} catch {
		throw new Error("This runtime does not support raw DEFLATE decompression");
	}
	const reader = source.pipeThrough(decompressor).getReader();
	const output = new Uint8Array(expectedSize);
	let offset = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (offset + value.length > expectedSize) {
				await reader.cancel();
				throw new Error("DEFLATE output exceeds the declared uncompressed size");
			}
			output.set(value, offset);
			offset += value.length;
		}
	} finally {
		reader.releaseLock();
	}
	if (offset !== expectedSize) {
		throw new Error("DEFLATE output does not match the declared uncompressed size");
	}
	return output;
}
// prettier-ignore
function makeLocal(
	name: Uint8Array,
	compressed: Uint8Array,
	uncompressedSize: number,
	checksum: number,
	method: number,
): Uint8Array {
	const header = new Uint8Array(30 + name.length);
	const view = new DataView(header.buffer);
	write32(view, 0, 0x04034b50);
	write16(view, 4, 20);
	write16(view, 6, 0x0800);
	write16(view, 8, method);
	write16(view, 10, 0);
	write16(view, 12, 0x21);
	write32(view, 14, checksum);
	write32(view, 18, compressed.length);
	write32(view, 22, uncompressedSize);
	write16(view, 26, name.length);
	write16(view, 28, 0);
	header.set(name, 30);
	return header;
}
// prettier-ignore
function makeCentral(
	name: Uint8Array,
	compressed: Uint8Array,
	uncompressedSize: number,
	checksum: number,
	offset: number,
	method: number,
): Uint8Array {
	const header = new Uint8Array(46 + name.length);
	const view = new DataView(header.buffer);
	write32(view, 0, 0x02014b50);
	write16(view, 4, 20);
	write16(view, 6, 20);
	write16(view, 8, 0x0800);
	write16(view, 10, method);
	write16(view, 12, 0);
	write16(view, 14, 0x21);
	write32(view, 16, checksum);
	write32(view, 20, compressed.length);
	write32(view, 24, uncompressedSize);
	write16(view, 28, name.length);
	write16(view, 30, 0);
	write16(view, 32, 0);
	write16(view, 34, 0);
	write16(view, 36, 0);
	write32(view, 38, 0);
	write32(view, 42, offset);
	header.set(name, 46);
	return header;
}
function makeEnd(count: number, centralSize: number, centralOffset: number): Uint8Array {
	const bytes = new Uint8Array(22);
	const view = new DataView(bytes.buffer);
	write32(view, 0, 0x06054b50);
	write16(view, 4, 0);
	write16(view, 6, 0);
	write16(view, 8, count);
	write16(view, 10, count);
	write32(view, 12, centralSize);
	write32(view, 16, centralOffset);
	write16(view, 20, 0);
	return bytes;
}
function recordPath(kind: ZipObjectManifestEntry["kind"], id: string): string {
	return `records/${kind}/${encodeURIComponent(id)}.json`;
}
function safeName(name: string): boolean {
	const normalized = name.endsWith("/") ? name.slice(0, -1) : name;
	return (
		normalized.length > 0 &&
		!normalized.startsWith("/") &&
		!normalized.startsWith("\\") &&
		!normalized.split("/").some((part) => part === ".." || part === "." || part.length === 0) &&
		!normalized.includes("\\") &&
		!/^[a-zA-Z]:/.test(normalized)
	);
}
function findEnd(view: DataView): number {
	const min = Math.max(0, view.byteLength - 65_557);
	for (let offset = view.byteLength - 22; offset >= min; offset -= 1) {
		if (read32(view, offset) === 0x06054b50) return offset;
	}
	return -1;
}

export async function encodeLibraryZip(
	pkg: EsdsLibraryPackage,
	nestedArchives: readonly NestedZipArchive[] = [],
): Promise<ZipPackageSuccess | ZipPackageError> {
	const validated = parseLibraryPackage(pkg);
	if (!validated.ok) return fail(validated.code, validated.message);
	const normalized = buildLibraryPackage(validated.value.records, validated.value.recents, {
		preferences: validated.value.preferences ?? defaultLibraryPreferences(),
		trashRecords: validated.value.trashRecords ?? [],
		activityEvents: validated.value.activityEvents ?? [],
	});
	type ZipWriteFile =
		| { readonly name: string; readonly data: Uint8Array }
		| {
				readonly name: string;
				readonly record: EsdsLibraryPackage["records"][number];
				readonly expected: ZipObjectManifestEntry;
		  };
	const recordFiles: Extract<ZipWriteFile, { record: unknown }>[] = [];
	const manifestEntries: ZipObjectManifestEntry[] = [];
	let totalSize = 0;
	for (const record of normalized.records) {
		const path = recordPath(record.kind, record.id);
		const data = encoder.encode(JSON.stringify(record));
		totalSize += data.length;
		if (totalSize > MAX_UNCOMPRESSED_BYTES) {
			return fail("PACKAGE_TOO_LARGE", "Package exceeds the total uncompressed size limit");
		}
		const entry: ZipObjectManifestEntry = {
			kind: record.kind,
			id: record.id,
			schemaVersion: record.schemaVersion,
			path,
			byteSize: data.length,
			sha256: await sha256(data),
		};
		recordFiles.push({ name: path, record, expected: entry });
		manifestEntries.push(entry);
	}
	const recentsBytes = encoder.encode(JSON.stringify(normalized.recents));
	if (recentsBytes.length > MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES) {
		return fail("ZIP_ENTRY_SIZE", "The recents payload exceeds the 16 MiB per-entry limit");
	}
	totalSize += recentsBytes.length;
	if (totalSize > MAX_UNCOMPRESSED_BYTES) {
		return fail("PACKAGE_TOO_LARGE", "Package exceeds the total uncompressed size limit");
	}
	const manifest: ZipPayloadManifest = {
		format: "2esds-zip",
		version: 1,
		packageManifest: normalized.manifest,
		entries: manifestEntries,
		preferences: normalized.preferences ?? defaultLibraryPreferences(),
		trashRecords: normalized.trashRecords ?? [],
		activityEvents: normalized.activityEvents ?? [],
		recents: {
			path: RECENTS_PATH,
			byteSize: recentsBytes.length,
			sha256: await sha256(recentsBytes),
		},
	};
	const manifestBytes = encoder.encode(JSON.stringify(manifest));
	if (manifestBytes.length > MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES) {
		return fail("ZIP_ENTRY_SIZE", "The ZIP manifest exceeds the 16 MiB per-entry limit");
	}
	totalSize += manifestBytes.length;
	const nestedFiles: { name: string; data: Uint8Array }[] = [];
	let nestedArchiveBytes = 0;
	const usedPaths = new Set([
		MANIFEST_PATH,
		RECENTS_PATH,
		...manifestEntries.map((entry) => entry.path),
	]);
	for (const nested of nestedArchives) {
		if (
			!safeName(nested.path) ||
			!nested.path.toLowerCase().endsWith(".zip") ||
			usedPaths.has(nested.path)
		) {
			return fail("ZIP_NESTED_PATH", "Nested ZIP path is unsafe or duplicated");
		}
		usedPaths.add(nested.path);
		nestedArchiveBytes += nested.bytes.length;
		if (nestedArchiveBytes > MAX_NESTED_ARCHIVE_BYTES) {
			return fail("ZIP_NESTED_BUDGET", "Nested ZIP payloads exceed the 32 MiB memory budget");
		}
		totalSize += nested.bytes.length;
		nestedFiles.push({ name: nested.path, data: nested.bytes });
	}
	if (totalSize > MAX_UNCOMPRESSED_BYTES) {
		return fail("PACKAGE_TOO_LARGE", "Package exceeds the total uncompressed size limit");
	}
	const files: ZipWriteFile[] = [
		{ name: MANIFEST_PATH, data: manifestBytes },
		{ name: RECENTS_PATH, data: recentsBytes },
		...recordFiles,
		...nestedFiles,
	];
	if (files.length > MAX_ENTRIES) {
		return fail("ENTRY_LIMIT", "ZIP exceeds the 10,000-entry limit");
	}
	let output = new Uint8Array(64 * 1024);
	let offset = 0;
	const append = (part: Uint8Array): boolean => {
		const required = offset + part.length;
		if (required > MAX_ARCHIVE_BYTES) return false;
		if (required > output.length) {
			let capacity = output.length;
			while (capacity < required) {
				capacity = Math.min(MAX_ARCHIVE_BYTES, capacity * 2);
			}
			const expanded = new Uint8Array(capacity);
			expanded.set(output.subarray(0, offset));
			output = expanded;
		}
		output.set(part, offset);
		offset = required;
		return true;
	};
	const central: Uint8Array[] = [];
	for (const file of files) {
		let data: Uint8Array;
		if ("record" in file) {
			data = encoder.encode(JSON.stringify(file.record));
			if (
				data.length !== file.expected.byteSize ||
				(await sha256(data)) !== file.expected.sha256
			) {
				return fail(
					"ZIP_SOURCE_CHANGED",
					"Library records changed while the ZIP archive was being prepared",
				);
			}
		} else {
			data = file.data;
		}
		if (
			!("record" in file) &&
			!file.name.toLowerCase().endsWith(".zip") &&
			data.length > MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES
		) {
			return fail("ZIP_ENTRY_SIZE", "A ZIP metadata entry exceeds the 16 MiB metadata limit");
		}
		const name = encoder.encode(file.name);
		const checksum = crc32(data);
		const compressed = await deflateRaw(data);
		if (crc32(data) !== checksum) {
			return fail(
				"ZIP_SOURCE_CHANGED",
				"ZIP source bytes changed while compression was in progress",
			);
		}
		const method = compressed && compressed.length < data.length ? 8 : 0;
		const payload = method === 8 && compressed ? compressed : data;
		const localOffset = offset;
		const localHeader = makeLocal(name, payload, data.length, checksum, method);
		if (!append(localHeader) || !append(payload)) {
			return fail("ARCHIVE_TOO_LARGE", "ZIP archive exceeds 50 MiB");
		}
		central.push(makeCentral(name, payload, data.length, checksum, localOffset, method));
	}
	const centralOffset = offset;
	const centralBytes = concat(central);
	if (
		!append(centralBytes) ||
		!append(makeEnd(files.length, centralBytes.length, centralOffset))
	) {
		return fail("ARCHIVE_TOO_LARGE", "ZIP archive exceeds 50 MiB");
	}
	return { ok: true, bytes: output.subarray(0, offset) };
}

function isRecordKind(value: unknown): value is ZipObjectManifestEntry["kind"] {
	return value === "palette" || value === "background" || value === "category";
}

/** Strict reader for STORE and DEFLATE ZIP entries with shared nested-archive budgets. */
export async function decodeLibraryZip(
	input: ArrayBuffer | Uint8Array,
	budget: ZipImportBudget = createZipImportBudget(),
	depth = 1,
): Promise<ParsedZipPackage | ZipPackageError> {
	if (depth > MAX_NESTING_DEPTH) {
		return fail("ZIP_DEPTH", "Nested ZIP depth exceeds the maximum of 3");
	}
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (bytes.length < 22 || bytes.length > MAX_ARCHIVE_BYTES) {
		return fail("ARCHIVE_SIZE", "ZIP size is outside the supported limits");
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const endOffset = findEnd(view);
	if (endOffset < 0) return fail("ZIP_END", "ZIP end record was not found");
	const entryCount = read16(view, endOffset + 10);
	const centralSize = read32(view, endOffset + 12);
	const centralOffset = read32(view, endOffset + 16);
	const commentLength = read16(view, endOffset + 20);
	if (
		read16(view, endOffset + 4) !== 0 ||
		read16(view, endOffset + 6) !== 0 ||
		read16(view, endOffset + 8) !== entryCount ||
		entryCount < 1 ||
		endOffset + 22 + commentLength !== bytes.length ||
		centralOffset + centralSize !== endOffset
	) {
		return fail("ZIP_DIRECTORY", "ZIP directory metadata is invalid");
	}
	budget.entries += entryCount;
	if (budget.entries > MAX_ENTRIES) {
		return fail("ZIP_ENTRY_LIMIT", "Nested ZIP tree exceeds 10,000 entries");
	}
	let cursor = centralOffset;
	const entries = new Map<string, CentralEntry>();
	try {
		for (let index = 0; index < entryCount; index += 1) {
			if (cursor + 46 > endOffset || read32(view, cursor) !== 0x02014b50) {
				return fail("ZIP_CENTRAL", "Invalid central directory entry");
			}
			const flags = read16(view, cursor + 8);
			const method = read16(view, cursor + 10);
			const diskStart = read16(view, cursor + 34);
			const checksum = read32(view, cursor + 16);
			const compressedSize = read32(view, cursor + 20);
			const uncompressedSize = read32(view, cursor + 24);
			const nameLength = read16(view, cursor + 28);
			const extraLength = read16(view, cursor + 30);
			const entryCommentLength = read16(view, cursor + 32);
			const externalAttributes = read32(view, cursor + 38);
			const localOffset = read32(view, cursor + 42);
			const next = cursor + 46 + nameLength + extraLength + entryCommentLength;
			if (
				next > endOffset ||
				diskStart !== 0 ||
				(flags & 1) !== 0 ||
				(flags & 0x0008) !== 0 ||
				(flags & ~(0x0800 | (method === 8 ? 0x0006 : 0))) !== 0 ||
				(method !== 0 && method !== 8) ||
				(method === 0 && compressedSize !== uncompressedSize)
			) {
				return fail(
					"ZIP_FEATURE",
					"Encrypted, descriptor-based, multi-disk or unsupported compression ZIP entries are not supported",
				);
			}
			const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
			if (!safeName(name) || entries.has(name)) {
				return fail("ZIP_PATH", "ZIP contains an unsafe or duplicate path");
			}
			const fileType = (externalAttributes >>> 16) & 0xf000;
			if (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) {
				return fail("ZIP_FILE_TYPE", "ZIP contains a symbolic link or special file");
			}
			const isDirectory = name.endsWith("/");
			if (isDirectory && uncompressedSize !== 0) {
				return fail("ZIP_DIRECTORY_ENTRY", "ZIP directory entries must be empty");
			}
			if (!isDirectory && name.toLowerCase().endsWith(".zip")) {
				const nestedBytes = (budget.nestedArchiveBytes ?? 0) + uncompressedSize;
				if (nestedBytes > MAX_NESTED_ARCHIVE_BYTES) {
					return fail(
						"ZIP_NESTED_BUDGET",
						"Nested ZIP payloads exceed the 32 MiB memory budget",
					);
				}
				budget.nestedArchiveBytes = nestedBytes;
			}
			budget.uncompressedBytes += uncompressedSize;
			if (budget.uncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
				return fail("ZIP_BOMB", "Nested ZIP tree exceeds 150 MiB uncompressed");
			}
			entries.set(name, {
				name,
				method,
				flags,
				checksum,
				compressedSize,
				uncompressedSize,
				localOffset,
				externalAttributes,
				isDirectory,
			});
			cursor = next;
		}
		if (cursor !== endOffset || entries.size !== entryCount) {
			return fail("ZIP_DIRECTORY", "ZIP central directory size mismatch");
		}
		const ranges: { start: number; end: number; name: string }[] = [];
		const localRanges = new Map<string, { start: number; finish: number }>();
		for (const entry of entries.values()) {
			const offset = entry.localOffset;
			if (offset + 30 > centralOffset || read32(view, offset) !== 0x04034b50) {
				throw new Error("Invalid local ZIP header");
			}
			const flags = read16(view, offset + 6);
			const method = read16(view, offset + 8);
			const nameLength = read16(view, offset + 26);
			const extraLength = read16(view, offset + 28);
			const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
			const start = offset + 30 + nameLength + extraLength;
			const finish = start + entry.compressedSize;
			if (
				flags !== entry.flags ||
				method !== entry.method ||
				name !== entry.name ||
				read32(view, offset + 14) !== entry.checksum ||
				read32(view, offset + 18) !== entry.compressedSize ||
				read32(view, offset + 22) !== entry.uncompressedSize ||
				finish > centralOffset
			) {
				throw new Error("Local ZIP header does not match central directory");
			}
			ranges.push({ start: offset, end: finish, name: entry.name });
			localRanges.set(entry.name, { start, finish });
		}
		ranges.sort((a, b) => a.start - b.start);
		for (let index = 1; index < ranges.length; index += 1) {
			const current = ranges[index];
			const previous = ranges[index - 1];
			if (current && previous && current.start < previous.end) {
				return fail("ZIP_OVERLAP", "ZIP local entries overlap");
			}
		}
		const readEntry = async (entry: CentralEntry): Promise<Uint8Array> => {
			const range = localRanges.get(entry.name);
			if (!range) throw new Error(`ZIP local data range is missing for ${entry.name}`);
			const compressed = bytes.subarray(range.start, range.finish);
			// prettier-ignore
			const data = entry.method === 8
				? await inflateRaw(compressed, entry.uncompressedSize)
				: compressed.slice();
			if (crc32(data) !== entry.checksum || data.length !== entry.uncompressedSize) {
				throw new Error(`ZIP CRC or size validation failed for ${entry.name}`);
			}
			return data;
		};
		const collectNestedArchives = async (): Promise<NestedZipArchive[]> => {
			const nested: NestedZipArchive[] = [];
			for (const entry of entries.values()) {
				if (!entry.isDirectory && entry.name.toLowerCase().endsWith(".zip")) {
					nested.push({ path: entry.name, bytes: await readEntry(entry) });
				}
			}
			return nested;
		};
		const diagnostics: ZipEntryDiagnostic[] = [];
		const manifestEntry = entries.get(MANIFEST_PATH);
		if (!manifestEntry) return fail("ZIP_MANIFEST", "manifest.json is missing");
		if (manifestEntry.uncompressedSize > MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES) {
			return fail("ZIP_ENTRY_SIZE", "The ZIP manifest exceeds the 16 MiB metadata limit");
		}
		const manifestBytes = await readEntry(manifestEntry);
		const manifest = JSON.parse(decoder.decode(manifestBytes)) as Record<string, unknown>;

		// Read packages produced by the earlier flat ZIP format for backwards compatibility.
		if (
			manifest.format === "2esds-zip" &&
			manifest.version === 1 &&
			manifest.payload === LEGACY_PACKAGE_PATH
		) {
			const payloadEntry = entries.get(LEGACY_PACKAGE_PATH);
			const payloadBytes = payloadEntry ? await readEntry(payloadEntry) : undefined;
			if (!payloadBytes || manifest.byteSize !== payloadBytes.length) {
				return fail("ZIP_INTEGRITY", "Legacy ZIP payload size does not match its manifest");
			}
			if (
				typeof manifest.sha256 !== "string" ||
				manifest.sha256 !== (await sha256(payloadBytes))
			) {
				return fail("ZIP_INTEGRITY", "Legacy ZIP SHA-256 integrity check failed");
			}
			const rawPkg: unknown = JSON.parse(decoder.decode(payloadBytes));
			const preParsed = parseLibraryPackage(rawPkg);
			if (!preParsed.ok) {
				// Bytes already verified via size+SHA-256. Rebuild from records if
				// only the stored manifest entries are non-canonical.
				if (
					rawPkg &&
					typeof rawPkg === "object" &&
					Array.isArray((rawPkg as EsdsLibraryPackage).records)
				) {
					const legacy = rawPkg as EsdsLibraryPackage;
					const rebuilt = buildLibraryPackage(legacy.records, legacy.recents ?? [], {
						...(legacy.preferences ? { preferences: legacy.preferences } : {}),
						...(legacy.trashRecords ? { trashRecords: legacy.trashRecords } : {}),
						...(legacy.activityEvents ? { activityEvents: legacy.activityEvents } : {}),
					});
					const parsed = parseLibraryPackage(rebuilt);
					if (!parsed.ok) return fail(parsed.code, parsed.message);
					return {
						ok: true,
						value: parsed.value,
						diagnostics,
						nestedArchives: await collectNestedArchives(),
						budget,
						depth,
					};
				}
				return fail(preParsed.code, preParsed.message);
			}
			return {
				ok: true,
				value: preParsed.value,
				diagnostics,
				nestedArchives: await collectNestedArchives(),
				budget,
				depth,
			};
		}

		if (
			manifest.format !== "2esds-zip" ||
			manifest.version !== 1 ||
			!manifest.packageManifest ||
			!Array.isArray(manifest.entries) ||
			!manifest.recents ||
			typeof manifest.recents !== "object" ||
			!manifest.preferences ||
			typeof manifest.preferences !== "object" ||
			!Array.isArray(manifest.trashRecords) ||
			!Array.isArray(manifest.activityEvents)
		) {
			return fail("ZIP_MANIFEST", "ZIP manifest format or required fields are invalid");
		}
		const preferences = manifest.preferences as LibraryPreferences;
		const sourceManifest = manifest.packageManifest as PackageManifest;
		const outerEntries = manifest.entries as unknown[];
		if (outerEntries.length + 2 > MAX_ENTRIES) {
			return fail("ZIP_ENTRY_LIMIT", "ZIP manifest exceeds 10,000 entries");
		}
		const records: EsdsLibraryPackage["records"][number][] = [];
		const seenIds = new Set<string>();
		const expectedPaths = new Set<string>([MANIFEST_PATH, RECENTS_PATH]);
		let recordErrors = 0;
		for (const rawEntry of outerEntries) {
			if (!rawEntry || typeof rawEntry !== "object") {
				diagnostics.push({
					path: "",
					code: "MANIFEST_ENTRY",
					message: "ZIP manifest contains an invalid entry descriptor",
				});
				recordErrors += 1;
				continue;
			}
			const entry = rawEntry as Partial<ZipObjectManifestEntry>;
			if (
				!isRecordKind(entry.kind) ||
				typeof entry.id !== "string" ||
				entry.id.length === 0 ||
				!Number.isInteger(entry.schemaVersion) ||
				typeof entry.path !== "string" ||
				!safeName(entry.path) ||
				!Number.isInteger(entry.byteSize) ||
				typeof entry.sha256 !== "string"
			) {
				diagnostics.push({
					path: typeof entry.path === "string" ? entry.path : "",
					code: "MANIFEST_ENTRY",
					message: "ZIP manifest record descriptor is invalid",
				});
				recordErrors += 1;
				continue;
			}
			const expectedPath = recordPath(entry.kind, entry.id);
			const key = `${entry.kind}:${entry.id}`;
			if (entry.path !== expectedPath || seenIds.has(key) || expectedPaths.has(entry.path)) {
				diagnostics.push({
					path: entry.path,
					code: "MANIFEST_PATH",
					message: "ZIP manifest contains a duplicate or unexpected record path",
				});
				recordErrors += 1;
				continue;
			}
			seenIds.add(key);
			expectedPaths.add(entry.path);
			const payloadEntry = entries.get(entry.path);
			const data = payloadEntry ? await readEntry(payloadEntry) : undefined;
			if (!data) {
				diagnostics.push({
					path: entry.path,
					code: "PAYLOAD_MISSING",
					message: "Record payload is missing from the ZIP archive",
				});
				recordErrors += 1;
				continue;
			}
			if (data.length !== entry.byteSize || (await sha256(data)) !== entry.sha256) {
				diagnostics.push({
					path: entry.path,
					code: "PAYLOAD_HASH",
					message: "Record payload size or SHA-256 does not match the manifest",
				});
				recordErrors += 1;
				continue;
			}
			try {
				const record: unknown = JSON.parse(decoder.decode(data));
				if (
					!isLibraryRecord(record) ||
					record.kind !== entry.kind ||
					record.id !== entry.id ||
					record.schemaVersion !== entry.schemaVersion
				) {
					throw new Error(
						"Record shape, identity or schema version does not match the manifest",
					);
				}
				records.push(record);
			} catch (error) {
				diagnostics.push({
					path: entry.path,
					code: "PAYLOAD_INVALID",
					message: error instanceof Error ? error.message : "Record JSON is invalid",
				});
				recordErrors += 1;
			}
		}
		const recentsInfo = manifest.recents as {
			path?: unknown;
			byteSize?: unknown;
			sha256?: unknown;
		};
		let recents: EsdsLibraryPackage["recents"] = [];
		const recentsEntry =
			typeof recentsInfo.path === "string" ? entries.get(recentsInfo.path) : undefined;
		if (recentsEntry && recentsEntry.uncompressedSize > MAX_METADATA_ENTRY_UNCOMPRESSED_BYTES) {
			return fail("ZIP_ENTRY_SIZE", "The recents payload exceeds the 16 MiB metadata limit");
		}
		const recentsBytes = recentsEntry ? await readEntry(recentsEntry) : undefined;
		let recentsInvalid = false;
		if (
			recentsInfo.path !== RECENTS_PATH ||
			!recentsBytes ||
			recentsInfo.byteSize !== recentsBytes.length ||
			typeof recentsInfo.sha256 !== "string" ||
			recentsInfo.sha256 !== (recentsBytes ? await sha256(recentsBytes) : "")
		) {
			diagnostics.push({
				path: RECENTS_PATH,
				code: "RECENTS_INTEGRITY",
				message: "Recents payload is missing or failed its SHA-256 check",
			});
			recentsInvalid = true;
		} else {
			try {
				const parsedRecents: unknown = JSON.parse(decoder.decode(recentsBytes));
				if (!Array.isArray(parsedRecents) || !parsedRecents.every(isRecentEvent)) {
					throw new Error("Recents payload contains an invalid event");
				}
				recents = parsedRecents;
			} catch {
				diagnostics.push({
					path: RECENTS_PATH,
					code: "RECENTS_INVALID",
					message: "Recents payload is not valid JSON",
				});
				recentsInvalid = true;
			}
		}
		for (const entry of entries.values()) {
			const path = entry.name;
			if (entry.isDirectory) continue;
			if (!expectedPaths.has(path) && !path.toLowerCase().endsWith(".zip")) {
				diagnostics.push({
					path,
					code: "UNLISTED_ENTRY",
					message: "ZIP entry is not referenced by the package manifest",
				});
			}
		}
		// Hard-fail on any record or recents integrity error. Silent rebuild of
		// a partially-validated package would accept damaged payloads.
		if (recordErrors > 0 || recentsInvalid) {
			const first = diagnostics.find(
				(d) =>
					d.code === "PAYLOAD_HASH" ||
					d.code === "PAYLOAD_MISSING" ||
					d.code === "PAYLOAD_INVALID" ||
					d.code === "RECENTS_INTEGRITY" ||
					d.code === "RECENTS_INVALID" ||
					d.code === "MANIFEST_ENTRY" ||
					d.code === "MANIFEST_PATH",
			);
			return fail(
				first?.code ?? "ZIP_INTEGRITY",
				first?.message ??
					`Package rejected: ${recordErrors} record error(s)${recentsInvalid ? ", recents invalid" : ""}`,
			);
		}

		// Re-canonicalize so parseLibraryPackage size/integrity checks match
		// runtime JSON.stringify (avoids false SIZE_MISMATCH on key-order/whitespace).
		const canonical = buildLibraryPackage(records, recents, {
			...(preferences ? { preferences } : {}),
			...(manifest.trashRecords ? { trashRecords: manifest.trashRecords } : {}),
			...(manifest.activityEvents ? { activityEvents: manifest.activityEvents } : {}),
		});
		const packageCandidate: EsdsLibraryPackage = {
			...canonical,
			manifest: {
				...canonical.manifest,
				schemaVersion: sourceManifest.schemaVersion,
				packageId: sourceManifest.packageId,
				createdAt: sourceManifest.createdAt,
			},
		};
		const parsed = parseLibraryPackage(packageCandidate);
		if (!parsed.ok) return fail(parsed.code, parsed.message);
		return {
			ok: true,
			value: parsed.value,
			diagnostics,
			nestedArchives: await collectNestedArchives(),
			budget,
			depth,
		};
	} catch (error) {
		return fail("ZIP_INVALID", error instanceof Error ? error.message : "Invalid ZIP archive");
	}
}

export function openNestedLibraryZip(
	parent: ParsedZipPackage,
	path: string,
): Promise<ParsedZipPackage | ZipPackageError> {
	const nested = parent.nestedArchives.find((entry) => entry.path === path);
	if (!nested)
		return Promise.resolve(fail("ZIP_NESTED_MISSING", "Nested ZIP entry was not found"));
	return decodeLibraryZip(nested.bytes, parent.budget, parent.depth + 1);
}
