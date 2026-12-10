import {
	defaultLibraryPreferences,
	isLibraryItemSort,
	type ActivityEvent,
	type ImportProvenance,
	type LibraryPreferences,
	type LibraryRecord,
	type RecentEvent,
	type TrashRecord,
} from "./types";
import { validatePaletteV2 } from "../../core/palette/validate";
import { validateBackgroundV1 } from "../../core/background/validate";
import { CURRENT_SCHEMA_VERSION } from "./types";

/** ZIP is the preferred on-disk container; this is the logical package payload. */
export interface PackageManifestEntry {
	readonly stableId: string;
	readonly type: "palette" | "background" | "category" | "manifest";
	readonly schemaVersion: number;
	readonly relativePath: string;
	readonly byteSize: number;
	/** SHA-256 hex digest for new packages; legacy manifests may omit the algorithm. */
	readonly integrityToken: string;
	readonly integrityAlgorithm?: "SHA-256" | "FNV-1a-32";
}

export interface PackageManifest {
	readonly packageId: string;
	readonly packageVersion: number;
	readonly schemaVersion: number;
	readonly createdAt: number;
	readonly entries: readonly PackageManifestEntry[];
	readonly stateIntegrity?: string;
	readonly stateIntegrityAlgorithm?: "SHA-256";
}

export interface EsdsLibraryPackage {
	readonly format: "esds-library-package";
	readonly manifest: PackageManifest;
	readonly records: readonly LibraryRecord[];
	readonly recents: readonly RecentEvent[];
	readonly preferences?: LibraryPreferences;
	readonly trashRecords?: readonly TrashRecord[];
	readonly activityEvents?: readonly ActivityEvent[];
}

