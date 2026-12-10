import { isLibraryRecord, isRecentEvent, libraryRecordContentHash } from "./package-format";
import { validatePaletteV2 } from "../../core/palette/validate";
import { validateBackgroundV1 } from "../../core/background/validate";
import {
	CURRENT_SCHEMA_VERSION,
	defaultLibraryPreferences,
	isLibraryItemSort,
	type ActivityEvent,
	type LibraryPreferences,
	type TrashRecord,
	type BackgroundRecord,
	type CategoryRecord,
	type LibraryRecord,
	type OperationOutcome,
	type PaletteRecord,
	type RecentEvent,
	type RecordKind,
} from "./types";

export interface LibrarySnapshot {
	readonly schemaVersion: number;
	readonly records: readonly LibraryRecord[];
	readonly recents: readonly RecentEvent[];
	readonly preferences?: LibraryPreferences;
	readonly trashRecords?: readonly TrashRecord[];
	readonly activityEvents?: readonly ActivityEvent[];
	readonly objectVersions?: readonly ObjectVersionSnapshot[];
	readonly undoEntries?: readonly UndoRedoEntry[];
	readonly redoEntries?: readonly UndoRedoEntry[];
}

export interface ObjectVersionSnapshot {
	readonly id: string;
	readonly kind: "palette" | "background";
	readonly recordId: string;
	readonly revision: number;
	readonly at: number;
	readonly source: "edit" | "restore";
	readonly record: LibraryRecord;
}

export interface UndoRedoEntry {
	readonly id: string;
	readonly operation: string;
	readonly kind: "palette" | "background";
	readonly recordId: string;
	readonly at: number;
	readonly description: string;
	readonly before: LibraryRecord;
	readonly after: LibraryRecord;
}

export type ImportConflictAction = "skip" | "replace" | "duplicate";
export type ImportConflictResolutions = Readonly<Record<string, ImportConflictAction>>;

