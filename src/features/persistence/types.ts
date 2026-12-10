export type RecordKind = "palette" | "background" | "category";

export interface ImportProvenance {
	readonly operationId: string;
	readonly packageId: string;
	readonly packageVersion: number;
	readonly sourceKind: RecordKind;
	readonly sourceId: string;
	readonly sourcePath: string;
	readonly sourceSchemaVersion: number;
	readonly sourceSha256: string;
	readonly importedAt: number;
	readonly result: "created" | "updated" | "copied" | "skipped" | "failed";
}

export type LibraryDensity = "large" | "medium" | "compact" | "list";

/** Canonical Stage5 Core-03 sort values plus legacy snapshot values for migration compatibility. */
export const LIBRARY_ITEM_SORTS = [
	"default",
	"name",
	"nameDesc",
	"updatedAt",
	"updatedAtOld",
	"createdAt",
	"createdAtOld",
	"lastUsedAt",
	"lastUsedAtOld",
	"name-asc",
	"name-desc",
	"created-desc",
	"updated-desc",
	"last-used-desc",
] as const;
export type LibraryItemSort = (typeof LIBRARY_ITEM_SORTS)[number];

export function isLibraryItemSort(value: unknown): value is LibraryItemSort {
	return typeof value === "string" && (LIBRARY_ITEM_SORTS as readonly string[]).includes(value);
}

export interface LibraryViewPreferences {
	/** Independent layout mode; optional for backward compatibility with pre-layout snapshots. */
	readonly layout?: "grid" | "list";
	readonly density: LibraryDensity;
	readonly itemSort: LibraryItemSort;
	readonly categorySort: "manual" | "name-asc" | "name-desc" | "item-count" | "updated-desc";
	readonly searchScope: "category" | "library";
}

export interface LibraryPreferences {
	readonly palette: LibraryViewPreferences;
	readonly background: LibraryViewPreferences;
}

export function defaultLibraryPreferences(): LibraryPreferences {
	const defaults: LibraryViewPreferences = {
		layout: "grid",
		density: "medium",
		itemSort: "updatedAt",
		categorySort: "manual",
		searchScope: "library",
	};
	return { palette: { ...defaults }, background: { ...defaults } };
}

export interface LibraryRecordMeta {
	readonly id: string;
	readonly kind: RecordKind;
	readonly name: string;
	readonly categoryId: string | null;
	readonly schemaVersion: number;
	readonly revision: number;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly favorite: boolean;
	readonly trashedAt: number | null;
	readonly lastUsedAt?: number | null;
	readonly contentHash?: string | null;
	readonly importProvenance?: ImportProvenance | null;
	readonly itemOrder?: number;
}

export interface PaletteRecord extends LibraryRecordMeta {
	readonly kind: "palette";
	readonly notes: string;
	readonly roleColors: Readonly<Record<string, string>>;
	readonly tags: readonly string[];
	readonly payload?: import("../../core/palette/types").PaletteV2 | null;
}

export interface BackgroundRecord extends LibraryRecordMeta {
	readonly kind: "background";
	readonly notes: string;
	readonly baseColor: string;
	readonly layers: readonly {
		id: string;
		effectType: string;
		opacity: number;
		order: number;
	}[];
	readonly tags: readonly string[];
	readonly payload?: import("../../core/background/types").BackgroundV1 | null;
}

export interface CategoryRecord extends LibraryRecordMeta {
	readonly kind: "category";
	readonly ownerKind: "palette" | "background";
	readonly order: number;
	readonly isPinned: boolean;
	readonly pinOrder: number;
	readonly isHidden: boolean;
	readonly isHiddenFromQuickBar?: boolean;
	readonly coverItemId: string | null;
	readonly coverMode?: "automatic" | "user-selected";
}

export type LibraryRecord = PaletteRecord | BackgroundRecord | CategoryRecord;

export interface TrashRecord {
	readonly id: string;
	readonly recordKind: RecordKind;
	readonly recordId: string;
	readonly record: LibraryRecord;
	readonly originalCategoryId: string | null;
	readonly originalOrder: number | null;
	readonly deletedAt: number;
	readonly operationId: string;
	readonly relatedRecordIds: readonly string[];
	readonly relatedRecords?: readonly LibraryRecord[];
	readonly dependencyPolicy: "keep" | "uncategorize" | "block";
}

export interface ActivityEvent {
	readonly id: string;
	readonly operationId: string | null;
	readonly at: number;
	readonly operation: string;
	readonly result: "success" | "partial" | "failed" | "cancelled";
	readonly recordKind: RecordKind | null;
	readonly recordId: string | null;
	readonly displayName: string | null;
	readonly description: string;
	readonly beforeHash: string | null;
	readonly afterHash: string | null;
	readonly reversible: boolean;
	readonly undoRef: string | null;
	readonly source: "ui" | "import" | "restore" | "migration" | "system";
}

export interface RecentEvent {
	readonly id: string;
	readonly recordId: string;
	readonly kind: "palette" | "background";
	readonly eventType: "open" | "apply" | "use";
	readonly at: number;
}

export interface OperationOutcome<T = void> {
	readonly ok: boolean;
	readonly code: string;
	readonly value?: T;
	readonly message: string;
}

export const CURRENT_SCHEMA_VERSION = 2;