/** UTF-8 byte count for manifest sizes, including non-ASCII user content. */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code <= 0x7f) {
			bytes += 1;
		} else if (code <= 0x7ff) {
			bytes += 2;
		} else if (
			code >= 0xd800 &&
			code <= 0xdbff &&
			i + 1 < text.length &&
			text.charCodeAt(i + 1) >= 0xdc00 &&
			text.charCodeAt(i + 1) <= 0xdfff
		) {
			bytes += 4;
			i += 1;
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

/** Legacy FNV-1a token reader for packages written before SHA-256 was required. */
function legacyIntegrityHash(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Synchronous SHA-256 over UTF-8 bytes for deterministic package manifest integrity. */
// prettier-ignore
export function integrityHash(text: string): string {
	const bytes = new TextEncoder().encode(text);
	const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
	const padded = new Uint8Array(paddedLength);
	padded.set(bytes);
	padded[bytes.length] = 0x80;
	const view = new DataView(padded.buffer);
	const bitLength = bytes.length * 8;
	view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
	view.setUint32(paddedLength - 4, bitLength >>> 0, false);

	const constants = [
		0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
		0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
		0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
		0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
		0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
		0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
		0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
		0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
		0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
		0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
		0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
	];
	const hash = [
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
		0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
	];
	const words = new Uint32Array(64);
	const rotateRight = (value: number, bits: number) =>
		(value >>> bits) | (value << (32 - bits));

	for (let offset = 0; offset < paddedLength; offset += 64) {
		for (let i = 0; i < 16; i += 1) {
			words[i] = view.getUint32(offset + i * 4, false);
		}
		for (let i = 16; i < 64; i += 1) {
			const x = words[i - 15] ?? 0;
			const y = words[i - 2] ?? 0;
			const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
			const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
			words[i] = ((words[i - 16] ?? 0) + sigma0 + (words[i - 7] ?? 0) + sigma1) >>> 0;
		}

		let a = hash[0] ?? 0;
		let b = hash[1] ?? 0;
		let c = hash[2] ?? 0;
		let d = hash[3] ?? 0;
		let e = hash[4] ?? 0;
		let f = hash[5] ?? 0;
		let g = hash[6] ?? 0;
		let h = hash[7] ?? 0;

		for (let i = 0; i < 64; i += 1) {
			const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
			const choice = (e & f) ^ (~e & g);
			const temp1 = (h + sum1 + choice + (constants[i] ?? 0) + (words[i] ?? 0)) >>> 0;
			const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
			const majority = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (sum0 + majority) >>> 0;
			h = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}

		hash[0] = ((hash[0] ?? 0) + a) >>> 0;
		hash[1] = ((hash[1] ?? 0) + b) >>> 0;
		hash[2] = ((hash[2] ?? 0) + c) >>> 0;
		hash[3] = ((hash[3] ?? 0) + d) >>> 0;
		hash[4] = ((hash[4] ?? 0) + e) >>> 0;
		hash[5] = ((hash[5] ?? 0) + f) >>> 0;
		hash[6] = ((hash[6] ?? 0) + g) >>> 0;
		hash[7] = ((hash[7] ?? 0) + h) >>> 0;
	}

	return hash.map((value) => value.toString(16).padStart(8, "0")).join("");
};

/** Stable content hash shared by migrations, conflict detection and record updates. */
export function libraryRecordContentHash(record: LibraryRecord): string {
	const content =
		record.kind === "palette"
			? {
					kind: record.kind,
					name: record.name,
					notes: record.notes,
					roleColors: record.roleColors,
					tags: record.tags,
					payload: record.payload ?? null,
				}
			: record.kind === "background"
				? {
						kind: record.kind,
						name: record.name,
						notes: record.notes,
						baseColor: record.baseColor,
						layers: record.layers,
						tags: record.tags,
						payload: record.payload ?? null,
					}
				: {
						kind: record.kind,
						name: record.name,
						ownerKind: record.ownerKind,
					};
	return integrityHash(JSON.stringify(content));
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value);
}

export function isLibraryPreferences(value: unknown): value is LibraryPreferences {
	if (!isObject(value)) return false;
	const validView = (view: unknown): boolean => {
		if (!isObject(view)) return false;
		const validLayout =
			view.layout === undefined || view.layout === "grid" || view.layout === "list";
		return (
			validLayout &&
			["large", "medium", "compact", "list"].includes(String(view.density)) &&
			isLibraryItemSort(view.itemSort) &&
			["manual", "name-asc", "name-desc", "item-count", "updated-desc"].includes(
				String(view.categorySort),
			) &&
			["category", "library"].includes(String(view.searchScope))
		);
	};
	return validView(value.palette) && validView(value.background);
}

export function isActivityEvent(value: unknown): value is ActivityEvent {
	if (!isObject(value)) return false;
	return (
		typeof value.id === "string" &&
		value.id.length > 0 &&
		(value.operationId === null || typeof value.operationId === "string") &&
		isInteger(value.at) &&
		typeof value.operation === "string" &&
		["success", "partial", "failed", "cancelled"].includes(String(value.result)) &&
		(value.recordKind === null ||
			value.recordKind === "palette" ||
			value.recordKind === "background" ||
			value.recordKind === "category") &&
		(value.recordId === null || typeof value.recordId === "string") &&
		(value.displayName === null || typeof value.displayName === "string") &&
		typeof value.description === "string" &&
		(value.beforeHash === null || typeof value.beforeHash === "string") &&
		(value.afterHash === null || typeof value.afterHash === "string") &&
		typeof value.reversible === "boolean" &&
		(value.undoRef === null || typeof value.undoRef === "string") &&
		["ui", "import", "restore", "migration", "system"].includes(String(value.source))
	);
}

export function isTrashRecord(value: unknown): value is TrashRecord {
	if (!isObject(value) || !isLibraryRecord(value.record)) return false;
	return (
		typeof value.id === "string" &&
		value.id.length > 0 &&
		(value.recordKind === "palette" ||
			value.recordKind === "background" ||
			value.recordKind === "category") &&
		typeof value.recordId === "string" &&
		value.record.kind === value.recordKind &&
		value.record.id === value.recordId &&
		(value.originalCategoryId === null || typeof value.originalCategoryId === "string") &&
		(value.originalOrder === null || isInteger(value.originalOrder)) &&
		isInteger(value.deletedAt) &&
		typeof value.operationId === "string" &&
		Array.isArray(value.relatedRecordIds) &&
		value.relatedRecordIds.every((id) => typeof id === "string") &&
		(value.relatedRecords === undefined ||
			(Array.isArray(value.relatedRecords) && value.relatedRecords.every(isLibraryRecord))) &&
		(value.dependencyPolicy === "keep" ||
			value.dependencyPolicy === "uncategorize" ||
			value.dependencyPolicy === "block")
	);
}

export function isImportProvenance(value: unknown): value is ImportProvenance {
	return (
		isObject(value) &&
		typeof value.operationId === "string" &&
		typeof value.packageId === "string" &&
		isInteger(value.packageVersion) &&
		(value.sourceKind === "palette" ||
			value.sourceKind === "background" ||
			value.sourceKind === "category") &&
		typeof value.sourceId === "string" &&
		typeof value.sourcePath === "string" &&
		isInteger(value.sourceSchemaVersion) &&
		typeof value.sourceSha256 === "string" &&
		isInteger(value.importedAt) &&
		["created", "updated", "copied", "skipped", "failed"].includes(String(value.result))
	);
}

export function isLibraryRecord(value: unknown): value is LibraryRecord {
	if (!isObject(value)) return false;
	const schemaVersion = value.schemaVersion;
	const isLegacy = isInteger(schemaVersion) && schemaVersion < CURRENT_SCHEMA_VERSION;
	if (
		typeof value.id !== "string" ||
		value.id.length === 0 ||
		value.id.trim() !== value.id ||
		value.id.includes("/") ||
		value.id.includes("\\") ||
		typeof value.name !== "string" ||
		(value.categoryId !== null && typeof value.categoryId !== "string") ||
		!isInteger(schemaVersion) ||
		schemaVersion < 0 ||
		schemaVersion > CURRENT_SCHEMA_VERSION ||
		!isInteger(value.revision) ||
		value.revision < 0 ||
		!isInteger(value.createdAt) ||
		!isInteger(value.updatedAt) ||
		("favorite" in value && typeof value.favorite !== "boolean") ||
		(!isLegacy && typeof value.favorite !== "boolean") ||
		("trashedAt" in value && value.trashedAt !== null && !isInteger(value.trashedAt)) ||
		(!isLegacy && !("trashedAt" in value))
	) {
		return false;
	}
	const validTags =
		Array.isArray(value.tags) && value.tags.every((tag) => typeof tag === "string");
	const tagsAllowed = isLegacy && !("tags" in value);
	if (
		("contentHash" in value &&
			value.contentHash !== null &&
			(typeof value.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(value.contentHash))) ||
		("importProvenance" in value &&
			value.importProvenance !== null &&
			!isImportProvenance(value.importProvenance))
	)
		return false;
	if (value.kind === "palette") {
		const validPayload =
			value.payload === undefined ||
			value.payload === null ||
			validatePaletteV2(value.payload).ok;
		return (
			typeof value.notes === "string" &&
			isObject(value.roleColors) &&
			(validTags || tagsAllowed) &&
			validPayload
		);
	}
	if (value.kind === "background") {
		const validPayload =
			value.payload === undefined ||
			value.payload === null ||
			validateBackgroundV1(value.payload).ok;
		return (
			typeof value.notes === "string" &&
			typeof value.baseColor === "string" &&
			Array.isArray(value.layers) &&
			value.layers.every(
				(layer) =>
					isObject(layer) &&
					typeof layer.id === "string" &&
					typeof layer.effectType === "string" &&
					typeof layer.opacity === "number" &&
					Number.isFinite(layer.opacity) &&
					isInteger(layer.order),
			) &&
			(validTags || tagsAllowed) &&
			validPayload
		);
	}
	if (value.kind === "category") {
		return (
			(value.ownerKind === "palette" || value.ownerKind === "background") &&
			isInteger(value.order) &&
			("isPinned" in value ? typeof value.isPinned === "boolean" : isLegacy) &&
			("pinOrder" in value ? isInteger(value.pinOrder) : isLegacy) &&
			("isHidden" in value ? typeof value.isHidden === "boolean" : isLegacy) &&
			("coverItemId" in value
				? value.coverItemId === null || typeof value.coverItemId === "string"
				: isLegacy)
		);
	}
	return false;
}

export function isRecentEvent(value: unknown): value is RecentEvent {
	return (
		isObject(value) &&
		typeof value.id === "string" &&
		value.id.length > 0 &&
		typeof value.recordId === "string" &&
		value.recordId.length > 0 &&
		(value.kind === "palette" || value.kind === "background") &&
		(value.eventType === "open" || value.eventType === "apply" || value.eventType === "use") &&
		isInteger(value.at)
	);
}

export interface LibraryExportSelection {
	readonly ownerKind: "palette" | "background";
	readonly selectedKeys: readonly string[];
}

/**
 * Select a single library section for export. Referenced categories are included
 * automatically; dangling category and cover references are cleared in the
 * exported copy only. The source library records are never mutated.
 */
export function selectLibraryExportRecords(
	records: readonly LibraryRecord[],
	selection: LibraryExportSelection,
): readonly LibraryRecord[] {
	const eligible = records.filter(
		(record) =>
			record.trashedAt === null &&
			(record.kind === selection.ownerKind ||
				(record.kind === "category" && record.ownerKind === selection.ownerKind)),
	);
	const byKey = new Map(eligible.map((record) => [`${record.kind}:${record.id}`, record]));
	const selectedKeys = new Set(selection.selectedKeys.filter((key) => byKey.has(key)));

	for (const record of eligible) {
		if (
			record.kind === selection.ownerKind &&
			selectedKeys.has(`${record.kind}:${record.id}`) &&
			record.categoryId !== null
		) {
			const categoryKey = `category:${record.categoryId}`;
			if (byKey.has(categoryKey)) selectedKeys.add(categoryKey);
		}
	}

	const selected = eligible.filter((record) => selectedKeys.has(`${record.kind}:${record.id}`));
	const includedItemIds = new Set(
		selected.filter((record) => record.kind === selection.ownerKind).map((record) => record.id),
	);
	const includedCategoryIds = new Set(
		selected.filter((record) => record.kind === "category").map((record) => record.id),
	);

	return selected.map((record) => {
		if (record.kind === "category") {
			return record.coverItemId !== null && !includedItemIds.has(record.coverItemId)
				? { ...record, coverItemId: null }
				: record;
		}
		if (record.categoryId !== null && !includedCategoryIds.has(record.categoryId)) {
			return { ...record, categoryId: null };
		}
		return record;
	});
}

export function buildLibraryPackage(
	records: readonly LibraryRecord[],
	recents: readonly RecentEvent[] = [],
	state: {
		preferences?: LibraryPreferences;
		trashRecords?: readonly TrashRecord[];
		activityEvents?: readonly ActivityEvent[];
	} = {},
): EsdsLibraryPackage {
	const fullState = {
		recents: [...recents],
		preferences: state.preferences ?? defaultLibraryPreferences(),
		trashRecords: [...(state.trashRecords ?? [])],
		activityEvents: [...(state.activityEvents ?? [])],
	};
	const stateIntegrity = integrityHash(JSON.stringify(fullState));
	const entries: PackageManifestEntry[] = records.map((record) => {
		const body = JSON.stringify(record);
		return {
			stableId: record.id,
			type: record.kind,
			schemaVersion: record.schemaVersion,
			relativePath: `${record.kind}/${record.id}.json`,
			byteSize: utf8ByteLength(body),
			integrityToken: integrityHash(body),
			integrityAlgorithm: "SHA-256",
		};
	});
	return {
		format: "esds-library-package",
		manifest: {
			packageId: `pkg-${integrityHash(String(records.length) + String(Date.now()))}`,
			packageVersion: 1,
			schemaVersion: CURRENT_SCHEMA_VERSION,
			createdAt: Date.now(),
			entries,
			stateIntegrity,
			stateIntegrityAlgorithm: "SHA-256",
		},
		records: [...records],
		...fullState,
	};
}

export function parseLibraryPackage(
	raw: unknown,
): { ok: true; value: EsdsLibraryPackage } | { ok: false; code: string; message: string } {
	if (!isObject(raw)) {
		return { ok: false, code: "SHAPE", message: "Package must be an object" };
	}
	if (raw.format !== "esds-library-package") {
		return { ok: false, code: "FORMAT", message: "Unknown package format" };
	}
	if (!isObject(raw.manifest)) {
		return { ok: false, code: "MANIFEST", message: "Missing or invalid manifest" };
	}
	if (!Array.isArray(raw.records) || !Array.isArray(raw.recents)) {
		return { ok: false, code: "PAYLOAD", message: "records and recents must be arrays" };
	}

	const manifest = raw.manifest;
	if (
		typeof manifest.packageId !== "string" ||
		manifest.packageId.length === 0 ||
		manifest.packageVersion !== 1 ||
		!isInteger(manifest.schemaVersion) ||
		manifest.schemaVersion < 0 ||
		!isInteger(manifest.createdAt) ||
		!Array.isArray(manifest.entries)
	) {
		return { ok: false, code: "MANIFEST", message: "Manifest fields are missing or invalid" };
	}
	if (manifest.schemaVersion > CURRENT_SCHEMA_VERSION) {
		return { ok: false, code: "SCHEMA_TOO_NEW", message: "Package schema too new" };
	}
	if (!raw.records.every(isLibraryRecord)) {
		return { ok: false, code: "RECORD_SHAPE", message: "Package contains an invalid record" };
	}
	if (!raw.recents.every(isRecentEvent)) {
		return {
			ok: false,
			code: "RECENTS_SHAPE",
			message: "Package contains an invalid recent event",
		};
	}
	if (manifest.schemaVersion >= 2) {
		if (
			!isLibraryPreferences(raw.preferences) ||
			!Array.isArray(raw.trashRecords) ||
			!raw.trashRecords.every(isTrashRecord) ||
			!Array.isArray(raw.activityEvents) ||
			!raw.activityEvents.every(isActivityEvent) ||
			manifest.stateIntegrityAlgorithm !== "SHA-256" ||
			typeof manifest.stateIntegrity !== "string"
		) {
			return {
				ok: false,
				code: "SCHEMA_V2_FIELDS",
				message:
					"Schema v2 package must include valid preferences, trash, activity and state integrity",
			};
		}
		const stateBody = JSON.stringify({
			recents: raw.recents,
			preferences: raw.preferences,
			trashRecords: raw.trashRecords,
			activityEvents: raw.activityEvents,
		});
		if (integrityHash(stateBody) !== manifest.stateIntegrity) {
			return {
				ok: false,
				code: "STATE_INTEGRITY",
				message: "Package metadata integrity mismatch",
			};
		}
	}

	const records = raw.records;
	const entries = manifest.entries;
	if (entries.length !== records.length) {
		return {
			ok: false,
			code: "MANIFEST_ENTRIES",
			message: "Manifest entry count does not match payload record count",
		};
	}

	const recordByKey = new Map<string, LibraryRecord>();
	for (const record of records) {
		const key = `${record.kind}:${record.id}`;
		if (recordByKey.has(key)) {
			return { ok: false, code: "DUPLICATE_RECORD", message: `Duplicate record ${key}` };
		}
		recordByKey.set(key, record);
	}

	const seenEntries = new Set<string>();
	for (const rawEntry of entries) {
		if (!isObject(rawEntry)) {
			return {
				ok: false,
				code: "MANIFEST_ENTRY",
				message: "Manifest contains an invalid entry",
			};
		}
		const entry = rawEntry;
		if (
			typeof entry.stableId !== "string" ||
			typeof entry.type !== "string" ||
			(entry.type !== "palette" &&
				entry.type !== "background" &&
				entry.type !== "category") ||
			!isInteger(entry.schemaVersion) ||
			!isInteger(entry.byteSize) ||
			entry.byteSize < 0 ||
			typeof entry.relativePath !== "string"
		) {
			return {
				ok: false,
				code: "MANIFEST_ENTRY",
				message: "Manifest entry fields are invalid",
			};
		}
		const key = `${entry.type}:${entry.stableId}`;
		if (seenEntries.has(key)) {
			return {
				ok: false,
				code: "DUPLICATE_ENTRY",
				message: `Duplicate manifest entry ${key}`,
			};
		}
		seenEntries.add(key);
		const record = recordByKey.get(key);
		if (!record) {
			return {
				ok: false,
				code: "ORPHAN_ENTRY",
				message: `Manifest entry has no payload: ${key}`,
			};
		}
		if (
			entry.schemaVersion !== record.schemaVersion ||
			entry.relativePath !== `${record.kind}/${record.id}.json`
		) {
			return {
				ok: false,
				code: "MANIFEST_MISMATCH",
				message: `Manifest metadata mismatch for ${key}`,
			};
		}
		const body = JSON.stringify(record);
		if (entry.byteSize !== utf8ByteLength(body)) {
			return {
				ok: false,
				code: "SIZE_MISMATCH",
				message: `Payload size mismatch for ${key}`,
			};
		}
		const token =
			typeof entry.integrityToken === "string"
				? entry.integrityToken
				: typeof entry.sha256 === "string"
					? entry.sha256
					: null;
		const algorithm = entry.integrityAlgorithm;
		const integrityMatches =
			algorithm === "SHA-256"
				? token === integrityHash(body)
				: algorithm === "FNV-1a-32"
					? token === legacyIntegrityHash(body)
					: algorithm === undefined
						? token === integrityHash(body) || token === legacyIntegrityHash(body)
						: false;
		if (!token || !integrityMatches) {
			return { ok: false, code: "INTEGRITY", message: `Integrity mismatch for ${key}` };
		}
	}
	if (seenEntries.size !== recordByKey.size) {
		return {
			ok: false,
			code: "MANIFEST_ENTRIES",
			message: "Manifest does not cover every payload record",
		};
	}

	return {
		ok: true,
		value: {
			format: "esds-library-package",
			manifest: manifest as unknown as PackageManifest,
			records,
			recents: raw.recents,
			...(raw.preferences ? { preferences: raw.preferences as LibraryPreferences } : {}),
			...(Array.isArray(raw.trashRecords)
				? { trashRecords: raw.trashRecords as TrashRecord[] }
				: {}),
			...(Array.isArray(raw.activityEvents)
				? { activityEvents: raw.activityEvents as ActivityEvent[] }
				: {}),
		},
	};
}

/** Binary ZIP uses dependency-free STORE/DEFLATE methods and platform SHA-256. */
export function zipContainerStatus(): {
	readonly implemented: true;
	readonly method: "STORE+DEFLATE";
	readonly reason: string;
} {
	return {
		implemented: true,
		method: "STORE+DEFLATE",
		reason: "Streaming DEFLATE compression with STORE fallback and SHA-256 integrity",
	};
}