/** Stage 7 repository port — fixture memory adapter implements the same contract. */
export interface LibraryRepository {
	getPreferences(kind: "palette" | "background"): LibraryPreferences["palette"];
	setPreferences(
		kind: "palette" | "background",
		patch: Partial<LibraryPreferences["palette"]>,
	): OperationOutcome<LibraryPreferences["palette"]>;
	resetPreferences(): void;
	clearActivity(): void;
	/** Keep only the newest `limit` durable activity events; returns the removed count. */
	rotateActivity(limit: number): number;
	listObjectVersions(
		kind: "palette" | "background",
		id: string,
	): readonly ObjectVersionSnapshot[];
	restoreObjectVersion(
		kind: "palette" | "background",
		id: string,
		versionId: string,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord>;
	listUndoEntries(): readonly UndoRedoEntry[];
	listRedoEntries(): readonly UndoRedoEntry[];
	undoLast(): OperationOutcome<{ entry: UndoRedoEntry; record: LibraryRecord }>;
	redoNext(): OperationOutcome<{ entry: UndoRedoEntry; record: LibraryRecord }>;
	listTrash(): readonly TrashRecord[];
	listActivity(): readonly ActivityEvent[];
	appendActivity(
		event: Omit<ActivityEvent, "id" | "at"> & { id?: string; at?: number },
	): ActivityEvent;
	list(kind: RecordKind, options?: { includeTrashed?: boolean }): readonly LibraryRecord[];
	listCategoriesOrdered(ownerKind: "palette" | "background"): readonly CategoryRecord[];
	get(kind: RecordKind, id: string): LibraryRecord | null;
	createPalette(input: {
		name: string;
		notes?: string;
		categoryId?: string | null;
		roleColors?: Record<string, string>;
		payload?: PaletteRecord["payload"];
	}): OperationOutcome<PaletteRecord>;
	createBackground(input: {
		name: string;
		notes?: string;
		categoryId?: string | null;
		baseColor?: string;
		layers?: BackgroundRecord["layers"];
		payload?: BackgroundRecord["payload"];
	}): OperationOutcome<BackgroundRecord>;
	createCategory(input: {
		name: string;
		ownerKind: "palette" | "background";
		order?: number;
	}): OperationOutcome<CategoryRecord>;
	update(
		kind: RecordKind,
		id: string,
		expectedRevision: number,
		patch: Partial<{
			name: string;
			notes: string;
			categoryId: string | null;
			favorite: boolean;
			roleColors: Readonly<Record<string, string>>;
			baseColor: string;
			layers: BackgroundRecord["layers"];
			payload: PaletteRecord["payload"] | BackgroundRecord["payload"];
			tags: readonly string[];
		}>,
	): OperationOutcome<LibraryRecord>;
	duplicate(kind: "palette" | "background", id: string): OperationOutcome<LibraryRecord>;
	trash(kind: "palette" | "background", id: string, expectedRevision: number): OperationOutcome;
	restoreFromTrash(
		kind: "palette" | "background",
		id: string,
		expectedRevision: number,
	): OperationOutcome;
	trashCategory(
		categoryId: string,
		disposition: "uncategorized" | "block" | "move",
		expectedRevision: number,
		destinationCategoryId?: string,
	): OperationOutcome;
	restoreCategoryFromTrash(categoryId: string, expectedRevision: number): OperationOutcome;
	permanentDeleteCategory(categoryId: string, expectedRevision: number): OperationOutcome;
	permanentDelete(
		kind: "palette" | "background",
		id: string,
		expectedRevision: number,
	): OperationOutcome;
	setFavorite(
		kind: "palette" | "background",
		id: string,
		favorite: boolean,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord>;
	recordRecent(event: Omit<RecentEvent, "id" | "at"> & { at?: number }): void;
	listRecents(kind?: "palette" | "background"): readonly RecentEvent[];
	clearRecents(): void;
	reorderCategory(
		categoryId: string,
		newOrder: number,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord>;
	renameCategory(
		categoryId: string,
		name: string,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord>;
	mergeCategories(
		sourceId: string,
		targetId: string,
		previewOnly?: boolean,
	): OperationOutcome<{ moved: number; preview: boolean }>;
	deleteCategory(
		categoryId: string,
		disposition: "uncategorized" | "block",
		expectedRevision: number,
	): OperationOutcome<{ reassigned: number }>;
	moveToCategory(
		kind: "palette" | "background",
		id: string,
		categoryId: string | null,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord>;
	updateTags(
		kind: "palette" | "background",
		id: string,
		tags: readonly string[],
		expectedRevision: number,
	): OperationOutcome<LibraryRecord>;
	setCategoryPinned(
		categoryId: string,
		pinned: boolean,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord>;
	setCategoryHidden(
		categoryId: string,
		hidden: boolean,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord>;
	setCategoryCover(
		categoryId: string,
		coverItemId: string | null,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord>;
	exportSnapshot(): LibrarySnapshot;
	importSnapshot(
		snapshot: LibrarySnapshot,
		mode: "merge" | "replace",
		resolutions?: ImportConflictResolutions,
	): OperationOutcome<{
		imported: number;
		skipped: number;
		idMap: Readonly<Record<string, string>>;
	}>;
}

function contentHash(record: LibraryRecord): string {
	return libraryRecordContentHash(record);
}

function now(): number {
	return Date.now();
}

function newId(prefix: string): string {
	return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

const MAX_OBJECT_VERSIONS_PER_RECORD = 20;
const MAX_UNDO_REDO_ENTRIES = 50;

export class MemoryLibraryRepository implements LibraryRepository {
	private records = new Map<string, LibraryRecord>();
	private recents: RecentEvent[] = [];
	private preferences: LibraryPreferences = defaultLibraryPreferences();
	private trashRecords: TrashRecord[] = [];
	private activityEvents: ActivityEvent[] = [];
	private objectVersions: ObjectVersionSnapshot[] = [];
	private undoEntries: UndoRedoEntry[] = [];
	private redoEntries: UndoRedoEntry[] = [];

	getPreferences(kind: "palette" | "background"): LibraryPreferences["palette"] {
		return { ...this.preferences[kind] };
	}
	setPreferences(
		kind: "palette" | "background",
		patch: Partial<LibraryPreferences["palette"]>,
	): OperationOutcome<LibraryPreferences["palette"]> {
		const next = { ...this.preferences[kind], ...patch };
		const validLayout =
			next.layout === undefined || next.layout === "grid" || next.layout === "list";
		if (
			!validLayout ||
			!["large", "medium", "compact", "list"].includes(next.density) ||
			!isLibraryItemSort(next.itemSort) ||
			!["manual", "name-asc", "name-desc", "item-count", "updated-desc"].includes(
				next.categorySort,
			) ||
			!["category", "library"].includes(next.searchScope)
		) {
			return {
				ok: false,
				code: "PREFERENCES_INVALID",
				message: "Unsupported library preference value",
			};
		}
		this.preferences = { ...this.preferences, [kind]: next };
		return {
			ok: true,
			code: "PREFERENCES_UPDATED",
			message: "Library preferences updated",
			value: next,
		};
	}
	listTrash(): readonly TrashRecord[] {
		return [...this.trashRecords].sort((a, b) => b.deletedAt - a.deletedAt);
	}
	listActivity(): readonly ActivityEvent[] {
		return [...this.activityEvents];
	}
	resetPreferences(): void {
		this.preferences = defaultLibraryPreferences();
	}
	clearActivity(): void {
		this.activityEvents = [];
	}
	rotateActivity(limit: number): number {
		if (!Number.isInteger(limit) || limit < 1) return 0;
		if (this.activityEvents.length <= limit) return 0;
		const removed = this.activityEvents.length - limit;
		this.activityEvents = this.activityEvents.slice(0, limit);
		return removed;
	}
	appendActivity(
		event: Omit<ActivityEvent, "id" | "at"> & { id?: string; at?: number },
	): ActivityEvent {
		const value: ActivityEvent = {
			...event,
			id: event.id ?? newId("act"),
			at: event.at ?? now(),
		};
		this.activityEvents.unshift(value);
		if (this.activityEvents.length > 500) {
			this.activityEvents = this.activityEvents.slice(0, 500);
		}
		return value;
	}
	private recordActivity(
		operation: string,
		record: LibraryRecord,
		beforeHash: string | null,
		afterHash: string | null,
		reversible: boolean,
	): void {
		this.appendActivity({
			operationId: newId("op"),
			operation,
			result: "success",
			recordKind: record.kind,
			recordId: record.id,
			displayName: record.name,
			description: `${operation} ${record.kind}: ${record.name}`,
			beforeHash,
			afterHash,
			reversible,
			undoRef: reversible ? `${record.kind}:${record.id}` : null,
			source: "system",
		});
	}

	private captureObjectMutation(
		operation: string,
		before: LibraryRecord,
		after: LibraryRecord,
		versionSource: "edit" | "restore",
	): void {
		if (before.kind === "category" || after.kind === "category") return;
		this.objectVersions.unshift({
			id: newId("ver"),
			kind: before.kind,
			recordId: before.id,
			revision: before.revision,
			at: now(),
			source: versionSource,
			record: before,
		});
		const perRecord = this.objectVersions.filter(
			(version) => version.kind === before.kind && version.recordId === before.id,
		);
		if (perRecord.length > MAX_OBJECT_VERSIONS_PER_RECORD) {
			const dropped = perRecord.length - MAX_OBJECT_VERSIONS_PER_RECORD;
			const dropIds = new Set(
				perRecord.slice(MAX_OBJECT_VERSIONS_PER_RECORD).map((version) => version.id),
			);
			this.objectVersions = this.objectVersions.filter((version) => !dropIds.has(version.id));
			this.appendActivity({
				operationId: null,
				operation: "retention",
				result: "success",
				recordKind: before.kind,
				recordId: before.id,
				displayName: before.name,
				description: `retention: ${dropped} oldest version(s) dropped for ${before.kind}: ${before.name}`,
				beforeHash: null,
				afterHash: null,
				reversible: false,
				undoRef: null,
				source: "system",
			});
		}
		this.undoEntries.unshift({
			id: newId("undo"),
			operation,
			kind: before.kind,
			recordId: before.id,
			at: now(),
			description: `${operation} ${before.kind}: ${after.name}`,
			before,
			after,
		});
		if (this.undoEntries.length > MAX_UNDO_REDO_ENTRIES) {
			const droppedUndo = this.undoEntries.length - MAX_UNDO_REDO_ENTRIES;
			this.undoEntries = this.undoEntries.slice(0, MAX_UNDO_REDO_ENTRIES);
			this.appendActivity({
				operationId: null,
				operation: "retention",
				result: "success",
				recordKind: before.kind,
				recordId: before.id,
				displayName: before.name,
				description: `retention: ${droppedUndo} oldest undo operation(s) discarded`,
				beforeHash: null,
				afterHash: null,
				reversible: false,
				undoRef: null,
				source: "system",
			});
		}
		this.redoEntries = this.redoEntries.filter(
			(entry) => !(entry.kind === before.kind && entry.recordId === before.id),
		);
	}

	private reapplyRecordContent(current: LibraryRecord, content: LibraryRecord): LibraryRecord {
		let categoryId = content.categoryId;
		if (categoryId !== null) {
			const category = this.get("category", categoryId);
			if (
				!category ||
				category.kind !== "category" ||
				category.trashedAt !== null ||
				category.ownerKind !== current.kind
			) {
				categoryId = null;
			}
		}
		const merged = {
			...current,
			...content,
			id: current.id,
			kind: current.kind,
			createdAt: current.createdAt,
			trashedAt: current.trashedAt,
			lastUsedAt: current.lastUsedAt,
			itemOrder: current.itemOrder,
			categoryId,
			revision: current.revision + 1,
			updatedAt: now(),
		} as LibraryRecord;
		return { ...merged, contentHash: contentHash(merged) };
	}

	listObjectVersions(
		kind: "palette" | "background",
		id: string,
	): readonly ObjectVersionSnapshot[] {
		return this.objectVersions.filter(
			(version) => version.kind === kind && version.recordId === id,
		);
	}

	restoreObjectVersion(
		kind: "palette" | "background",
		id: string,
		versionId: string,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord> {
		const current = this.get(kind, id);
		if (!current || current.trashedAt !== null) {
			return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const version = this.objectVersions.find(
			(candidate) =>
				candidate.id === versionId && candidate.kind === kind && candidate.recordId === id,
		);
		if (!version || version.record.kind !== kind) {
			return { ok: false, code: "VERSION_NOT_FOUND", message: "Version not found" };
		}
		const restored = this.reapplyRecordContent(current, version.record);
		this.records.set(this.key(kind, id), restored);
		this.captureObjectMutation("version-restore", current, restored, "restore");
		this.recordActivity(
			"version-restore",
			restored,
			current.contentHash ?? contentHash(current),
			restored.contentHash ?? contentHash(restored),
			true,
		);
		return { ok: true, code: "VERSION_RESTORED", message: "Version restored", value: restored };
	}

	listUndoEntries(): readonly UndoRedoEntry[] {
		return [...this.undoEntries];
	}

	listRedoEntries(): readonly UndoRedoEntry[] {
		return [...this.redoEntries];
	}

	undoLast(): OperationOutcome<{ entry: UndoRedoEntry; record: LibraryRecord }> {
		const entry = this.undoEntries[0];
		if (!entry) {
			return { ok: false, code: "NO_UNDO_HISTORY", message: "Nothing to undo" };
		}
		const current = this.get(entry.kind, entry.recordId);
		if (!current) {
			this.undoEntries = this.undoEntries.filter((item) => item.id !== entry.id);
			return {
				ok: false,
				code: "UNDO_TARGET_MISSING",
				message: "Undo target no longer exists; the stale entry was discarded",
			};
		}
		if (current.revision !== entry.after.revision) {
			this.undoEntries = this.undoEntries.filter((item) => item.id !== entry.id);
			return {
				ok: false,
				code: "REVISION_CONFLICT",
				message: "Record changed after this operation; undo was not applied",
			};
		}
		const next = this.reapplyRecordContent(current, entry.before);
		this.records.set(this.key(entry.kind, entry.recordId), next);
		this.undoEntries = this.undoEntries.filter((item) => item.id !== entry.id);
		this.redoEntries.unshift({
			id: newId("redo"),
			operation: `undo:${entry.operation}`,
			kind: entry.kind,
			recordId: entry.recordId,
			at: now(),
			description: `undo ${entry.description}`,
			before: current,
			after: next,
		});
		if (this.redoEntries.length > MAX_UNDO_REDO_ENTRIES) {
			this.redoEntries = this.redoEntries.slice(0, MAX_UNDO_REDO_ENTRIES);
		}
		this.appendActivity({
			operationId: newId("op"),
			operation: "undo",
			result: "success",
			recordKind: entry.kind,
			recordId: entry.recordId,
			displayName: next.name,
			description: `undo ${entry.description}`,
			beforeHash: current.contentHash ?? contentHash(current),
			afterHash: next.contentHash ?? contentHash(next),
			reversible: true,
			undoRef: `${entry.kind}:${entry.recordId}`,
			source: "ui",
		});
		return { ok: true, code: "UNDONE", message: "Undone", value: { entry, record: next } };
	}

	redoNext(): OperationOutcome<{ entry: UndoRedoEntry; record: LibraryRecord }> {
		const entry = this.redoEntries[0];
		if (!entry) {
			return { ok: false, code: "NO_REDO_HISTORY", message: "Nothing to redo" };
		}
		const current = this.get(entry.kind, entry.recordId);
		if (!current) {
			this.redoEntries = this.redoEntries.filter((item) => item.id !== entry.id);
			return {
				ok: false,
				code: "REDO_TARGET_MISSING",
				message: "Redo target no longer exists; the stale entry was discarded",
			};
		}
		if (current.revision !== entry.after.revision) {
			this.redoEntries = this.redoEntries.filter((item) => item.id !== entry.id);
			return {
				ok: false,
				code: "REVISION_CONFLICT",
				message: "Record changed after the undo; redo was not applied",
			};
		}
		const next = this.reapplyRecordContent(current, entry.before);
		this.records.set(this.key(entry.kind, entry.recordId), next);
		this.redoEntries = this.redoEntries.filter((item) => item.id !== entry.id);
		this.undoEntries.unshift({
			id: newId("undo"),
			operation: entry.operation.replace(/^undo:/, ""),
			kind: entry.kind,
			recordId: entry.recordId,
			at: now(),
			description: entry.description.replace(/^undo /, ""),
			before: current,
			after: next,
		});
		if (this.undoEntries.length > MAX_UNDO_REDO_ENTRIES) {
			this.undoEntries = this.undoEntries.slice(0, MAX_UNDO_REDO_ENTRIES);
		}
		this.appendActivity({
			operationId: newId("op"),
			operation: "redo",
			result: "success",
			recordKind: entry.kind,
			recordId: entry.recordId,
			displayName: next.name,
			description: `redo ${entry.description}`,
			beforeHash: current.contentHash ?? contentHash(current),
			afterHash: next.contentHash ?? contentHash(next),
			reversible: true,
			undoRef: `${entry.kind}:${entry.recordId}`,
			source: "ui",
		});
		return { ok: true, code: "REDONE", message: "Redone", value: { entry, record: next } };
	}

	private key(kind: RecordKind, id: string): string {
		return `${kind}:${id}`;
	}

	listCategoriesOrdered(ownerKind: "palette" | "background"): readonly CategoryRecord[] {
		return this.list("category")
			.filter(
				(record): record is CategoryRecord =>
					record.kind === "category" && record.ownerKind === ownerKind,
			)
			.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
	}

	list(kind: RecordKind, options?: { includeTrashed?: boolean }): readonly LibraryRecord[] {
		const includeTrashed = options?.includeTrashed ?? false;
		return [...this.records.values()]
			.filter((record) => record.kind === kind)
			.filter((record) => includeTrashed || record.trashedAt === null)
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	get(kind: RecordKind, id: string): LibraryRecord | null {
		return this.records.get(this.key(kind, id)) ?? null;
	}

	createPalette(input: {
		name: string;
		notes?: string;
		categoryId?: string | null;
		roleColors?: Record<string, string>;
		payload?: PaletteRecord["payload"];
	}): OperationOutcome<PaletteRecord> {
		const name = input.name.trim();
		if (!name) {
			return { ok: false, code: "NAME_REQUIRED", message: "Name required" };
		}
		if (
			input.payload !== undefined &&
			input.payload !== null &&
			!validatePaletteV2(input.payload).ok
		) {
			return {
				ok: false,
				code: "PALETTE_PAYLOAD_INVALID",
				message: "Palette payload failed the Palette V2 validator",
			};
		}
		const id = newId("pal");
		const ts = now();
		const record: PaletteRecord = {
			id,
			kind: "palette",
			name,
			notes: input.notes ?? "",
			categoryId: input.categoryId ?? null,
			schemaVersion: CURRENT_SCHEMA_VERSION,
			revision: 1,
			createdAt: ts,
			updatedAt: ts,
			favorite: false,
			trashedAt: null,
			lastUsedAt: null,
			contentHash: null,
			importProvenance: null,
			itemOrder: 0,
			roleColors: input.roleColors ?? {},
			tags: [],
			payload: input.payload ?? null,
		};
		const hashedRecord: PaletteRecord = {
			...record,
			contentHash: contentHash(record),
		};
		this.records.set(this.key("palette", id), hashedRecord);
		this.recordActivity("create", hashedRecord, null, hashedRecord.contentHash ?? null, false);
		return { ok: true, code: "CREATED", message: "Created", value: hashedRecord };
	}

	createBackground(input: {
		name: string;
		notes?: string;
		categoryId?: string | null;
		baseColor?: string;
		layers?: BackgroundRecord["layers"];
		payload?: BackgroundRecord["payload"];
	}): OperationOutcome<BackgroundRecord> {
		if (
			input.payload !== undefined &&
			input.payload !== null &&
			!validateBackgroundV1(input.payload).ok
		) {
			return {
				ok: false,
				code: "BACKGROUND_PAYLOAD_INVALID",
				message: "Background payload failed the Background V1 validator",
			};
		}
		const name = input.name.trim();
		if (!name) return { ok: false, code: "NAME_REQUIRED", message: "Name required" };
		const id = newId("bg");
		const ts = now();
		const record: BackgroundRecord = {
			id,
			kind: "background",
			name,
			notes: input.notes ?? "",
			categoryId: input.categoryId ?? null,
			schemaVersion: CURRENT_SCHEMA_VERSION,
			revision: 1,
			createdAt: ts,
			updatedAt: ts,
			favorite: false,
			trashedAt: null,
			lastUsedAt: null,
			contentHash: null,
			importProvenance: null,
			itemOrder: 0,
			baseColor: input.baseColor ?? "#000000",
			layers: input.layers ?? [{ id: "layer-1", effectType: "solid", opacity: 1, order: 0 }],
			tags: [],
			payload: input.payload ?? null,
		};
		const hashedRecord: BackgroundRecord = {
			...record,
			contentHash: contentHash(record),
		};
		this.records.set(this.key("background", id), hashedRecord);
		this.recordActivity("create", hashedRecord, null, hashedRecord.contentHash ?? null, false);
		return { ok: true, code: "CREATED", message: "Created", value: hashedRecord };
	}

	createCategory(input: {
		name: string;
		ownerKind: "palette" | "background";
		order?: number;
	}): OperationOutcome<CategoryRecord> {
		const name = input.name.trim();
		if (!name) return { ok: false, code: "NAME_REQUIRED", message: "Name required" };
		const id = newId("cat");
		const ts = now();
		const record: CategoryRecord = {
			id: id,
			kind: "category",
			name,
			categoryId: null,
			schemaVersion: CURRENT_SCHEMA_VERSION,
			revision: 1,
			createdAt: ts,
			updatedAt: ts,
			favorite: false,
			trashedAt: null,
			ownerKind: input.ownerKind,
			order: input.order ?? 0,
			isPinned: false,
			pinOrder: 0,
			isHidden: false,
			isHiddenFromQuickBar: false,
			coverItemId: null,
			coverMode: "automatic",
		};
		this.records.set(this.key("category", id), record);
		this.recordActivity("create", record, null, contentHash(record), false);
		return { ok: true, code: "CREATED", message: "Created", value: record };
	}

	update(
		kind: RecordKind,
		id: string,
		expectedRevision: number,
		patch: Partial<{
			name: string;
			notes: string;
			categoryId: string | null;
			favorite: boolean;
			roleColors: Readonly<Record<string, string>>;
			baseColor: string;
			layers: BackgroundRecord["layers"];
			payload: PaletteRecord["payload"] | BackgroundRecord["payload"];
			tags: readonly string[];
		}>,
	): OperationOutcome<LibraryRecord> {
		const current = this.get(kind, id);
		if (!current || current.trashedAt !== null) {
			return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		if (
			current.kind === "palette" &&
			(patch.baseColor !== undefined || patch.layers !== undefined)
		) {
			return {
				ok: false,
				code: "PATCH_KIND_MISMATCH",
				message: "Background fields cannot be applied to a Palette",
			};
		}
		if (current.kind === "background" && patch.roleColors !== undefined) {
			return {
				ok: false,
				code: "PATCH_KIND_MISMATCH",
				message: "Palette fields cannot be applied to a Background",
			};
		}
		if (
			current.kind === "palette" &&
			patch.payload !== undefined &&
			patch.payload !== null &&
			!validatePaletteV2(patch.payload).ok
		) {
			return {
				ok: false,
				code: "PALETTE_PAYLOAD_INVALID",
				message: "Palette payload failed the Palette V2 validator",
			};
		}
		if (
			current.kind === "background" &&
			patch.payload !== undefined &&
			patch.payload !== null &&
			!validateBackgroundV1(patch.payload).ok
		) {
			return {
				ok: false,
				code: "BACKGROUND_PAYLOAD_INVALID",
				message: "Background payload failed the Background V1 validator",
			};
		}
		if (
			current.kind === "category" &&
			(patch.payload !== undefined || patch.tags !== undefined)
		) {
			return {
				ok: false,
				code: "PATCH_KIND_MISMATCH",
				message: "Payloads and object tags cannot be applied to a Category",
			};
		}
		if (
			patch.tags !== undefined &&
			(!Array.isArray(patch.tags) ||
				patch.tags.length > 32 ||
				!patch.tags.every((tag) => typeof tag === "string"))
		) {
			return {
				ok: false,
				code: "INVALID_TAGS",
				message: "Tags must be an array of at most 32 strings",
			};
		}
		const normalizedTags =
			patch.tags === undefined
				? undefined
				: [...new Set(patch.tags.map((tag) => tag.trim()).filter(Boolean))];
		const recordPatch = { ...patch };
		delete recordPatch.tags;
		const cleanPatch = Object.fromEntries(
			Object.entries(recordPatch).filter(([, value]) => value !== undefined),
		) as typeof recordPatch;
		if (
			current.kind === "palette" &&
			cleanPatch.payload !== undefined &&
			cleanPatch.payload !== null
		) {
			const validated = validatePaletteV2(cleanPatch.payload);
			if (!validated.ok || !validated.value) {
				return {
					ok: false,
					code: "PALETTE_PAYLOAD_INVALID",
					message: "Palette payload failed the Palette V2 validator",
				};
			}
			cleanPatch.payload = validated.value;
		}
		if (
			current.kind === "background" &&
			cleanPatch.payload !== undefined &&
			cleanPatch.payload !== null
		) {
			const validated = validateBackgroundV1(cleanPatch.payload);
			if (!validated.ok || !validated.value) {
				return {
					ok: false,
					code: "BACKGROUND_PAYLOAD_INVALID",
					message: "Background payload failed the Background V1 validator",
				};
			}
			cleanPatch.payload = validated.value;
		}
		const next = {
			...current,
			...cleanPatch,
			...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
			...(patch.roleColors ? { roleColors: { ...patch.roleColors } } : {}),
			...(patch.layers ? { layers: patch.layers.map((layer) => ({ ...layer })) } : {}),
			name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
			revision: current.revision + 1,
			updatedAt: now(),
		} as LibraryRecord;
		const hashed = { ...next, contentHash: contentHash(next) } as LibraryRecord;
		this.records.set(this.key(kind, id), hashed);
		this.captureObjectMutation("update", current, hashed, "edit");
		this.recordActivity(
			"update",
			hashed,
			current.contentHash ?? contentHash(current),
			hashed.contentHash ?? contentHash(hashed),
			true,
		);
		return { ok: true, code: "UPDATED", message: "Updated", value: hashed };
	}

	duplicate(kind: "palette" | "background", id: string): OperationOutcome<LibraryRecord> {
		const current = this.get(kind, id);
		if (!current || current.trashedAt !== null) {
			return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		}
		if (current.kind === "palette") {
			return this.createPalette({
				name: `${current.name} copy`,
				notes: current.notes,
				categoryId: current.categoryId,
				roleColors: { ...current.roleColors },
				payload: current.payload ? structuredClone(current.payload) : null,
			});
		}
		if (current.kind === "background") {
			return this.createBackground({
				name: `${current.name} copy`,
				notes: current.notes,
				categoryId: current.categoryId,
				baseColor: current.baseColor,
				layers: current.layers.map((layer) => ({ ...layer })),
				payload: current.payload ? structuredClone(current.payload) : null,
			});
		}
		return { ok: false, code: "UNSUPPORTED", message: "Cannot duplicate" };
	}

	trash(kind: "palette" | "background", id: string, expectedRevision: number): OperationOutcome {
		const current = this.get(kind, id);
		if (!current) return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		if (current.trashedAt !== null) {
			return {
				ok: false,
				code: "ALREADY_TRASHED",
				message: "Record is already in trash",
			};
		}
		const deletedAt = now();
		const next = {
			...current,
			trashedAt: deletedAt,
			revision: current.revision + 1,
			updatedAt: deletedAt,
		};
		const trashRecord: TrashRecord = {
			id: `trash-${kind}-${id}`,
			recordKind: kind,
			recordId: id,
			record: next,
			originalCategoryId: current.categoryId,
			originalOrder: current.itemOrder ?? null,
			deletedAt,
			operationId: `trash-${id}-${deletedAt}`,
			relatedRecordIds: [],
			dependencyPolicy: "keep",
		};
		this.trashRecords = [
			trashRecord,
			...this.trashRecords.filter(
				(entry) => entry.recordId !== id || entry.recordKind !== kind,
			),
		];
		this.records.set(this.key(kind, id), next);
		this.recordActivity(
			"trash",
			next,
			current.contentHash ?? contentHash(current),
			contentHash(next),
			true,
		);
		// Drop cover references to the trashed item
		for (const [key, record] of this.records) {
			if (record.kind === "category" && record.coverItemId === id) {
				this.records.set(key, {
					...record,
					coverItemId: null,
					revision: record.revision + 1,
					updatedAt: now(),
				});
			}
		}
		return { ok: true, code: "TRASHED", message: "Moved to trash" };
	}

	restoreFromTrash(
		kind: "palette" | "background",
		id: string,
		expectedRevision: number,
	): OperationOutcome {
		const current = this.get(kind, id);
		if (!current || current.trashedAt === null) {
			return { ok: false, code: "NOT_FOUND", message: "Not in trash" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const deleted = this.trashRecords.find(
			(entry) => entry.recordKind === kind && entry.recordId === id,
		);
		const originalCategory = deleted?.originalCategoryId
			? this.get("category", deleted.originalCategoryId)
			: null;
		const categoryId =
			originalCategory?.kind === "category" && originalCategory.ownerKind === kind
				? originalCategory.id
				: null;
		const next = {
			...current,
			categoryId,
			trashedAt: null,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key(kind, id), next);
		this.recordActivity(
			"restore",
			next,
			current.contentHash ?? contentHash(current),
			contentHash(next),
			true,
		);
		this.trashRecords = this.trashRecords.filter(
			(entry) => !(entry.recordKind === kind && entry.recordId === id),
		);
		return { ok: true, code: "RESTORED", message: "Restored" };
	}

	permanentDelete(
		kind: "palette" | "background",
		id: string,
		expectedRevision: number,
	): OperationOutcome {
		const current = this.get(kind, id);
		if (!current || current.trashedAt === null) {
			return { ok: false, code: "NOT_IN_TRASH", message: "Permanent delete requires trash" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		this.recordActivity(
			"permanent-delete",
			current,
			current.contentHash ?? contentHash(current),
			null,
			false,
		);
		this.records.delete(this.key(kind, id));
		this.trashRecords = this.trashRecords.filter(
			(entry) => !(entry.recordKind === kind && entry.recordId === id),
		);
		return { ok: true, code: "DELETED", message: "Permanently deleted" };
	}

	setFavorite(
		kind: "palette" | "background",
		id: string,
		favorite: boolean,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord> {
		return this.update(kind, id, expectedRevision, { favorite });
	}

	recordRecent(event: Omit<RecentEvent, "id" | "at"> & { at?: number }): void {
		const at = event.at ?? now();
		this.recents.unshift({
			id: newId("evt"),
			recordId: event.recordId,
			kind: event.kind,
			eventType: event.eventType,
			at,
		});
		const current = this.get(event.kind, event.recordId);
		if (current && current.kind !== "category") {
			if (event.eventType === "apply" || event.eventType === "use") {
				this.records.set(this.key(event.kind, event.recordId), {
					...current,
					lastUsedAt: at,
				});
			}
			this.recordActivity(
				event.eventType,
				current,
				current.contentHash ?? contentHash(current),
				current.contentHash ?? contentHash(current),
				false,
			);
		}
		// Cap log; history is not full payload copies.
		if (this.recents.length > 200) this.recents = this.recents.slice(0, 200);
	}

	listRecents(kind?: "palette" | "background"): readonly RecentEvent[] {
		return kind ? this.recents.filter((event) => event.kind === kind) : [...this.recents];
	}

	clearRecents(): void {
		this.recents = [];
	}

	reorderCategory(
		categoryId: string,
		newOrder: number,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const next: CategoryRecord = {
			...current,
			order: newOrder,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return { ok: true, code: "REORDERED", message: "Category reordered", value: next };
	}

	renameCategory(
		categoryId: string,
		name: string,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const trimmed = name.trim();
		if (!trimmed) return { ok: false, code: "NAME_REQUIRED", message: "Name required" };
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const next: CategoryRecord = {
			...current,
			name: trimmed,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return { ok: true, code: "RENAMED", message: "Category renamed", value: next };
	}

	mergeCategories(
		sourceId: string,
		targetId: string,
		previewOnly = false,
	): OperationOutcome<{ moved: number; preview: boolean }> {
		const source = this.get("category", sourceId);
		const target = this.get("category", targetId);
		if (!source || source.kind !== "category" || !target || target.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (source.ownerKind !== target.ownerKind) {
			return {
				ok: false,
				code: "KIND_MISMATCH",
				message: "Cannot merge across Palette/Background",
			};
		}
		let moved = 0;
		for (const record of this.records.values()) {
			if (record.kind === "category") continue;
			if (record.categoryId === sourceId) moved += 1;
		}
		if (previewOnly) {
			return {
				ok: true,
				code: "PREVIEW",
				message: "Merge preview",
				value: { moved, preview: true },
			};
		}
		for (const [key, record] of this.records) {
			if (record.kind === "category") continue;
			if (record.categoryId === sourceId) {
				this.records.set(key, {
					...record,
					categoryId: targetId,
					revision: record.revision + 1,
					updatedAt: now(),
				});
			}
		}
		this.records.delete(this.key("category", sourceId));
		return {
			ok: true,
			code: "MERGED",
			message: "Categories merged",
			value: { moved, preview: false },
		};
	}

	trashCategory(
		categoryId: string,
		disposition: "uncategorized" | "block" | "move",
		expectedRevision: number,
		destinationCategoryId?: string,
	): OperationOutcome {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.trashedAt !== null) {
			return {
				ok: false,
				code: "ALREADY_TRASHED",
				message: "Category is already in trash",
			};
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const members = [...this.records.values()].filter(
			(record) => record.kind !== "category" && record.categoryId === categoryId,
		);
		if (disposition === "block" && members.length > 0) {
			return {
				ok: false,
				code: "NOT_EMPTY",
				message: "Category has items; move them first or choose uncategorized disposition",
			};
		}
		if (disposition === "move") {
			if (!destinationCategoryId) {
				return {
					ok: false,
					code: "DESTINATION_REQUIRED",
					message: "Choose a destination category of the same kind",
				};
			}
			if (destinationCategoryId === categoryId) {
				return {
					ok: false,
					code: "DESTINATION_INVALID",
					message: "Destination category must differ from the deleted category",
				};
			}
			const candidate = this.get("category", destinationCategoryId);
			if (!candidate || candidate.kind !== "category") {
				return {
					ok: false,
					code: "DESTINATION_NOT_FOUND",
					message: "Destination category not found",
				};
			}
			if (candidate.trashedAt !== null) {
				return {
					ok: false,
					code: "DESTINATION_TRASHED",
					message: "Destination category is in trash",
				};
			}
			if (candidate.ownerKind !== current.ownerKind) {
				return {
					ok: false,
					code: "DESTINATION_KIND_MISMATCH",
					message: "Destination category must hold the same kind of items",
				};
			}
		}
		const deletedAt = now();
		const trashedCategory: CategoryRecord = {
			...current,
			trashedAt: deletedAt,
			revision: current.revision + 1,
			updatedAt: deletedAt,
		};
		const relatedRecords =
			disposition === "uncategorized" || disposition === "move" ? members : [];
		for (const member of relatedRecords) {
			this.records.set(this.key(member.kind, member.id), {
				...member,
				categoryId: disposition === "move" ? destinationCategoryId! : null,
				revision: member.revision + 1,
				updatedAt: deletedAt,
			});
		}
		this.records.set(this.key("category", categoryId), trashedCategory);
		this.recordActivity(
			"trash",
			trashedCategory,
			contentHash(current),
			contentHash(trashedCategory),
			true,
		);
		this.trashRecords = [
			{
				id: `trash-category-${categoryId}`,
				recordKind: "category",
				recordId: categoryId,
				record: trashedCategory,
				originalCategoryId: null,
				originalOrder: current.order,
				deletedAt,
				operationId: `trash-category-${categoryId}-${deletedAt}`,
				relatedRecordIds: relatedRecords.map((record) => record.id),
				relatedRecords,
				dependencyPolicy:
					disposition === "uncategorized"
						? "uncategorize"
						: disposition === "move"
							? "keep"
							: "block",
			},
			...this.trashRecords.filter(
				(entry) => !(entry.recordKind === "category" && entry.recordId === categoryId),
			),
		];
		return { ok: true, code: "TRASHED", message: "Category moved to trash" };
	}

	restoreCategoryFromTrash(categoryId: string, expectedRevision: number): OperationOutcome {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category" || current.trashedAt === null) {
			return {
				ok: false,
				code: "NOT_FOUND",
				message: "Category is not in trash",
			};
		}
		if (current.revision !== expectedRevision)
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		const trash = this.trashRecords.find(
			(entry) => entry.recordKind === "category" && entry.recordId === categoryId,
		);
		if (!trash) {
			return {
				ok: false,
				code: "TRASH_RECORD_MISSING",
				message: "Category recovery metadata is missing",
			};
		}
		const restored: CategoryRecord = {
			...current,
			trashedAt: null,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), restored);
		this.recordActivity("restore", restored, contentHash(current), contentHash(restored), true);
		for (const snapshot of trash.relatedRecords ?? []) {
			const live = this.get(snapshot.kind, snapshot.id);
			if (
				live &&
				live.kind !== "category" &&
				live.categoryId === null &&
				live.revision === snapshot.revision + 1 &&
				snapshot.kind === restored.ownerKind
			) {
				this.records.set(this.key(live.kind, live.id), {
					...live,
					categoryId,
					revision: live.revision + 1,
					updatedAt: now(),
				});
			}
		}
		this.trashRecords = this.trashRecords.filter(
			(entry) => !(entry.recordKind === "category" && entry.recordId === categoryId),
		);
		return { ok: true, code: "RESTORED", message: "Category restored" };
	}

	permanentDeleteCategory(categoryId: string, expectedRevision: number): OperationOutcome {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category" || current.trashedAt === null) {
			return {
				ok: false,
				code: "NOT_IN_TRASH",
				message: "Permanent delete requires a trashed category",
			};
		}
		if (current.revision !== expectedRevision)
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		this.recordActivity("permanent-delete", current, contentHash(current), null, false);
		this.records.delete(this.key("category", categoryId));
		this.trashRecords = this.trashRecords.filter(
			(entry) => !(entry.recordKind === "category" && entry.recordId === categoryId),
		);
		return { ok: true, code: "DELETED", message: "Category permanently deleted" };
	}

	deleteCategory(
		categoryId: string,
		disposition: "uncategorized" | "block",
		expectedRevision: number,
	): OperationOutcome<{ reassigned: number }> {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const members = [...this.records.values()].filter(
			(record) => record.kind !== "category" && record.categoryId === categoryId,
		);
		if (disposition === "block" && members.length > 0) {
			return {
				ok: false,
				code: "NOT_EMPTY",
				message: "Category has items; choose uncategorized disposition or move first",
			};
		}
		let reassigned = 0;
		for (const [key, record] of this.records) {
			if (record.kind === "category") continue;
			if (record.categoryId === categoryId) {
				this.records.set(key, {
					...record,
					categoryId: null,
					revision: record.revision + 1,
					updatedAt: now(),
				});
				reassigned += 1;
			}
		}
		this.records.delete(this.key("category", categoryId));
		return {
			ok: true,
			code: "DELETED",
			message: "Category deleted",
			value: { reassigned },
		};
	}

	moveToCategory(
		kind: "palette" | "background",
		id: string,
		categoryId: string | null,
		expectedRevision: number,
	): OperationOutcome<LibraryRecord> {
		const current = this.get(kind, id);
		if (!current || current.trashedAt !== null) {
			return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		if (categoryId !== null) {
			const category = this.get("category", categoryId);
			if (!category || category.kind !== "category") {
				return { ok: false, code: "CATEGORY_NOT_FOUND", message: "Category not found" };
			}
			if (category.ownerKind !== kind) {
				return { ok: false, code: "KIND_MISMATCH", message: "Category kind mismatch" };
			}
		}
		const next = {
			...current,
			categoryId,
			revision: current.revision + 1,
			updatedAt: now(),
		} as LibraryRecord;
		const hashed = { ...next, contentHash: contentHash(next) } as LibraryRecord;
		this.records.set(this.key(kind, id), hashed);
		this.captureObjectMutation("move-category", current, hashed, "edit");
		this.recordActivity(
			"move-category",
			hashed,
			current.contentHash ?? contentHash(current),
			hashed.contentHash ?? contentHash(hashed),
			true,
		);
		return { ok: true, code: "MOVED", message: "Moved", value: hashed };
	}

	updateTags(
		kind: "palette" | "background",
		id: string,
		tags: readonly string[],
		expectedRevision: number,
	): OperationOutcome<LibraryRecord>;
	updateTags(
		kind: "palette" | "background",
		id: string,
		tags: readonly string[],
		expectedRevision: number,
	): OperationOutcome<LibraryRecord> {
		const current = this.get(kind, id);
		if (!current || current.trashedAt !== null) {
			return { ok: false, code: "NOT_FOUND", message: "Record not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const normalized = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 32);
		const next = {
			...current,
			tags: normalized,
			revision: current.revision + 1,
			updatedAt: now(),
		} as LibraryRecord;
		const hashed = { ...next, contentHash: contentHash(next) } as LibraryRecord;
		this.records.set(this.key(kind, id), hashed);
		this.captureObjectMutation("update-tags", current, hashed, "edit");
		this.recordActivity(
			"update-tags",
			hashed,
			current.contentHash ?? contentHash(current),
			hashed.contentHash ?? contentHash(hashed),
			true,
		);
		return { ok: true, code: "TAGS_UPDATED", message: "Tags updated", value: hashed };
	}

	setCategoryPinned(
		categoryId: string,
		pinned: boolean,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const next: CategoryRecord = {
			...current,
			isPinned: pinned,
			pinOrder: pinned ? current.pinOrder || current.order : 0,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return { ok: true, code: "PINNED", message: pinned ? "Pinned" : "Unpinned", value: next };
	}

	setCategoryHidden(
		categoryId: string,
		hidden: boolean,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const next: CategoryRecord = {
			...current,
			isHidden: hidden,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return { ok: true, code: "HIDDEN", message: hidden ? "Hidden" : "Shown", value: next };
	}

	/**
	 * Toggles quick-bar-only hiding. The category stays visible everywhere else
	 * (management views, direct navigation); only the quick strip excludes it.
	 */
	setCategoryHiddenFromQuickBar(
		categoryId: string,
		hidden: boolean,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const current = this.records.get(this.key("category", categoryId));
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		const next: CategoryRecord = {
			...current,
			isHiddenFromQuickBar: hidden,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return {
			ok: true,
			code: "HIDDEN",
			message: hidden ? "Hidden from quick bar" : "Shown in quick bar",
			value: next,
		};
	}

	setCategoryCover(
		categoryId: string,
		coverItemId: string | null,
		expectedRevision: number,
	): OperationOutcome<CategoryRecord> {
		const current = this.get("category", categoryId);
		if (!current || current.kind !== "category") {
			return { ok: false, code: "NOT_FOUND", message: "Category not found" };
		}
		if (current.revision !== expectedRevision) {
			return { ok: false, code: "REVISION_CONFLICT", message: "Stale revision" };
		}
		if (coverItemId !== null) {
			const item = this.get(current.ownerKind, coverItemId);
			if (!item || item.trashedAt !== null) {
				return { ok: false, code: "COVER_INVALID", message: "Cover item not found" };
			}
			if (item.categoryId !== categoryId) {
				return { ok: false, code: "COVER_KIND", message: "Cover must belong to category" };
			}
		}
		const next: CategoryRecord = {
			...current,
			coverItemId,
			revision: current.revision + 1,
			updatedAt: now(),
		};
		this.records.set(this.key("category", categoryId), next);
		return { ok: true, code: "COVER", message: "Cover updated", value: next };
	}

	exportSnapshot(): LibrarySnapshot {
		return {
			schemaVersion: CURRENT_SCHEMA_VERSION,
			records: [...this.records.values()],
			recents: [...this.recents],
			preferences: this.preferences,
			trashRecords: [...this.trashRecords],
			activityEvents: [...this.activityEvents],
			objectVersions: [...this.objectVersions],
			undoEntries: [...this.undoEntries],
			redoEntries: [...this.redoEntries],
		};
	}

	importSnapshot(
		snapshot: LibrarySnapshot,
		mode: "merge" | "replace",
		resolutions: ImportConflictResolutions = {},
	): OperationOutcome<{
		imported: number;
		skipped: number;
		idMap: Readonly<Record<string, string>>;
	}> {
		if (
			!Number.isInteger(snapshot.schemaVersion) ||
			snapshot.schemaVersion < 0 ||
			snapshot.schemaVersion > CURRENT_SCHEMA_VERSION
		) {
			return {
				ok: false,
				code: "SCHEMA_TOO_NEW",
				message: "Snapshot schema is unsupported",
			};
		}
		if (!Array.isArray(snapshot.records) || !snapshot.records.every(isLibraryRecord)) {
			return {
				ok: false,
				code: "RECORD_SHAPE",
				message: "Snapshot contains an invalid record",
			};
		}
		if (!Array.isArray(snapshot.recents) || !snapshot.recents.every(isRecentEvent)) {
			return {
				ok: false,
				code: "RECENTS_SHAPE",
				message: "Snapshot contains an invalid recent event",
			};
		}
		const validPreferences = (value: unknown): value is LibraryPreferences => {
			if (!value || typeof value !== "object") return false;
			const root = value as Record<string, unknown>;
			const validView = (view: unknown) => {
				if (!view || typeof view !== "object") return false;
				const item = view as Record<string, unknown>;
				const validLayout =
					item.layout === undefined || item.layout === "grid" || item.layout === "list";
				return (
					validLayout &&
					["large", "medium", "compact", "list"].includes(String(item.density)) &&
					isLibraryItemSort(item.itemSort) &&
					["manual", "name-asc", "name-desc", "item-count", "updated-desc"].includes(
						String(item.categorySort),
					) &&
					["category", "library"].includes(String(item.searchScope))
				);
			};
			return validView(root.palette) && validView(root.background);
		};
		const validTrash = (value: unknown): value is TrashRecord => {
			if (!value || typeof value !== "object") return false;
			const item = value as Record<string, unknown>;
			return (
				typeof item.id === "string" &&
				(item.recordKind === "palette" ||
					item.recordKind === "background" ||
					item.recordKind === "category") &&
				typeof item.recordId === "string" &&
				isLibraryRecord(item.record) &&
				item.record.kind === item.recordKind &&
				item.record.id === item.recordId &&
				(item.originalCategoryId === null || typeof item.originalCategoryId === "string") &&
				(item.originalOrder === null || Number.isInteger(item.originalOrder)) &&
				Number.isInteger(item.deletedAt) &&
				typeof item.operationId === "string" &&
				Array.isArray(item.relatedRecordIds) &&
				item.relatedRecordIds.every((id: unknown) => typeof id === "string") &&
				(item.relatedRecords === undefined ||
					(Array.isArray(item.relatedRecords) &&
						item.relatedRecords.every(isLibraryRecord))) &&
				["keep", "uncategorize", "block"].includes(String(item.dependencyPolicy))
			);
		};
		const validActivity = (value: unknown): value is ActivityEvent => {
			if (!value || typeof value !== "object") return false;
			const item = value as Record<string, unknown>;
			return (
				typeof item.id === "string" &&
				(item.operationId === null || typeof item.operationId === "string") &&
				Number.isInteger(item.at) &&
				typeof item.operation === "string" &&
				["success", "partial", "failed", "cancelled"].includes(String(item.result)) &&
				(item.recordKind === null ||
					item.recordKind === "palette" ||
					item.recordKind === "background" ||
					item.recordKind === "category") &&
				(item.recordId === null || typeof item.recordId === "string") &&
				(item.displayName === null || typeof item.displayName === "string") &&
				typeof item.description === "string" &&
				(item.beforeHash === null || typeof item.beforeHash === "string") &&
				(item.afterHash === null || typeof item.afterHash === "string") &&
				typeof item.reversible === "boolean" &&
				(item.undoRef === null || typeof item.undoRef === "string") &&
				["ui", "import", "restore", "migration", "system"].includes(String(item.source))
			);
		};
		const validObjectVersion = (value: unknown): value is ObjectVersionSnapshot => {
			if (!value || typeof value !== "object") return false;
			const item = value as Record<string, unknown>;
			return (
				typeof item.id === "string" &&
				(item.kind === "palette" || item.kind === "background") &&
				typeof item.recordId === "string" &&
				Number.isInteger(item.revision) &&
				Number.isInteger(item.at) &&
				(item.source === "edit" || item.source === "restore") &&
				isLibraryRecord(item.record) &&
				item.record.kind === item.kind &&
				item.record.id === item.recordId
			);
		};
		const validUndoRedoEntry = (value: unknown): value is UndoRedoEntry => {
			if (!value || typeof value !== "object") return false;
			const item = value as Record<string, unknown>;
			return (
				typeof item.id === "string" &&
				typeof item.operation === "string" &&
				(item.kind === "palette" || item.kind === "background") &&
				typeof item.recordId === "string" &&
				Number.isInteger(item.at) &&
				typeof item.description === "string" &&
				isLibraryRecord(item.before) &&
				isLibraryRecord(item.after) &&
				item.before.kind === item.kind &&
				item.after.kind === item.before.kind &&
				item.before.id === item.recordId &&
				item.after.id === item.recordId
			);
		};
		if (snapshot.preferences !== undefined && !validPreferences(snapshot.preferences)) {
			return {
				ok: false,
				code: "PREFERENCES_SHAPE",
				message: "Invalid library preferences",
			};
		}
		if (
			snapshot.trashRecords !== undefined &&
			(!Array.isArray(snapshot.trashRecords) || !snapshot.trashRecords.every(validTrash))
		) {
			return {
				ok: false,
				code: "TRASH_SHAPE",
				message: "Invalid trash records",
			};
		}
		if (
			snapshot.activityEvents !== undefined &&
			(!Array.isArray(snapshot.activityEvents) ||
				!snapshot.activityEvents.every(validActivity))
		) {
			return {
				ok: false,
				code: "ACTIVITY_SHAPE",
				message: "Invalid activity events",
			};
		}
		if (
			snapshot.objectVersions !== undefined &&
			(!Array.isArray(snapshot.objectVersions) ||
				!snapshot.objectVersions.every(validObjectVersion))
		) {
			return {
				ok: false,
				code: "OBJECT_VERSIONS_SHAPE",
				message: "Invalid object version snapshots",
			};
		}
		if (
			(snapshot.undoEntries !== undefined &&
				(!Array.isArray(snapshot.undoEntries) ||
					!snapshot.undoEntries.every(validUndoRedoEntry))) ||
			(snapshot.redoEntries !== undefined &&
				(!Array.isArray(snapshot.redoEntries) ||
					!snapshot.redoEntries.every(validUndoRedoEntry)))
		) {
			return {
				ok: false,
				code: "UNDO_REDO_SHAPE",
				message: "Invalid undo/redo history entries",
			};
		}
		const incomingTrash = snapshot.trashRecords ?? [];
		const incomingActivity = snapshot.activityEvents ?? [];

		const stagedRecords =
			mode === "replace" ? new Map<string, LibraryRecord>() : new Map(this.records);
		const incomingKeys = new Set<string>();
		const duplicateIds = new Map<string, string>();
		const actions = new Map<string, ImportConflictAction>();
		let imported = 0;
		let skipped = 0;

		for (const record of snapshot.records) {
			const key = this.key(record.kind, record.id);
			if (incomingKeys.has(key)) {
				return {
					ok: false,
					code: "DUPLICATE_RECORD",
					message: `Snapshot contains duplicate record ${key}`,
				};
			}
			incomingKeys.add(key);
			if (mode !== "merge" || !stagedRecords.has(key)) continue;

			const action = resolutions[key] ?? "skip";
			if (action !== "skip" && action !== "replace" && action !== "duplicate") {
				return {
					ok: false,
					code: "IMPORT_RESOLUTION",
					message: `Invalid conflict resolution for ${key}`,
				};
			}
			actions.set(key, action);
			if (action === "skip") {
				skipped += 1;
				continue;
			}
			if (action === "duplicate") {
				const prefix =
					record.kind === "palette" ? "pal" : record.kind === "background" ? "bg" : "cat";
				let nextId = newId(prefix);
				while (stagedRecords.has(this.key(record.kind, nextId))) {
					nextId = newId(prefix);
				}
				duplicateIds.set(key, nextId);
			}
		}

		const importedRecords: LibraryRecord[] = [];
		for (const record of snapshot.records) {
			const sourceKey = this.key(record.kind, record.id);
			if (actions.get(sourceKey) === "skip") continue;
			const id = duplicateIds.get(sourceKey) ?? record.id;
			const importResult =
				actions.get(sourceKey) === "replace"
					? "updated"
					: duplicateIds.has(sourceKey)
						? "copied"
						: "created";
			let next: LibraryRecord = {
				...record,
				id,
				...(record.importProvenance
					? { importProvenance: { ...record.importProvenance, result: importResult } }
					: {}),
			};

			if (record.kind === "palette" || record.kind === "background") {
				const categoryId =
					record.categoryId === null
						? null
						: (duplicateIds.get(this.key("category", record.categoryId)) ??
							record.categoryId);
				next = { ...next, categoryId };
			} else if (record.kind === "category" && record.coverItemId !== null) {
				const coverItemId =
					duplicateIds.get(this.key(record.ownerKind, record.coverItemId)) ??
					record.coverItemId;
				next = {
					...record,
					id,
					coverItemId,
					...(next.importProvenance !== undefined
						? { importProvenance: next.importProvenance }
						: {}),
				};
			}

			const targetKey = this.key(record.kind, id);
			const existing = stagedRecords.get(targetKey);
			if (actions.get(sourceKey) === "replace" && existing) {
				next = {
					...next,
					revision: existing.revision + 1,
					updatedAt: now(),
				};
			}
			next = { ...next, contentHash: contentHash(next) };
			stagedRecords.set(targetKey, next);
			importedRecords.push(next);
			imported += 1;
		}

		for (const record of stagedRecords.values()) {
			if (record.kind === "palette" || record.kind === "background") {
				if (record.categoryId !== null) {
					const category = stagedRecords.get(this.key("category", record.categoryId));
					if (
						!category ||
						category.kind !== "category" ||
						category.ownerKind !== record.kind
					) {
						return {
							ok: false,
							code: "CATEGORY_REFERENCE",
							message: `Invalid category reference for ${record.id}`,
						};
					}
				}
			}
			if (record.kind === "category" && record.coverItemId !== null) {
				const cover = stagedRecords.get(this.key(record.ownerKind, record.coverItemId));
				if (
					!cover ||
					(cover.kind !== "palette" && cover.kind !== "background") ||
					cover.trashedAt !== null ||
					cover.categoryId !== record.id
				) {
					return {
						ok: false,
						code: "COVER_REFERENCE",
						message: `Invalid cover reference for category ${record.id}`,
					};
				}
			}
		}

		const stagedRecents = mode === "replace" ? [] : [...this.recents];
		const recentIds = new Set(stagedRecents.map((event) => event.id));
		for (const event of snapshot.recents) {
			let id = event.id;
			while (recentIds.has(id)) id = newId("evt");
			recentIds.add(id);
			const recordId =
				duplicateIds.get(this.key(event.kind, event.recordId)) ?? event.recordId;
			stagedRecents.push({ ...event, id, recordId });
		}

		const stagedTrash =
			mode === "replace"
				? [...incomingTrash]
				: [
						...this.trashRecords,
						...incomingTrash.filter(
							(item) =>
								!this.trashRecords.some((existing) => existing.id === item.id),
						),
					];
		const stagedActivity =
			mode === "replace"
				? [...incomingActivity]
				: [
						...incomingActivity,
						...this.activityEvents.filter(
							(item) => !incomingActivity.some((incoming) => incoming.id === item.id),
						),
					].slice(0, 500);
		const stagedObjectVersions =
			mode === "replace"
				? (() => {
						const versions = snapshot.objectVersions ?? [];
						const perRecordCounts = new Map<string, number>();
						return versions.filter((version) => {
							const key = this.key(version.kind, version.recordId);
							const count = perRecordCounts.get(key) ?? 0;
							if (count >= MAX_OBJECT_VERSIONS_PER_RECORD) return false;
							perRecordCounts.set(key, count + 1);
							return true;
						});
					})()
				: [
						...(snapshot.objectVersions ?? []),
						...this.objectVersions.filter(
							(item) =>
								!(snapshot.objectVersions ?? []).some(
									(incoming) =>
										incoming.id === item.id ||
										(incoming.kind === item.kind &&
											incoming.recordId === item.recordId),
								),
						),
					];
		const stagedUndoEntries =
			mode === "replace"
				? (snapshot.undoEntries ?? []).slice(0, MAX_UNDO_REDO_ENTRIES)
				: [
						...(snapshot.undoEntries ?? []),
						...this.undoEntries.filter(
							(item) =>
								!(snapshot.undoEntries ?? []).some(
									(incoming) => incoming.id === item.id,
								),
						),
					].slice(0, MAX_UNDO_REDO_ENTRIES);
		const stagedRedoEntries =
			mode === "replace"
				? (snapshot.redoEntries ?? []).slice(0, MAX_UNDO_REDO_ENTRIES)
				: [
						...(snapshot.redoEntries ?? []),
						...this.redoEntries.filter(
							(item) =>
								!(snapshot.redoEntries ?? []).some(
									(incoming) => incoming.id === item.id,
								),
						),
					].slice(0, MAX_UNDO_REDO_ENTRIES);
		this.records = stagedRecords;
		this.recents = stagedRecents;
		this.trashRecords = stagedTrash;
		this.activityEvents = stagedActivity;
		this.objectVersions = stagedObjectVersions;
		this.undoEntries = stagedUndoEntries;
		this.redoEntries = stagedRedoEntries;
		if (mode === "replace" && snapshot.preferences) this.preferences = snapshot.preferences;
		return {
			ok: true,
			code: "IMPORTED",
			message: "Import complete",
			value: { imported, skipped, idMap: Object.fromEntries(duplicateIds) },
		};
	}
}
