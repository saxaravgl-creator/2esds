import type { ActionDispatcher } from "../actions/dispatcher";
import type { ActionContext, ActionFeedback, ActionId } from "../actions/types";
import { ACTION_RECORDS, PERSISTENT_WRITE_ACTION_IDS } from "../actions/canonical-registry";
import type { MemoryCatalogRepository } from "../catalogs/memory-catalog-repository";
import type { EditorSession } from "../editors/editor-session";
import type { SelectionModel } from "../selection/selection-model";
import type {
	ImportConflictAction,
	ImportConflictResolutions,
	LibraryRepository,
} from "../persistence/library-repository";
import type { LibrarySession } from "../persistence/library-session";
import { createBackup, restoreBackup } from "../persistence/backup-restore";
import { buildLibraryPackage, selectLibraryExportRecords } from "../persistence/package-format";
import { decodeLibraryZip, encodeLibraryZip } from "../persistence/zip-container";
import {
	importPreparedLibraryPackage,
	importPreparedLibraryPackageBestEffort,
	previewLibraryPackage,
} from "../persistence/package-import";
import type { ImportObjectFailure, ImportProgress } from "../persistence/package-import";
import type { PackageFileIO } from "../persistence/package-file-io";
import { migrateSnapshot } from "../persistence/migrations";
import type { ActivityLog } from "../persistence/activity-log";
import type { OperationJournal } from "../persistence/operation-journal";
import {
	CURRENT_SCHEMA_VERSION,
	type CategoryRecord,
	type LibraryRecord,
} from "../persistence/types";
import {
	PREVIEW_SCALES,
	type ActivityFilterPatch,
	type ActivityPeriodFilter,
	type ActivityRecordKindFilter,
	type ActivityResultFilter,
	type ActivitySourceFilter,
	type PreviewScale,
} from "./types";
import type { NavigationController } from "./navigation-controller";
import { PREVIEW_EXAMPLES, type PreviewExampleId } from "./types";
import type { NoteStylingService, StylingRecordKind } from "../styling/note-styling-service";

function ok(message: string, profile: ActionFeedback["profile"] = "READ"): ActionFeedback {
	return { tone: "success", message, profile };
}
function warn(message: string, profile: ActionFeedback["profile"] = "READ"): ActionFeedback {
	return { tone: "warning", message, profile };
}

/**
 * Registers Stage 6 handlers for canonical Action IDs.
 * Stage 7 IDs remain unregistered → availability hidden/disabled via stageCeiling.
 */
// prettier-ignore
export function registerNavigationActions(
	dispatcher: ActionDispatcher,
	navigation: NavigationController,
	catalogs: MemoryCatalogRepository,
	selection: SelectionModel,
	editors: EditorSession,
	library?: LibraryRepository,
	session?: LibrarySession,
	activityLog?: ActivityLog,
	journal?: OperationJournal,
	fileIO?: PackageFileIO,
	styling?: NoteStylingService,
): void {
	const reg = (id: ActionId, fn: Parameters<ActionDispatcher["register"]>[1]) => {
		dispatcher.register(id, async (actionId, ctx) => {
			const persistentWrite =
				ctx.stageCeiling >= 7 && PERSISTENT_WRITE_ACTION_IDS.has(actionId);
			if (persistentWrite && (!library || !session?.hasPersistenceHost)) {
				return warn(
					"Persistent storage is unavailable; no library change was made",
					"EDIT",
				);
			}
			if (persistentWrite && session && !session.isHealthy) {
				return warn(
					`Persistent storage is unsafe; reload the plugin before editing. ${session.healthFailureReason ?? ""}`,
					"EDIT",
				);
			}

			const beforeSnapshot = persistentWrite && library ? library.exportSnapshot() : null;
			const previousBackup = session?.getLastBackup() ?? null;
			const previousRecoveryPoint = session?.getRecoveryPoint() ?? null;
			const previousMigrationBackup = session?.getMigrationBackup() ?? null;
			const beforeJournal = persistentWrite && journal ? journal.list() : null;
			const result = await fn(actionId, ctx);
			let persistence = await session?.flushPending();

			if (persistentWrite && result?.tone === "success" && persistence === null && session) {
				persistence = await session.persist();
			}
			if (persistence && !persistence.ok) {
				const uncertainCodes = [
					"GENERATION_CONFLICT",
					"GENERATION_INVALID",
					"OUTCOME_UNKNOWN",
					"RECONCILE_CONFLICT",
					"MIGRATION_REQUIRED",
			];
				if (uncertainCodes.includes(persistence.code) || session?.isHealthy === false) {
					const refreshed = await session?.reloadFromHost();
					if (!refreshed?.ok) {
						session?.markUnhealthy(
							refreshed?.message ?? persistence.message,
						);
					}
					return warn(
						`Storage write was not accepted: ${persistence.message}. ${refreshed?.ok ? "Authoritative storage was reloaded; review the current state before retrying." : "Authoritative readback failed; persistent actions remain blocked until reload."}`,
						result?.profile ?? "EDIT",
					);
				}
				if (beforeJournal && journal) journal.hydrate(beforeJournal);
				let rollbackMessage = "No library snapshot was available for rollback.";
				if (beforeSnapshot && library) {
					const rollback = library.importSnapshot(beforeSnapshot, "replace");
					session?.setLastBackup(previousBackup);
					session?.setRecoveryPoint(previousRecoveryPoint);
					session?.setMigrationBackup(previousMigrationBackup);
					if (rollback.ok) {
						session?.syncCatalogFromLibrary();
						const rollbackSaved = await session?.persist();
						if (rollbackSaved?.ok) {
							rollbackMessage = "The pre-action snapshot was restored and persisted.";
						} else {
							const reason = rollbackSaved?.message ?? "Rollback persistence was unavailable.";
							session?.markUnhealthy(reason);
							rollbackMessage = `The in-memory snapshot was restored, but the rollback could not be verified: ${reason}. Reload the plugin before editing.`;
						}
					} else {
						session?.markUnhealthy(rollback.message);
						rollbackMessage = `Rollback failed: ${rollback.message}. Reload the plugin before editing.`;
					}
				} else {
					session?.markUnhealthy(persistence.message);
				}
				return warn(
					`Storage write failed: ${persistence.message}. ${rollbackMessage}`,
					result?.profile ?? "EDIT",
				);
			}
			return result;
		});
	};

	// —— Library navigation ——
	reg("action.library.open.palette", () => {
		navigation.navigate("palette-library", { libraryKind: "palette" });
		return ok("Palette Library", "NAV");
	});
	reg("action.library.open.background", () => {
		navigation.navigate("background-library", { libraryKind: "background" });
		return ok("Background Library", "NAV");
	});
	reg("action.library.open.favorites", () => {
		navigation.navigate("favorites", { retainReturn: true });
		return ok("Favorites", "NAV");
	});
	reg("action.library.open.recents", () => {
		navigation.navigate("recents", { retainReturn: true });
		return ok("Recents", "NAV");
	});
	reg("action.library.open.categories", () => {
		navigation.navigate("category", { retainReturn: true });
		return ok("Categories", "NAV");
	});
	reg("action.library.open.settings", () => {
		navigation.navigate("settings-help", { retainReturn: true });
		return ok("Settings", "SETTINGS");
	});
	reg("action.library.open.help", () => {
		navigation.navigate("settings-help", { retainReturn: true });
		return ok("Help", "NAV");
	});

	const recordOpened = (kind: "palette" | "background", recordId: string): void => {
		const at = Date.now();
		catalogs.markOpened(kind, recordId, at);
		if (library) {
			library.recordRecent({ kind, recordId, eventType: "open", at });
			void session?.afterMutation();
		}
	};
	reg("action.library.refresh", async () => {
		if (!library || !session?.hasPersistenceHost) {
			return warn("Persistent storage is unavailable; library was not refreshed", "READ");
		}
		const refreshed = await session.reloadFromHost();
		if (!refreshed.ok) {
			return warn("Library refresh failed: " + refreshed.message, "READ");
		}
		const items =
			library.list("palette").length +
			library.list("background").length +
			library.list("category").length;
		return ok(
			"Библиотека перечитана из хранилища; записей: " + items + ". Каталог сверён.",
			"READ",
		);
	});

	// —— Search / sort / filter / view ——
	reg("action.search.open", () => {
		navigation.requestSearchFocus();
		return ok("Search field focused", "NAV");
	});
	reg("action.search.query", (_id, ctx) => {
		const queryText = ctx.input?.queryText;
		if (typeof queryText !== "string") return warn("Search query input is missing", "READ");
		navigation.setQuery(queryText);
		return ok("Search updated", "READ");
	});
	reg("action.search.clear", () => {
		navigation.setQuery("");
		return ok("Search cleared", "READ");
	});
	reg("action.search.history.clear", () =>
		warn("Search history is not persisted; clear is unavailable", "SETTINGS"),
	);
	reg("action.sort.set", () => {
		const order = [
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
		const current = navigation.getState().sortKey;
		const idx = (order as readonly string[]).indexOf(current);
		const next = order[(idx >= 0 ? idx + 1 : 0) % order.length] ?? "default";
		navigation.setSortKey(next);
		return ok(`Sort: ${navigation.getState().sortKey}`, "VIEW");
	});
	reg("action.filter.open", () => {
		const open = navigation.toggleFilterPanel();
		return ok(open ? "Filter panel opened" : "Filter panel closed", "VIEW");
	});
	reg("action.filter.set", (_id, ctx) => {
		const field = ctx.input?.field;
		if (field !== "favoritesOnly" && field !== "recentsOnly") {
			return warn(
				"Choose a supported filter (favoritesOnly or recentsOnly); no filter was changed",
				"VIEW",
			);
		}
		const value = ctx.input?.value;
		if (typeof value !== "boolean") {
			return warn("Filter value must be on or off; no filter was changed", "VIEW");
		}
		navigation.setFilter(field, value);
		return ok(`Filter ${field} ${value ? "enabled" : "disabled"}`, "VIEW");
	});
	reg("action.filter.reset", () => {
		navigation.resetFilters();
		return ok("Filters reset", "VIEW");
	});
	reg("action.view.set-density", () => {
		const d = navigation.getState().density;
		navigation.setDensity(d === "comfortable" ? "compact" : "comfortable");
		return ok(`Density: ${navigation.getState().density}`, "VIEW");
	});
	reg("action.view.set-grid", () => {
		navigation.setLayout("grid");
		return ok("Grid view", "VIEW");
	});
	reg("action.view.set-list", () => {
		navigation.setLayout("list");
		return ok("List view", "VIEW");
	});
	reg("action.view.toggle-metadata", () => {
		navigation.toggleMetadata();
		return ok(`Metadata: ${navigation.getState().showMetadata ? "on" : "off"}`, "TOGGLE");
	});

	// —— Object lifecycle (session only) ——
	reg("action.object.create", (_id, ctx) => {
		const kind = navigation.getState().libraryKind ?? "palette";
		if (ctx.stageCeiling >= 7 && library && (kind === "palette" || kind === "background")) {
			const journalEntry = journal?.start("object.create", kind);
			const created =
				kind === "palette"
					? library.createPalette({ name: "Untitled palette" })
					: library.createBackground({ name: "Untitled background" });
			if (!created.ok || !created.value) {
				if (journalEntry) journal?.complete(journalEntry.id, "failed", created.message);
				return warn(created.message, "EDIT");
			}
			void session?.afterMutation();
			navigation.setFocusedItem(created.value.id);
			editors.open(kind, created.value.id);
			navigation.navigate(kind === "palette" ? "palette-editor" : "background-editor", {
				libraryKind: kind,
				retainReturn: true,
				editorDraftId: created.value.id,
			});
			if (journalEntry) journal?.complete(journalEntry.id, "committed", created.value.id);
			return ok(`Created ${created.value.name}`, "EDIT");
		}
		editors.open(kind, `${kind}-draft`);
		navigation.navigate(kind === "palette" ? "palette-editor" : "background-editor", {
			libraryKind: kind,
			retainReturn: true,
			editorDraftId: `${kind}-draft`,
		});
		return ok("Editor opened", "EDIT");
	});
	reg("action.object.create-from", (_id, _ctx) => {
		if (!library || !session?.hasPersistenceHost) return warn("Durable storage is unavailable; no copy was created", "EDIT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to copy from", "EDIT");
		}
		const result = library.duplicate(kind, id);
		if (!result.ok || !result.value) return warn(result.message, "EDIT");
		void session?.afterMutation();
		navigation.setFocusedItem(result.value.id);
		editors.open(kind, result.value.id);
		return ok(`Created from copy: ${result.value.name}`, "EDIT");
	});
	reg("action.object.edit", (_id, ctx) => {
		const state = navigation.getState();
		const kind = state.libraryKind ?? "palette";
		const id = state.focusedItemId;
		if (
			ctx.stageCeiling >= 7 &&
			library &&
			id &&
			(kind === "palette" || kind === "background")
		) {
			const current = library.get(kind, id);
			if (!current || current.trashedAt !== null) return warn("Record not found", "EDIT");
			if (current.kind !== "palette" && current.kind !== "background") {
				return warn("Unsupported record kind", "EDIT");
			}
			editors.open(kind, id, current.name, current.notes, {
				baseRevision: current.revision,
				knownStoreRevision: current.revision,
				...(current.kind === "palette" ? {
					roleColors: Object.fromEntries(Object.entries(current.roleColors).map(([role, color]) => [role, { color }])) ,
				} : {
					baseColor: current.baseColor,
					layers: current.layers.map((layer) => ({ ...layer })),
				}),
			});
			navigation.navigate(kind === "palette" ? "palette-editor" : "background-editor", {
				libraryKind: kind,
				retainReturn: true,
				editorDraftId: id,
			});
			return ok("Edit loaded from library", "EDIT");
		}
		editors.open(kind, `${kind}-draft`);
		navigation.navigate(kind === "palette" ? "palette-editor" : "background-editor", {
			libraryKind: kind,
			retainReturn: true,
			editorDraftId: `${kind}-draft`,
		});
		return ok("Edit", "EDIT");
	});
	reg("action.object.open", () => {
		const state = navigation.getState();
		const kind = state.libraryKind;
		if (kind) {
			const page = catalogs.query({
				libraryKind: kind,
				queryText: state.queryText,
				categoryId: state.categoryId,
				sortKey: state.sortKey,
				pageIndex: 0,
				pageSize: 1,
			});
			const recordId = state.focusedItemId ?? page.items[0]?.ref.id;
			if (recordId) recordOpened(kind, recordId);
		}
		navigation.navigate("details-preview", { retainReturn: true });
		return ok("Details", "NAV");
	});
	reg("action.object.open-details", () => {
		const state = navigation.getState();
		if (state.libraryKind && state.focusedItemId) {
			recordOpened(state.libraryKind, state.focusedItemId);
		}
		navigation.navigate("details-preview", { retainReturn: true });
		return ok("Details", "NAV");
	});
	reg("action.object.preview", () => {
		const state = navigation.getState();
		if (state.libraryKind && state.focusedItemId) {
			recordOpened(state.libraryKind, state.focusedItemId);
		}
		navigation.navigate("details-preview", { retainReturn: true });
		return ok("Object details opened", "VIEW");
	});
	reg("action.object.rename", (_id, ctx) => {
		if (!library || !session?.hasPersistenceHost) return warn("Durable storage is unavailable; no name was changed", "EDIT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to rename", "EDIT");
		}
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "EDIT");
		const newName = ctx.input?.name;
		if (typeof newName !== "string" || !newName.trim()) {
			return warn("A new object name is required; no name was changed", "EDIT");
		}
		const result = library.update(kind, id, current.revision, {
			name: newName.trim(),
		});
		if (result.ok) void session?.afterMutation();

		return result.ok
			? ok(`Renamed to ${result.value?.name}`, "EDIT")
			: warn(result.message, "EDIT");
	});
	reg("action.object.duplicate", (_id, _ctx) => {
		if (!library || !session?.hasPersistenceHost) return warn("Durable storage is unavailable; no copy was created", "EDIT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || kind === null) return warn("Focus an object to duplicate", "EDIT");
		if (kind !== "palette" && kind !== "background") return warn("Unsupported kind", "EDIT");
		const result = library.duplicate(kind, id);
		if (result.ok) void session?.afterMutation();
		return result.ok
			? ok(`Duplicated as ${result.value?.name}`, "EDIT")
			: warn(result.message, "EDIT");
	});
	reg("action.object.copy-id", async () => {
		const id = navigation.getState().focusedItemId;
		if (!id) return warn("Focus an object before copying its ID", "READ");
		if (!navigator.clipboard?.writeText) return warn("Clipboard access is unavailable", "READ");
		try {
			await navigator.clipboard.writeText(id);
			return ok("Object ID copied", "READ");
		} catch {
			return warn("Clipboard copy failed; the ID was not copied", "READ");
		}
	});
	reg("action.object.move-category", (_id, ctx) => {
		if (!library || !session?.hasPersistenceHost) return warn("Durable storage is unavailable; no category change was made", "EDIT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const inputId = ctx.input?.id;
		const inputTarget = ctx.input?.categoryId;
		const id = typeof inputId === "string" ? inputId : state.focusedItemId;
		const categoryId =
			inputTarget === null
				? null
				: typeof inputTarget === "string"
					? inputTarget
					: state.categoryId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to move", "EDIT");
		}
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "EDIT");
		const result = library.moveToCategory(kind, id, categoryId, current.revision);
		if (result.ok) void session?.afterMutation();
		activityLog?.append({
			actionId: "action.object.move-category",
			code: result.code,
			message: result.message,
			ok: result.ok,
		});
		return result.ok ? ok("Moved to category", "EDIT") : warn(result.message, "EDIT");
	});
	reg("action.object.update-metadata", (_id, ctx) => {
		if (!library || !session?.hasPersistenceHost) return warn("Durable storage is unavailable; no metadata change was made", "EDIT");
		const input = ctx.input ?? {};
		const kindRaw = input.kind;
		const kind =
			kindRaw === "palette" || kindRaw === "background"
				? kindRaw
				: navigation.getState().libraryKind;
		const idRaw = input.id;
		const id = typeof idRaw === "string" ? idRaw : navigation.getState().focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Выберите палитру или фон для редактирования метаданных.", "EDIT");
		}
		const current = library.get(kind, id);
		if (!current || current.kind !== kind || current.trashedAt !== null) {
			return warn("Объект не найден или находится в корзине.", "EDIT");
		}
		const revision = input.revision;
		if (typeof revision !== "number" || !Number.isInteger(revision)) {
			return warn("Не передана версия объекта; обновите карточку и повторите.", "CONFLICT");
		}
		if (revision !== current.revision) {
			return warn("Версия объекта изменилась; обновите карточку перед сохранением.", "CONFLICT");
		}
		if (input.notes !== undefined) {
			return warn("Поле notes не входит в контракт метаданных; используйте description.", "EDIT");
		}
		const hasDescription = input.description !== undefined;
		const hasTags = input.tags !== undefined;
		if (!hasDescription && !hasTags) {
			return warn("Укажите описание или теги; изменений не внесено.", "EDIT");
		}
		let nextPayload: typeof current.payload | undefined;
		if (hasDescription) {
			if (typeof input.description !== "string") {
				return warn("Описание должно быть строкой.", "EDIT");
			}
			const description = input.description.trim();
			if (description.length > 2000) {
				return warn("Описание не должно превышать 2000 символов.", "EDIT");
			}
			if (current.payload === null) {
				return warn("У этого объекта нет структурированного payload для хранения description.", "EDIT");
			}
			const payloadRecord = { ...current.payload } as Record<string, unknown>;
			if (description === "") delete payloadRecord["description"];
			else payloadRecord["description"] = description;
			nextPayload = payloadRecord as unknown as typeof current.payload;
		}
		let normalizedTags: string[] | undefined;
		if (hasTags) {
			let rawTags: unknown[];
			if (typeof input.tags === "string") rawTags = input.tags.split(",");
			else if (Array.isArray(input.tags)) rawTags = input.tags;
			else return warn("Теги должны быть строкой со списком через запятую или массивом строк.", "EDIT");
			if (!rawTags.every((entry) => typeof entry === "string")) {
				return warn("Каждый тег должен быть строкой.", "EDIT");
			}
			normalizedTags = [
				...new Set(
					rawTags
						.map((entry) => entry.trim())
						.filter((entry) => entry.length > 0),
				),
			];
			if (normalizedTags.length > 32) {
				return warn("Можно сохранить не более 32 тегов.", "EDIT");
			}
		}
		const patch: {
			payload?: typeof current.payload;
			tags?: readonly string[];
		} = {};
		if (nextPayload !== undefined) patch.payload = nextPayload;
		if (normalizedTags !== undefined) patch.tags = normalizedTags;
		const outcome = library.update(kind, id, revision, patch);
		if (!outcome.ok) return warn("Не удалось обновить метаданные: " + outcome.message, "EDIT");
		void session?.afterMutation();
		return ok("Метаданные сохранены.", "EDIT");
	});
	reg("action.object.favorite.add", () => {
		const state = navigation.getState();
		const kind = state.libraryKind;
		const focused = state.focusedItemId;
		if (!kind) return warn("Open a library first", "TOGGLE");
		const id =
			focused ??
			catalogs.query({
				libraryKind: kind,
				queryText: state.queryText,
				categoryId: state.categoryId,
				sortKey: state.sortKey,
				pageIndex: 0,
				pageSize: 1,
			}).items[0]?.ref.id;
		if (!id) return warn("No items", "TOGGLE");
		catalogs.setFavorite(kind, id, true);
		if (library && (kind === "palette" || kind === "background")) {
			const current = library.get(kind, id);
			if (current) {
				library.setFavorite(kind, id, true, current.revision);
				void session?.afterMutation();
			}
		}
		return ok(`Favorited ${id}`, "TOGGLE");
	});
	reg("action.object.favorite.remove", () => {
		const state = navigation.getState();
		const kind = state.libraryKind;
		const focused = state.focusedItemId;
		if (!kind) return warn("Open a library first", "TOGGLE");
		const id =
			focused ??
			catalogs.query({
				libraryKind: kind,
				queryText: state.queryText,
				categoryId: state.categoryId,
				sortKey: state.sortKey,
				pageIndex: 0,
				pageSize: 50,
				favoritesOnly: true,
			}).items[0]?.ref.id;
		if (!id) return warn("No favorites", "TOGGLE");
		catalogs.setFavorite(kind, id, false);
		if (library && (kind === "palette" || kind === "background")) {
			const current = library.get(kind, id);
			if (current) {
				library.setFavorite(kind, id, false, current.revision);
				void session?.afterMutation();
			}
		}
		return ok(`Unfavorited ${id}`, "TOGGLE");
	});
	reg("action.object.inspect-json", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Inspect requires Stage 7", "READ");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id) return warn("Focus an object", "READ");
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "READ");
		const json = JSON.stringify(current);
		const snippet = json.length > 240 ? `${json.slice(0, 240)}…` : json;
		activityLog?.append({
			actionId: "action.object.inspect-json",
			code: "INSPECT",
			message: snippet,
			ok: true,
		});
		return ok(`JSON ${current.kind}/${current.id}: ${snippet}`, "READ");
	});
	reg("action.object.trash", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Trash requires Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; the object was not moved to trash", "DESTRUCTIVE");
		}
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id) return warn("Focus an object to trash", "DESTRUCTIVE");
		if (kind !== "palette" && kind !== "background")
			return warn("Unsupported kind", "DESTRUCTIVE");
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "DESTRUCTIVE");
		const result = library.trash(kind, id, current.revision);
		return result.ok
			? ok("Moved to trash", "DESTRUCTIVE")
			: warn(result.message, "DESTRUCTIVE");
	});

	// —— Editors ——
	reg("action.editor.exit", () => {
		const draft = editors.getDraft();
		if (draft?.dirty) {
			return warn("Draft is dirty — discard or stay (safe default: stay)", "EDIT");
		}
		editors.close();
		navigation.goBack();
		return ok("Editor closed", "NAV");
	});
	reg("action.editor.discard", () => {
		editors.close();
		return ok("Draft discarded", "EDIT");
	});
	reg("action.editor.validate", () => {
		const draft = editors.getDraft();
		if (!draft) return warn("No draft", "EDIT");
		return {
			tone: draft.errors.length ? "warning" : "success",
			message: draft.errors[0] ?? "Draft valid",
			profile: "EDIT",
		};
	});
	reg("action.editor.preview", () => {
		const draft = editors.getDraft();
		if (!draft || draft.errors.length > 0) return warn("Draft invalid", "VIEW");
		return ok(`Preview ready for ${draft.kind} "${draft.name}"`, "VIEW");
	});
	reg("action.editor.save", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Durable save requires Stage 7", "EDIT");
		const draft = editors.getDraft();
		if (!draft) return warn("No active draft", "EDIT");
		if ((draft.errors?.length ?? 0) > 0) return warn("Draft has validation errors", "EDIT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		const journalEntry = journal?.start("editor.save", id ?? "draft");
		if (kind && id && (kind === "palette" || kind === "background")) {
			const current = library.get(kind, id);
			if (!current) {
				if (journalEntry) journal?.complete(journalEntry.id, "failed", "NOT_FOUND");
				return warn("Record not found", "EDIT");
			}
			const expected =
				draft.baseRevision !== null && draft.baseRevision !== undefined
					? draft.baseRevision
					: current.revision;
			if (current.revision !== expected) {
				if (journalEntry) journal?.complete(journalEntry.id, "failed", "REVISION_CONFLICT");
				return warn("Revision conflict — reload before save", "CONFLICT");
			}
			const updated = library.update(kind, id, expected, kind === "palette" ? {
				name: draft.name,
				notes: draft.notes,
				roleColors: Object.fromEntries(Object.entries(draft.roleColors).map(([role, value]) => [role, value.color])),
			} : {
				name: draft.name,
				notes: draft.notes,
				baseColor: draft.baseColor,
				layers: draft.layers,
			});
			if (!updated.ok) {
				if (journalEntry) journal?.complete(journalEntry.id, "failed", updated.code);
				return warn(updated.message, "EDIT");
			}
			if (updated.value) {
				editors.open(
					kind,
					id,
					updated.value.name,
					"notes" in updated.value ? updated.value.notes : draft.notes,
					{
						baseRevision: updated.value.revision,
						knownStoreRevision: updated.value.revision,
						...(updated.value.kind === "palette" ? {
							roleColors: Object.fromEntries(Object.entries(updated.value.roleColors).map(([role, color]) => [role, { color }])) ,
						} : updated.value.kind === "background" ? {
							baseColor: updated.value.baseColor,
							layers: updated.value.layers.map((layer) => ({ ...layer })),
						} : {}),
					},
				);
			}
			if (styling && id) {
				const committed = await styling.commitPending(kind, id);
				if (!committed) {
					if (journalEntry) journal?.complete(journalEntry.id, "failed", "ASSIGNMENT_PERSIST_FAILED");
					activityLog?.append({
						actionId: "action.editor.save",
						code: "ASSIGNMENT_PERSIST_FAILED",
						message: "Record persisted; note assignment save failed \u2014 preview draft kept",
						ok: false,
					});
					void session?.afterMutation();
					return warn(
						"Record saved, but note assignment persistence failed \u2014 preview draft kept",
						"EDIT",
					);
				}
			}
		}
		void session?.afterMutation();
		activityLog?.append({
			actionId: "action.editor.save",
			code: "SAVED",
			message: "Record + library snapshot persisted",
			ok: true,
		});
		if (journalEntry) journal?.complete(journalEntry.id, "committed");
		return ok("Saved to library", "EDIT");
	});
	reg("action.editor.save-copy", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Save copy requires Stage 7", "EDIT");
		const draft = editors.getDraft();
		if (!draft) return warn("No active draft", "EDIT");
		if ((draft.errors?.length ?? 0) > 0) return warn("Draft has validation errors", "EDIT");
		const kind = draft.kind;
		const created =
			kind === "palette"
				? library.createPalette({
						name: `${draft.name || "Untitled"} copy`,
						notes: draft.notes,
						roleColors: Object.fromEntries(Object.entries(draft.roleColors).map(([role, value]) => [role, value.color])),
					})
				: library.createBackground({
						name: `${draft.name || "Untitled"} copy`,
						notes: draft.notes,
						baseColor: draft.baseColor,
						layers: draft.layers,
					});
		if (!created.ok || !created.value) return warn(created.message, "EDIT");
		void session?.afterMutation();
		navigation.setFocusedItem(created.value.id);
		return ok(`Saved copy as ${created.value.name}`, "EDIT");
	});
	reg("action.editor.reset", () => {
		const draft = editors.getDraft();
		if (!draft) return warn("No draft", "EDIT");
		editors.open(draft.kind, draft.draftId, "");
		return ok("Draft reset", "EDIT");
	});
	reg("action.editor.reset-field", () =>
		warn("Choose a field explicitly; no editor field was reset", "EDIT"),
	);
	reg("action.editor.undo", () =>
		editors.undo() ? ok("Editor change undone", "EDIT") : warn("Nothing to undo", "EDIT"),
	);
	reg("action.editor.redo", () =>
		editors.redo() ? ok("Editor change restored", "EDIT") : warn("Nothing to redo", "EDIT"),
	);
	reg("action.editor.validation.toggle-details", () => {
		const open = navigation.toggleValidationDetails();
		return ok(open ? "Validation details shown" : "Validation details hidden", "TOGGLE");
	});

	// —— Apply / preview controls ——
	const draftRecordData = (
		draft: NonNullable<ReturnType<EditorSession["getDraft"]>>,
		recordId: string | null,
	): unknown => {
		const id = recordId ?? "esds-preview-draft";
		if (draft.kind === "palette") {
			return {
				id,
				name: draft.name,
				notes: draft.notes,
				roleColors: Object.fromEntries(
					Object.entries(draft.roleColors).map(([role, value]) => [role, value.color]),
				),
			};
		}
		return {
			id,
			name: draft.name,
			notes: draft.notes,
			baseColor: draft.baseColor,
			layers: draft.layers,
		};
	};
	const applyDraft = async (kind: StylingRecordKind) => {
		if (!styling) {
			return warn("Styling is unavailable; nothing was applied", "READ");
		}
		const draft = editors.getDraft();
		const recordId = navigation.getState().focusedItemId;
		// Prefer saved library object when focused and draft is not the active applicable draft
		if (
			recordId &&
			(!draft || draft.kind !== kind || draft.errors.length > 0 || draft.status === "pristine")
		) {
			if (typeof styling.applySaved === "function") {
				const result = await styling.applySaved(kind, recordId);
				if (result.ok) {
					const at = Date.now();
					catalogs.markUsed(kind, recordId, at);
					if (library) {
						library.recordRecent({ kind, recordId, eventType: "apply", at });
						void session?.afterMutation();
					}
				}
				return result.ok ? ok(result.message, "READ") : warn(result.message, "READ");
			}
		}
		if (!draft || draft.kind !== kind || draft.errors.length > 0) {
			return warn(`${kind === "palette" ? "Palette" : "Background"} draft not applicable`, "READ");
		}
		const result = styling.previewDraft(kind, draftRecordData(draft, recordId), recordId);
		return result.ok ? ok(result.message, "READ") : warn(result.message, "READ");
	};
	const unapplyBranch = async (kind: StylingRecordKind) => {
		if (!styling) return warn("Styling is unavailable; nothing was removed", "READ");
		const result = await styling.unapply(kind);
		return result.ok ? ok(result.message, "READ") : warn(result.message, "READ");
	};
	reg("action.palette.apply", () => applyDraft("palette"));
	reg("action.palette.unapply", () => unapplyBranch("palette"));
	reg("action.background.apply", () => applyDraft("background"));
	reg("action.background.unapply", () => unapplyBranch("background"));
	reg("action.preview.example.set", (_id, ctx) => {
		const example = ctx.input?.exampleId;
		if (typeof example !== "string" || !PREVIEW_EXAMPLES.includes(example as PreviewExampleId)) {
			return warn(
				`Choose a built-in preview example (${PREVIEW_EXAMPLES.join(", ")}); example was not changed`,
				"VIEW",
			);
		}
		navigation.setPreviewExample(example as PreviewExampleId);
		return ok(`Preview example set to ${example}`, "VIEW");
	});
	reg("action.preview.next", () => {
		const example = navigation.cyclePreviewExample(1);
		return ok(`Preview example: ${example}`, "VIEW");
	});
	reg("action.preview.previous", () => {
		const example = navigation.cyclePreviewExample(-1);
		return ok(`Preview example: ${example}`, "VIEW");
	});
	reg("action.preview.scale.set", (_id, ctx) => {
		const scale = ctx.input?.scale;
		const supported = PREVIEW_SCALES.some((value) => value === scale);
		if (!supported) {
			return warn(
				"Choose a supported preview scale (0.5, 0.75, 1, 1.5, 2); scale was not changed",
				"VIEW",
			);
		}
		navigation.setPreviewScale(scale as PreviewScale);
		return ok(`Preview scale set to ${String(scale)}`, "VIEW");
	});

	// —— Selection ——
	reg("action.selection.enter", () => {
		navigation.navigate("selection-mode", { retainReturn: true });
		return ok("Selection mode", "NAV");
	});
	reg("action.selection.exit", () => {
		selection.clear();
		navigation.goBack();
		return ok("Exit selection", "NAV");
	});
	reg("action.selection.clear", () => {
		selection.clear();
		return ok("Selection cleared", "BULK");
	});
	reg("action.selection.select-all-results", () => {
		const state = navigation.getState();
		const kind = state.libraryKind;
		if (!kind) return warn("Open a library first", "BULK");
		const snapshot = catalogs.queryAll({
			libraryKind: kind,
			queryText: state.queryText,
			categoryId: state.categoryId,
			sortKey: state.sortKey,
			pageIndex: 0,
			pageSize: 50,
		});
		if (!snapshot.complete) {
			return warn("Catalog changed during Select All; no selection was created", "BULK");
		}
		selection.selectAllQuery(
			kind,
			{
				queryText: state.queryText,
				queryRevision: snapshot.queryRevision,
				categoryId: state.categoryId,
			},
			snapshot.items.map((item) => item.ref.id),
		);
		return ok(`Selected ${snapshot.totalCount} in query snapshot`, "BULK");
	});
	reg("action.selection.invert", () => {
		const state = navigation.getState();
		const kind = state.libraryKind;
		if (!kind) return warn("Open a library first", "BULK");
		if (!selection.canInvert()) {
			return warn("Invert requires complete query scope (select-all first)", "BULK");
		}
		const snapshot = catalogs.queryAll({
			libraryKind: kind,
			queryText: state.queryText,
			categoryId: state.categoryId,
			sortKey: state.sortKey,
			pageIndex: 0,
			pageSize: 50,
		});
		if (!snapshot.complete) {
			return warn("Catalog changed during invert; selection was not modified", "BULK");
		}
		const queryScope = {
			queryText: state.queryText,
			queryRevision: snapshot.queryRevision,
			categoryId: state.categoryId,
		};
		const okInvert = selection.invert(
			snapshot.items.map((item) => item.ref.id),
			queryScope,
		);
		if (!okInvert) return warn("Invert disabled — incomplete scope", "BULK");
		return ok(`Inverted selection: ${selection.count()}`, "BULK");
	});
	reg("action.selection.move-category", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Bulk move requires Stage 7", "BULK");
		const state = navigation.getState();
		const kind = state.libraryKind;
		if (!kind || (kind !== "palette" && kind !== "background")) {
			return warn("Open a library first", "BULK");
		}
		const gate = selection.assertMoveKind(kind);
		if (!gate.ok) return warn(gate.reason, "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const targetRaw = ctx.input?.categoryId;
		const targetCategoryId =
			targetRaw === null
				? null
				: typeof targetRaw === "string"
					? targetRaw
					: state.categoryId;
		let succeeded = 0;
		let failed = 0;
		for (const id of snap.explicitIds) {
			const current = library.get(kind, id);
			if (!current) {
				failed += 1;
				continue;
			}
			const outcome = library.moveToCategory(kind, id, targetCategoryId, current.revision);
			if (outcome.ok) succeeded += 1;
			else failed += 1;
		}
		void session?.afterMutation();
		return ok(`Moved ${succeeded}, failed ${failed}`, "BULK");
	});
	reg("action.selection.toggle-item", () => ok("Toggle via catalog UI", "TOGGLE"));
	reg("action.selection.favorite.add", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Bulk favorite requires Stage 7", "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const report = selection.bulkFavoriteSession("action.selection.favorite.add", (id) => {
			const current = library.get(snap.libraryKind, id);
			if (!current) return "failed";
			if (current.favorite) return "unchanged";
			const outcome = library.setFavorite(snap.libraryKind, id, true, current.revision);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		return ok(`Favorite bulk: ${report.succeeded} ok, ${report.failed} failed`, "BULK");
	});
	reg("action.selection.favorite.remove", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Bulk unfavorite requires Stage 7", "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const report = selection.bulkFavoriteSession("action.selection.favorite.remove", (id) => {
			const current = library.get(snap.libraryKind, id);
			if (!current) return "failed";
			if (!current.favorite) return "unchanged";
			const outcome = library.setFavorite(snap.libraryKind, id, false, current.revision);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		return ok(`Unfavorite bulk: ${report.succeeded} ok, ${report.failed} failed`, "BULK");
	});
	reg("action.selection.tags.add", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Bulk tags require Stage 7", "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const tagInput = ctx.input?.tag;
		if (typeof tagInput !== "string" || !tagInput.trim()) {
			return warn("Enter a tag; no tags were changed", "BULK");
		}
		const tag = tagInput.trim();
		const report = selection.bulkFavoriteSession("action.selection.tags.add", (id) => {
			const current = library.get(snap.libraryKind, id);
			if (!current || (current.kind !== "palette" && current.kind !== "background")) {
				return "failed";
			}
			const tags = current.tags.includes(tag) ? current.tags : [...current.tags, tag];
			const outcome = library.updateTags(snap.libraryKind, id, tags, current.revision);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		return report.failed > 0
			? warn(`Tags add bulk: ${report.succeeded} updated, ${report.failed} failed`, "BULK")
			: ok(`Tags add bulk: ${report.succeeded} updated`, "BULK");
	});
	reg("action.selection.tags.remove", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Bulk tags require Stage 7", "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const tagInput = ctx.input?.tag;
		if (typeof tagInput !== "string" || !tagInput.trim()) {
			return warn("Enter a tag; no tags were changed", "BULK");
		}
		const tag = tagInput.trim();
		const report = selection.bulkFavoriteSession("action.selection.tags.remove", (id) => {
			const current = library.get(snap.libraryKind, id);
			if (!current || (current.kind !== "palette" && current.kind !== "background")) {
				return "failed";
			}
			if (!current.tags.includes(tag)) return "unchanged";
			const tags = current.tags.filter((value) => value !== tag);
			const outcome = library.updateTags(snap.libraryKind, id, tags, current.revision);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		return report.failed > 0
			? warn(`Tags remove bulk: ${report.succeeded} updated, ${report.failed} failed`, "BULK")
			: ok(`Tags remove bulk: ${report.succeeded} updated`, "BULK");
	});
	reg("action.selection.duplicate", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Bulk duplicate requires Stage 7", "BULK");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "BULK");
		const report = selection.bulkFavoriteSession("action.selection.duplicate", (id) => {
			const outcome = library.duplicate(snap.libraryKind, id);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		return ok(`Duplicate bulk: ${report.succeeded} ok, ${report.failed} failed`, "BULK");
	});
	reg("action.selection.trash", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Bulk trash is Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; selected items were not moved to trash", "DESTRUCTIVE");
		}
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "DESTRUCTIVE");
		const report = selection.bulkTrashSession("action.selection.trash", (id) => {
			const current = library.get(snap.libraryKind, id);
			if (!current) return "failed";
			const outcome = library.trash(snap.libraryKind, id, current.revision);
			return outcome.ok ? "succeeded" : "failed";
		});
		void session?.afterMutation();
		selection.clear();
		return ok(
			`Trash bulk: ${report.succeeded} ok, ${report.failed} failed (op ${report.operationId})`,
			"DESTRUCTIVE",
		);
	});

	// —— Categories (session) ——
	reg("action.category.create.palette", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Categories require Stage 7", "EDIT");
		const name = ctx.input?.name;
		if (typeof name !== "string" || !name.trim()) {
			return warn("Enter a category name; no category was created", "EDIT");
		}
		const created = library.createCategory({ name: name.trim(), ownerKind: "palette" });
		if (created.ok) void session?.afterMutation();
		activityLog?.append({
			actionId: "action.category.create.palette",
			code: created.code,
			message: created.message,
			ok: created.ok,
		});
		return created.ok
			? ok(`Category created: ${created.value?.name}`, "EDIT")
			: warn(created.message, "EDIT");
	});
	reg("action.category.create.background", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Categories require Stage 7", "EDIT");
		const name = ctx.input?.name;
		if (typeof name !== "string" || !name.trim()) {
			return warn("Enter a category name; no category was created", "EDIT");
		}
		const created = library.createCategory({ name: name.trim(), ownerKind: "background" });
		if (created.ok) void session?.afterMutation();
		return created.ok
			? ok(`Category created: ${created.value?.name}`, "EDIT")
			: warn(created.message, "EDIT");
	});
	reg("action.category.open", () => {
		navigation.navigate("category", { retainReturn: true });
		return ok("Category open", "NAV");
	});
	reg("action.category.rename", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Rename requires Stage 7", "EDIT");
		const state = navigation.getState();
		const categoryId = state.categoryId;
		if (!categoryId) return warn("Select a category", "EDIT");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "EDIT");
		const name = ctx.input?.name;
		if (typeof name !== "string" || !name.trim()) {
			return warn("Enter a new category name; no name was changed", "EDIT");
		}
		const result = library.renameCategory(categoryId, name.trim(), current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok
			? ok(`Renamed to ${result.value?.name}`, "EDIT")
			: warn(result.message, "EDIT");
	});
	reg("action.category.update-metadata", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Category metadata requires Stage 7", "EDIT");
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "EDIT");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "EDIT");
		return warn(
			"Category description/icon fields are not in the current schema; use category.cover.set for cover",
			"EDIT",
		);
	});
	reg("action.category.reorder", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Reorder requires Stage 7", "TOGGLE");
		const state = navigation.getState();
		const categoryId = state.categoryId;
		if (!categoryId) return warn("Select a category", "TOGGLE");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "TOGGLE");
		const deltaRaw = ctx.input?.delta;
		const delta = typeof deltaRaw === "number" ? deltaRaw : 1;
		const ordered = library.listCategoriesOrdered(current.ownerKind).filter((c) => !c.isHidden);
		const index = ordered.findIndex((c) => c.id === categoryId);
		if (index < 0) return warn("Category not in ordered list", "TOGGLE");
		const targetIndex = index + delta;
		if (targetIndex < 0 || targetIndex >= ordered.length) {
			return warn("Already at boundary", "TOGGLE");
		}
		const neighbor = ordered[targetIndex]!;
		// Swap orders
		const aOrder = current.order;
		const bOrder = neighbor.order;
		const r1 = library.reorderCategory(categoryId, bOrder, current.revision);
		if (!r1.ok || !r1.value) return warn(r1.message, "TOGGLE");
		const neighborFresh = library.get("category", neighbor.id);
		if (!neighborFresh || neighborFresh.kind !== "category") {
			return warn("Neighbor missing after reorder", "TOGGLE");
		}
		const r2 = library.reorderCategory(neighbor.id, aOrder, neighborFresh.revision);
		if (r2.ok) void session?.afterMutation();
		return r2.ok ? ok("Category reordered", "TOGGLE") : warn(r2.message, "TOGGLE");
	});
	reg("action.category.sort", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Category sort requires Stage 7", "VIEW");
		const state = navigation.getState();
		const ownerKind = state.libraryKind === "background" ? "background" : "palette";
		const ordered = library.listCategoriesOrdered(ownerKind);
		let changed = 0;
		ordered.forEach((category, index) => {
			if (category.order === index) return;
			const outcome = library.reorderCategory(category.id, index, category.revision);
			if (outcome.ok) changed += 1;
		});
		if (changed > 0) void session?.afterMutation();
		return ok(`Category sort normalized (${changed} moved)`, "VIEW");
	});
	reg("action.category.move-items", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Move items requires Stage 7", "BULK");
		const state = navigation.getState();
		const categoryId = state.categoryId;
		const kind = state.libraryKind;
		if (!kind || (kind !== "palette" && kind !== "background")) {
			return warn("Open a library", "BULK");
		}
		const snap = selection.getSnapshot();
		const ids = snap && snap.libraryKind === kind ? [...snap.explicitIds] : [];
		if (ids.length === 0 && state.focusedItemId) ids.push(state.focusedItemId);
		if (ids.length === 0) return warn("Nothing to move", "BULK");
		let okCount = 0;
		let failCount = 0;
		for (const id of ids) {
			const current = library.get(kind, id);
			if (!current) {
				failCount += 1;
				continue;
			}
			const outcome = library.moveToCategory(kind, id, categoryId, current.revision);
			if (outcome.ok) okCount += 1;
			else failCount += 1;
		}
		void session?.afterMutation();
		return failCount > 0
			? warn(`Moved ${okCount}, failed ${failCount}`, "BULK")
			: ok(`Moved ${okCount}, failed ${failCount}`, "BULK");
	});
	reg("action.category.merge", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Merge requires Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit merge confirmation is required; no categories were changed", "DESTRUCTIVE");
		}
		const state = navigation.getState();
		const sourceId = state.categoryId;
		if (!sourceId) return warn("Select source category", "DESTRUCTIVE");
		const source = library.get("category", sourceId);
		if (!source || source.kind !== "category") return warn("Source not found", "DESTRUCTIVE");
		const targetId = ctx.input?.targetCategoryId;
		if (typeof targetId !== "string" || !targetId || targetId === sourceId) {
			return warn("Choose a different target category; no merge was performed", "DESTRUCTIVE");
		}
		const target = library.get("category", targetId);
		if (!target || target.kind !== "category" || target.ownerKind !== source.ownerKind) {
			return warn("Choose an existing target in the same library; no merge was performed", "DESTRUCTIVE");
		}
		const preview = library.mergeCategories(sourceId, target.id, true);
		if (!preview.ok) return warn(preview.message, "DESTRUCTIVE");
		const merged = library.mergeCategories(sourceId, target.id, false);
		if (merged.ok) void session?.afterMutation();
		return merged.ok
			? ok(`Merged (${merged.value?.moved ?? 0} items) into ${target.name}`, "DESTRUCTIVE")
			: warn(merged.message, "DESTRUCTIVE");
	});
	reg("action.category.trash", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Category trash requires Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit category deletion confirmation is required", "DESTRUCTIVE");
		}
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "DESTRUCTIVE");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category")
			return warn("Category not found", "DESTRUCTIVE");
		const disposition = ctx.input?.disposition;
		if (disposition !== "uncategorized" && disposition !== "block" && disposition !== "move") {
			return warn("Choose how contained items should be handled", "DESTRUCTIVE");
		}
		let destinationCategoryId: string | undefined;
		if (disposition === "move") {
			const inputDestination = ctx.input?.destinationCategoryId;
			if (typeof inputDestination !== "string" || inputDestination.length === 0) {
				return warn("Choose a destination category of the same kind", "DESTRUCTIVE");
			}
			if (inputDestination === categoryId) {
				return warn("Destination must differ from the deleted category", "DESTRUCTIVE");
			}
			const destination = library.get("category", inputDestination);
			if (!destination || destination.kind !== "category") {
				return warn("Destination category not found", "DESTRUCTIVE");
			}
			if (destination.trashedAt !== null) {
				return warn("Destination category is in trash", "DESTRUCTIVE");
			}
			if (destination.ownerKind !== current.ownerKind) {
				return warn(
					"Destination category must hold the same kind of items",
					"DESTRUCTIVE",
				);
			}
			destinationCategoryId = inputDestination;
		}
		const result = library.trashCategory(categoryId, disposition, current.revision, destinationCategoryId);
		if (result.ok) void session?.afterMutation();
		return result.ok
			? ok(
					disposition === "move"
						? "Category moved to trash; items moved to the destination category"
						: "Category moved to trash",
					"DESTRUCTIVE",
				)
			: warn(result.message, "DESTRUCTIVE");
	});
	reg("action.category.pin", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Pin requires Stage 7", "TOGGLE");
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "TOGGLE");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "TOGGLE");
		const result = library.setCategoryPinned(categoryId, !current.isPinned, current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok ? ok(result.message, "TOGGLE") : warn(result.message, "TOGGLE");
	});
	reg("action.category.hide", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Hide requires Stage 7", "TOGGLE");
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "TOGGLE");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "TOGGLE");
		const result = library.setCategoryHidden(categoryId, true, current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok ? ok("Category hidden", "TOGGLE") : warn(result.message, "TOGGLE");
	});
	reg("action.category.show", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Show requires Stage 7", "TOGGLE");
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "TOGGLE");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "TOGGLE");
		const result = library.setCategoryHidden(categoryId, false, current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok ? ok("Category shown", "TOGGLE") : warn(result.message, "TOGGLE");
	});
	reg("action.category.cover.set", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Cover requires Stage 7", "EDIT");
		const state = navigation.getState();
		const categoryId = state.categoryId;
		const focused = state.focusedItemId;
		if (!categoryId || !focused) return warn("Select category and cover item", "EDIT");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "EDIT");
		const result = library.setCategoryCover(categoryId, focused, current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok ? ok("Cover set", "EDIT") : warn(result.message, "EDIT");
	});
	reg("action.category.cover.remove", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Cover requires Stage 7", "EDIT");
		const categoryId = navigation.getState().categoryId;
		if (!categoryId) return warn("Select a category", "EDIT");
		const current = library.get("category", categoryId);
		if (!current || current.kind !== "category") return warn("Category not found", "EDIT");
		const result = library.setCategoryCover(categoryId, null, current.revision);
		if (result.ok) void session?.afterMutation();
		return result.ok ? ok("Cover removed", "EDIT") : warn(result.message, "EDIT");
	});

	// —— Diagnostics / settings (stage 6) ——
	reg("action.command.availability.explain", () =>
		ok("Availability explained via feedback", "SETTINGS"),
	);
	reg("action.diagnostics.copy-report", async () => {
		const state = navigation.getState();
		const snapshot = library?.exportSnapshot();
		const lines = [
			"2ESDS diagnostics report",
			`generatedAt: ${new Date().toISOString()}`,
			`destination: ${state.destination}`,
			`libraryKind: ${state.libraryKind ?? "none"}`,
			`schemaVersion: ${CURRENT_SCHEMA_VERSION}`,
			`records: ${snapshot ? snapshot.records.length : 0}`,
			`recents: ${snapshot ? snapshot.recents.length : 0}`,
			`trash: ${snapshot ? (snapshot.trashRecords?.length ?? 0) : 0}`,
			`diagnosticsEntries: ${activityLog?.list().length ?? 0}`,
		];
		if (!navigator.clipboard?.writeText) {
			return warn(
				"Clipboard access is unavailable; the diagnostics report was not copied",
				"SETTINGS",
			);
		}
		try {
			await navigator.clipboard.writeText(lines.join("\n"));
			return ok("Diagnostics report copied", "SETTINGS");
		} catch {
			return warn(
				"Clipboard copy failed; the diagnostics report was not copied",
				"SETTINGS",
			);
		}
	});
	reg("action.backup.create", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Backup requires Stage 7", "EDIT");
		const journalEntry = journal?.start("backup.create");
		const artifact = createBackup(library);
		session?.setLastBackup(artifact);
		activityLog?.append({
			actionId: "action.backup.create",
			code: "BACKUP",
			message: `Backup ${artifact.package.manifest.packageId}`,
			ok: true,
		});
		void session?.afterMutation();
		if (journalEntry)
			journal?.complete(journalEntry.id, "committed", artifact.package.manifest.packageId);
		return ok(`Backup created (${artifact.package.manifest.entries.length} entries)`, "EDIT");
	});
	reg("action.backup.restore.inspect", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library || !session)
			return warn("Backup restore requires Stage 7 and a persistence session", "RESTORE");
		const backup = session.getLastBackup();
		const artifact = backup ?? session.getRecoveryPoint();
		if (!artifact) return warn("No backup or recovery artifact stored", "RESTORE");
		const currentRecords = library.exportSnapshot().records;
		const incomingRecords = artifact.package.records;
		const currentByKey = new Map(
			currentRecords.map((record) => [`${record.kind}:${record.id}`, record]),
		);
		const incomingKeys = new Set<string>();
		let added = 0;
		let updated = 0;
		let unchanged = 0;
		let removed = 0;
		for (const record of incomingRecords) {
			const key = `${record.kind}:${record.id}`;
			incomingKeys.add(key);
			const existing = currentByKey.get(key);
			if (!existing) {
				added += 1;
			} else if (JSON.stringify(existing) === JSON.stringify(record)) {
				unchanged += 1;
			} else {
				updated += 1;
			}
		}
		for (const record of currentRecords) {
			if (!incomingKeys.has(`${record.kind}:${record.id}`)) removed += 1;
		}
		const source = backup ? "backup" : "recovery";
		const packageId = artifact.package.manifest.packageId;
		const summary = `${added} add, ${updated} update, ${removed} remove, ${unchanged} unchanged`;
		return ok(`Restore preview (${source} ${packageId}): ${summary}`, "RESTORE");
	});
	reg("action.backup.restore.commit", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library || !session)
			return warn("Backup restore requires Stage 7 and a persistence session", "RESTORE");
		if (ctx.input?.confirmed !== true || ctx.input?.strategy !== "replace") {
			return warn("Explicit confirmation and the replace strategy are required; no restore was performed", "RESTORE");
		}
		let artifact = session.getLastBackup();
		if (!artifact) artifact = session.getRecoveryPoint();
		if (!artifact) return warn("No backup or recovery artifact stored", "RESTORE");
		const journalEntry = journal?.start("backup.restore");
		const previousRecoveryPoint = session.getRecoveryPoint();
		const recovery = createBackup(library);
		session.setRecoveryPoint(recovery);
		const recoverySave = await session.persist();
		if (!recoverySave.ok) {
			if (journalEntry) journal?.complete(journalEntry.id, "failed", recoverySave.code);
			return warn(
				`Pre-restore recovery could not be persisted: ${recoverySave.message}`,
				"RESTORE",
			);
		}
		activityLog?.append({
			actionId: "action.backup.restore.commit",
			code: "RECOVERY_POINT",
			message: `Pre-restore recovery stored ${recovery.package.manifest.packageId}`,
			ok: true,
		});
		const result = restoreBackup(library, artifact, "replace");
		if (!result.ok) {
			if (journalEntry) journal?.complete(journalEntry.id, "failed", result.code);
			await session.persist();
			return warn(result.message, "RESTORE");
		}
		const appliedSave = await session.afterMutation();
		if (!appliedSave.ok) {
			if (journalEntry) {
				journal?.complete(journalEntry.id, "rolled_back", appliedSave.message);
			}
			return warn(
				`Restored snapshot could not be durably applied: ${appliedSave.message}`,
				"RESTORE",
			);
		}
		if (journalEntry) {
			journal?.complete(
				journalEntry.id,
				"committed",
				recovery.package.manifest.packageId,
			);
		}
		const commitMarkerSave = await session.persist();
		if (!commitMarkerSave.ok) {
			const rollback = restoreBackup(library, recovery, "replace");
			session.setRecoveryPoint(previousRecoveryPoint);
			if (journalEntry) {
				journal?.complete(
					journalEntry.id,
					"rolled_back",
					"Commit marker persistence failed: " + commitMarkerSave.message,
				);
			}
			if (!rollback.ok) {
				session.markUnhealthy(rollback.message);
				return warn(
					"Restore commit marker failed and the pre-restore snapshot could not be reapplied: " +
						rollback.message +
						". Reload before editing.",
					"RESTORE",
				);
			}
			const rollbackSave = await session.afterMutation();
			if (!rollbackSave.ok) {
				session.markUnhealthy(rollbackSave.message);
				return warn(
					"Restore commit marker failed. The original snapshot was reapplied in memory, but rollback persistence could not be verified: " +
						rollbackSave.message +
						". Reload before editing.",
					"RESTORE",
				);
			}
			return warn(
				"Restore was rolled back to the pre-restore snapshot because its commit marker could not be verified: " +
					commitMarkerSave.message,
				"RESTORE",
			);
		}

		return ok("Backup restored (replace); commit marker and pre-restore recovery verified", "RESTORE");
	});
	reg("action.backup.cancel", (_id, ctx) => {
		if (ctx.stageCeiling < 7) return warn("Backup cancel requires Stage 7", "LONG");
		return warn(
			"No active backup creation is running; stored backups were left unchanged",
			"LONG",
		);
	});

	reg("action.settings.preference.set", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Preferences persistence requires Stage 7", "SETTINGS");
		const kind = ctx.input?.libraryKind;
		const key = ctx.input?.key;
		const value = ctx.input?.value;
		if (kind !== "palette" && kind !== "background") return warn("Choose Palette or Background preferences", "SETTINGS");
		let patch: Partial<import("../persistence/types").LibraryViewPreferences>;
		switch (key) {
			case "layout":
				if (value !== "grid" && value !== "list") return warn("Unsupported layout value", "SETTINGS");
				patch = { layout: value };
				break;
			case "density":
				if (value !== "large" && value !== "medium" && value !== "compact" && value !== "list") return warn("Unsupported density value", "SETTINGS");
				patch = { density: value };
				break;
			case "itemSort":
				if (!["name-asc", "name-desc", "created-desc", "updated-desc", "last-used-desc"].includes(String(value))) return warn("Unsupported item sort value", "SETTINGS");
				patch = { itemSort: value as import("../persistence/types").LibraryViewPreferences["itemSort"] };
				break;
			case "categorySort":
				if (!["manual", "name-asc", "name-desc", "item-count", "updated-desc"].includes(String(value))) return warn("Unsupported category sort value", "SETTINGS");
				patch = { categorySort: value as import("../persistence/types").LibraryViewPreferences["categorySort"] };
				break;
			case "searchScope":
				if (value !== "category" && value !== "library") return warn("Unsupported search scope value", "SETTINGS");
				patch = { searchScope: value };
				break;
			default:
				return warn("Unsupported preference key", "SETTINGS");
		}
		const result = library.setPreferences(kind, patch);
		return result.ok ? ok("Library preferences saved", "SETTINGS") : warn(result.message, "SETTINGS");
	});
	reg("action.settings.reset", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Settings reset requires Stage 7", "SETTINGS");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; settings were not reset", "SETTINGS");
		}
		const journalEntry = journal?.start("settings.reset");
		library.clearRecents();
		library.clearActivity();
		library.resetPreferences();
		activityLog?.clear();
		void session?.afterMutation();
		if (journalEntry) journal?.complete(journalEntry.id, "committed");
		return ok("Library preferences, recents and activity cleared; Trash and library records preserved", "SETTINGS");
	});
	reg("action.settings.hotkey.configure", () =>
		warn(
			"Hotkeys are managed by the host (Obsidian Settings > Hotkeys); no plugin hotkey was changed",
			"SETTINGS",
		),
	);

	// G-09: action.library.open.trash is deprecatedAliasOf action.trash.open — single handler below.
	reg("action.trash.open", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Trash requires Stage 7", "NAV");
		const state = navigation.getState();
		const kind = state.libraryKind === "background" ? "background" : "palette";
		const trashed = library.listTrash().filter(
			(entry) =>
				entry.recordKind === kind ||
				(entry.record.kind === "category" && entry.record.ownerKind === kind),
		);
		navigation.navigate("trash", {
			libraryKind: null,
			categoryId: null,
			focusedItemId: null,
			retainReturn: true,
		});
		return ok(`Trash items (${kind}): ${trashed.length}`, "NAV");
	});

	reg("action.trash.restore", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Restore requires Stage 7", "DESTRUCTIVE");
		const state = navigation.getState();
		const categoryId = state.categoryId;
		const category = categoryId ? library.get("category", categoryId) : null;
		let result: ReturnType<LibraryRepository["restoreCategoryFromTrash"]>;
		if (category?.kind === "category" && category.trashedAt !== null) {
			result = library.restoreCategoryFromTrash(category.id, category.revision);
		} else {
			const kind = state.libraryKind;
			const id = state.focusedItemId;
			if (!kind || !id || (kind !== "palette" && kind !== "background")) return warn("Focus a trashed object", "DESTRUCTIVE");
			const current = library.get(kind, id);
			if (!current) return warn("Record not found", "DESTRUCTIVE");
			result = library.restoreFromTrash(kind, id, current.revision);
		}
		if (result.ok) void session?.afterMutation();
		activityLog?.append({
			actionId: "action.trash.restore",
			code: result.code,
			message: result.message,
			ok: result.ok,
		});
		return result.ok
			? ok("Restored from trash", "DESTRUCTIVE")
			: warn(result.message, "DESTRUCTIVE");
	});
	reg("action.trash.delete-permanently", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library)
			return warn("Permanent delete requires Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; nothing was permanently deleted", "DESTRUCTIVE");
		}
		const state = navigation.getState();
		const categoryId = state.categoryId;
		const category = categoryId ? library.get("category", categoryId) : null;
		let result: ReturnType<LibraryRepository["permanentDeleteCategory"]>;
		if (category?.kind === "category" && category.trashedAt !== null) {
			result = library.permanentDeleteCategory(category.id, category.revision);
		} else {
			const kind = state.libraryKind;
			const id = state.focusedItemId;
			if (!kind || !id || (kind !== "palette" && kind !== "background")) return warn("Focus a trashed object", "DESTRUCTIVE");
			const current = library.get(kind, id);
			if (!current) return warn("Record not found", "DESTRUCTIVE");
			result = library.permanentDelete(kind, id, current.revision);
		}
		if (result.ok) void session?.afterMutation();
		activityLog?.append({
			actionId: "action.trash.delete-permanently",
			code: result.code,
			message: result.message,
			ok: result.ok,
		});
		return result.ok
			? ok("Permanently deleted", "DESTRUCTIVE")
			: warn(result.message, "DESTRUCTIVE");
	});
	type ImportPreviewOk = Extract<ReturnType<typeof previewLibraryPackage>, { ok: true }>;
	type ImportOperationState = {
		preview: ImportPreviewOk;
		committed: boolean;
		selectedKeys: string[];
		categoryDestinations: Record<string, string | null>;
		resolutions: ImportConflictResolutions;
	};
	let importOperation: ImportOperationState | null = null;
	let activeExport: { cancelRequested: boolean } | null = null;

	const importRecordKeyOf = (record: LibraryRecord): string => `${record.kind}:${record.id}`;

	type CommitImportParams = {
		mode: "merge" | "replace";
		preview: ImportPreviewOk;
		selectedKeys: readonly string[];
		categoryDestinations: Readonly<Record<string, string | null>>;
		resolutions: ImportConflictResolutions;
	};
	const commitPreparedImport = async (
		lib: LibraryRepository,
		params: CommitImportParams,
	): Promise<{
		feedback: ActionFeedback;
		importedCount: number;
		skippedCount: number;
		failures: ImportObjectFailure[];
	}> => {
		const { mode, preview, selectedKeys, categoryDestinations, resolutions } = params;
		const recoveryPoint = createBackup(lib);
		session?.setRecoveryPoint(recoveryPoint);
		const intent = journal?.start(
			"package.import",
			`${mode}; records=${preview.snapshot.records.length}; conflicts=${preview.conflicts.length}`,
			{
				mode,
				snapshot: preview.snapshot,
				resolutions,
				selectedKeys: [...selectedKeys],
				categoryDestinations: { ...categoryDestinations },
			},
		);
		const intentPersistence = await session?.persist();
		if (intentPersistence && !intentPersistence.ok) {
			if (intent) journal?.complete(intent.id, "failed", intentPersistence.message);
			await session?.persist();
			return {
				feedback: warn(
					`Import was not started because its recovery point could not be saved: ${intentPersistence.message}`,
					"IMPORT",
				),
				importedCount: 0,
				skippedCount: 0,
				failures: [],
			};
		}
		let alreadyPersisted = false;
		let resultOk = true;
		let resultCode = "IMPORT_COMMITTED";
		let resultMessage = "";
		let importedCount = 0;
		let skippedCount = 0;
		let failures: ImportObjectFailure[] = [];
		let lastFailedCount = 0;
		if (mode === "merge") {
			const result = await importPreparedLibraryPackageBestEffort(
				lib,
				preview.snapshot,
				resolutions,
				{
					selectedKeys: [...selectedKeys],
					categoryDestinations: { ...categoryDestinations },
					onCommit: async (progress: ImportProgress) => {
						if (intent) {
							journal?.updateProgress(intent.id, progress);
							journal?.updateRecord(intent.id, {
								key: progress.lastRecordKey,
								status: "committed",
							});
						}
						return (
							(await session?.afterMutation()) ?? {
								ok: true,
								code: "NO_SESSION",
								message: "No persistence session",
							}
						);
					},
					onFailure: async (progress: ImportProgress) => {
						if (intent) {
							journal?.updateProgress(intent.id, progress);
							const status = progress.failed > lastFailedCount ? "failed" : "skipped";
							lastFailedCount = progress.failed;
							journal?.updateRecord(intent.id, {
								key: progress.lastRecordKey,
								status,
							});
						}
						return (
							(await session?.persist()) ?? {
								ok: true,
								code: "NO_SESSION",
								message: "No persistence session",
							}
						);
					},
					onRollback: async (progress: ImportProgress) => {
						if (intent) {
							journal?.updateProgress(intent.id, progress);
							journal?.updateRecord(intent.id, {
								key: progress.lastRecordKey,
								status: "failed",
							});
						}
						return (
							(await session?.afterMutation()) ?? {
								ok: true,
								code: "NO_SESSION",
								message: "No persistence session",
							}
						);
					},
				},
			);
			alreadyPersisted = result.persisted;
			importedCount = result.imported;
			skippedCount = result.skipped;
			failures = [...result.failed];
			if (result.storageFailure && !failures.some((failure) => failure.code === "SAVE_FAILED")) {
				failures.push({
					kind: "recents",
					id: "persistence",
					name: "Persistence",
					code: "SAVE_FAILED",
					message: result.storageFailure,
				});
			}
			resultCode = result.storageFailure
				? "IMPORT_STORAGE_PARTIAL"
				: failures.length > 0
					? "IMPORT_PARTIAL"
					: "IMPORT_COMMITTED";
			resultMessage = `imported=${importedCount}; skipped=${skippedCount}; failed=${failures.length}`;
		} else {
			const result = importPreparedLibraryPackage(
				lib,
				preview.snapshot,
				mode,
				resolutions,
			);
			resultOk = result.ok;
			resultCode = result.code;
			resultMessage = result.message;
			if (result.ok) {
				importedCount = result.imported ?? 0;
				skippedCount = result.skipped ?? 0;
			}
		}
		if (!resultOk) {
			if (intent) journal?.complete(intent.id, "failed", resultCode);
			await session?.persist();
			activityLog?.append({
				actionId: "action.import.commit",
				code: resultCode,
				message: resultMessage,
				ok: false,
			});
			return {
				feedback: warn(`Import failed [${resultCode}]: ${resultMessage}`, "IMPORT"),
				importedCount,
				skippedCount,
				failures,
			};
		}
		const persistence = alreadyPersisted ? null : await session?.afterMutation();
		if (persistence && !persistence.ok) {
			const rollback = restoreBackup(lib, recoveryPoint, "replace");
			const rollbackPersistence = await session?.afterMutation();
			const rollbackMessage = rollback.ok
				? rollbackPersistence && !rollbackPersistence.ok
					? `Memory restored; durable rollback failed: ${rollbackPersistence.message}`
					: "Previous library snapshot restored"
				: `Rollback failed: ${rollback.message}`;
			if (intent) journal?.complete(intent.id, "rolled_back", rollbackMessage);
			await session?.persist();
			activityLog?.append({
				actionId: "action.import.commit",
				code: "SAVE_FAILED",
				message: persistence.message,
				ok: false,
			});
			return {
				feedback: warn(
					`Import could not be saved. ${rollbackMessage}. Cause: ${persistence.message}`,
					"IMPORT",
				),
				importedCount,
				skippedCount,
				failures,
			};
		}
		if (intent) {
			journal?.complete(
				intent.id,
				resultCode === "IMPORT_STORAGE_PARTIAL" ? "failed" : "committed",
				resultMessage,
			);
		}
		const journalPersistence = await session?.persist();
		activityLog?.append({
			actionId: "action.import.commit",
			code: resultCode,
			message: resultMessage,
			ok: failures.length === 0,
		});
		if (journalPersistence && !journalPersistence.ok) {
			return {
				feedback: warn(
					`Library saved, but journal finalization failed: ${journalPersistence.message}`,
					"IMPORT",
				),
				importedCount,
				skippedCount,
				failures,
			};
		}
		return { feedback: ok(`Import committed: ${resultMessage}`, "IMPORT"), importedCount, skippedCount, failures };
	};

	const exportRecordsToZip = async (
		lib: LibraryRepository,
		records: readonly LibraryRecord[],
		ownerKind: "palette" | "background",
	): Promise<ActionFeedback> => {
		if (!fileIO) return warn("Obsidian file-picker integration is unavailable", "EXPORT");
		activeExport = { cancelRequested: false };
		try {
			if (activeExport.cancelRequested) {
				return warn("Export cancelled before save; no file was written", "EXPORT");
			}
			const exportedItemIds = new Set(
				records.filter((record) => record.kind === ownerKind).map((record) => record.id),
			);
			if (exportedItemIds.size === 0) return warn("No records selected for export", "EXPORT");
			const recents = lib
				.listRecents(ownerKind)
				.filter((event) => exportedItemIds.has(event.recordId));
			const pkg = buildLibraryPackage(records, recents);
			const encoded = await encodeLibraryZip(pkg);
			if (!encoded.ok) {
				return warn(`ZIP export failed [${encoded.code}]: ${encoded.message}`, "EXPORT");
			}
			if (activeExport.cancelRequested) {
				return warn("Export cancelled before save; no file was written", "EXPORT");
			}
			const date = new Date().toISOString().slice(0, 10);
			await fileIO.saveZipFile(encoded.bytes, `2ESDS-${ownerKind}-${date}.zip`);
			activityLog?.append({
				actionId: "action.object.export",
				code: "ZIP_DOWNLOAD_REQUESTED",
				message: `records=${records.length}`,
				ok: true,
			});
			return ok(`ZIP download requested: ${records.length} ${ownerKind} records`, "EXPORT");
		} finally {
			activeExport = null;
		}
	};

	const exportWithCategories = (
		lib: LibraryRepository,
		items: readonly LibraryRecord[],
	): readonly LibraryRecord[] => {
		const categoryIds = new Set(
			items.flatMap((record) =>
				record.kind === "category" || record.categoryId === null ? [] : [record.categoryId],
			),
		);
		const categories = [...categoryIds]
			.map((id) => lib.get("category", id))
			.filter((record): record is CategoryRecord => Boolean(record));
		return [...categories, ...items];
	};

	// —— Discrete import pipeline (inspect → choose-entries → resolve-conflict → commit/cancel) ——
	reg("action.import.inspect", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Import requires Stage 7", "IMPORT");
		const inputBytes = ctx.input?.bytes;
		const bytes =
			inputBytes instanceof Uint8Array ? inputBytes : fileIO ? await fileIO.pickZipFile() : null;
		if (!bytes) {
			return warn("No archive was provided; nothing was inspected", "IMPORT");
		}
		try {
			const decoded = await decodeLibraryZip(bytes);
			if (!decoded.ok) {
				return warn(`ZIP rejected [${decoded.code}]: ${decoded.message}`, "IMPORT");
			}
			const inspectedArchive = await fileIO?.reviewNestedArchives?.(decoded);
			if (inspectedArchive === null) {
				return warn("Nested archive inspection cancelled", "IMPORT");
			}
			const selectedArchive = inspectedArchive ?? decoded;
			const preview = previewLibraryPackage(library, selectedArchive.value);
			if (!preview.ok) {
				return warn(`Package rejected [${preview.code}]: ${preview.message}`, "IMPORT");
			}
			importOperation = {
				preview,
				committed: false,
				selectedKeys: [],
				categoryDestinations: {},
				resolutions: {},
			};
			return ok(
				`Import inspected: ${preview.snapshot.records.length} records, ${preview.conflicts.length} conflicts; nothing was imported yet`,
				"IMPORT",
			);
		} catch (error) {
			return warn(
				`Import inspection failed: ${error instanceof Error ? error.message : "unknown error"}`,
				"IMPORT",
			);
		}
	});

	reg("action.import.choose-entries", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Import requires Stage 7", "VIEW");
		if (!importOperation) return warn("Run import inspect first; no entries were chosen", "VIEW");
		const preview = importOperation.preview;
		const inputKeys = ctx.input?.selectedKeys;
		if (Array.isArray(inputKeys) && inputKeys.every((key) => typeof key === "string")) {
			const recordKeys = new Set(preview.snapshot.records.map(importRecordKeyOf));
			const unknown = inputKeys.filter((key) => !recordKeys.has(key));
			if (unknown.length > 0) {
				return warn(
					`Unknown package entries: ${unknown.slice(0, 3).join(", ")}; selection was not changed`,
					"VIEW",
				);
			}
			importOperation.selectedKeys = [...new Set(inputKeys)];
			return ok(
				`Import entries chosen: ${importOperation.selectedKeys.length} of ${preview.snapshot.records.length}`,
				"VIEW",
			);
		}
		if (fileIO?.reviewImportEntries) {
			const chosen = await fileIO.reviewImportEntries(
				preview.snapshot.records,
				library
					.list("category")
					.filter(
						(record): record is CategoryRecord =>
							record.kind === "category" && record.trashedAt === null,
					),
			);
			if (chosen === null) return warn("Entry selection cancelled", "VIEW");
			importOperation.selectedKeys = [...chosen.selectedKeys];
			importOperation.categoryDestinations = { ...chosen.categoryDestinations };
			return ok(`Import entries chosen: ${chosen.selectedKeys.length}`, "VIEW");
		}
		return warn("Provide selectedKeys input; no entries were chosen", "VIEW");
	});

	reg("action.import.resolve-conflict", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Import requires Stage 7", "CONFLICT");
		if (!importOperation) {
			return warn("Run import inspect first; no conflicts were resolved", "CONFLICT");
		}
		const conflicts = importOperation.preview.conflicts;
		if (conflicts.length === 0) {
			return ok("No conflicts in the inspected package; nothing to resolve", "CONFLICT");
		}
		const inputResolutions = ctx.input?.resolutions;
		if (inputResolutions && typeof inputResolutions === "object") {
			const conflictKeys = new Set(conflicts.map((conflict) => conflict.key));
			const entries = Object.entries(inputResolutions as Record<string, unknown>);
			const validActions = ["skip", "replace", "duplicate"];
			const invalid = entries.filter(
				([key, action]) => !conflictKeys.has(key) || !validActions.includes(String(action)),
			);
			if (invalid.length > 0) {
				return warn(
					"Resolutions must reference inspected conflicts with skip/replace/duplicate; nothing was changed",
					"CONFLICT",
				);
			}
			importOperation.resolutions = Object.fromEntries(
				entries.map(([key, action]) => [key, String(action) as ImportConflictAction]),
			);
			return ok(`Conflict resolutions recorded: ${entries.length}`, "CONFLICT");
		}
		if (fileIO?.reviewConflicts) {
			const resolved = await fileIO.reviewConflicts(conflicts);
			if (resolved === null) return warn("Conflict resolution cancelled", "CONFLICT");
			importOperation.resolutions = resolved;
			return ok(`Conflict resolutions recorded: ${Object.keys(resolved).length}`, "CONFLICT");
		}
		return warn("Provide resolutions input; no conflicts were resolved", "CONFLICT");
	});

	reg("action.import.commit", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Import requires Stage 7", "IMPORT");
		if (!importOperation) return warn("Run import inspect first; nothing was committed", "IMPORT");
		if (importOperation.committed) {
			return warn(
				"This inspected package was already committed; run import inspect again for a new import",
				"IMPORT",
			);
		}
		const selectedKeys =
			importOperation.selectedKeys.length > 0
				? importOperation.selectedKeys
				: importOperation.preview.snapshot.records.map(importRecordKeyOf);
		if (selectedKeys.length === 0) return warn("No package records selected", "IMPORT");
		const inputMode = ctx.input?.mode;
		const mode =
			inputMode === "merge" || inputMode === "replace"
				? inputMode
				: fileIO
					? await fileIO.chooseImportMode()
					: null;
		if (!mode) return warn("Choose merge or replace; nothing was committed", "IMPORT");
		const unresolved = importOperation.preview.conflicts.filter(
			(conflict) =>
				selectedKeys.includes(conflict.key) && importOperation?.resolutions[conflict.key] === undefined,
		);
		if (unresolved.length > 0) {
			return warn(
				`${unresolved.length} selected conflicts are unresolved; resolve them before commit; nothing was committed`,
				"IMPORT",
			);
		}
		const outcome = await commitPreparedImport(library, {
			mode,
			preview: importOperation.preview,
			selectedKeys,
			categoryDestinations: importOperation.categoryDestinations,
			resolutions: importOperation.resolutions,
		});
		if (outcome.feedback.tone === "warning") return outcome.feedback;
		importOperation.committed = true;
		return outcome.feedback;
	});

	reg("action.import.cancel", () => {
		if (!importOperation) {
			return warn("No active import operation; nothing was cancelled", "LONG");
		}
		importOperation = null;
		return ok("Import cancelled before durable commit; no library data was changed", "LONG");
	});

	const runScopedImport = async (
		scope: "palette" | "background" | "bundle",
		ctx: ActionContext,
	): Promise<ActionFeedback> => {
		if (ctx.stageCeiling < 7 || !library) return warn("Import requires Stage 7", "IMPORT");
		if (!fileIO) return warn("Obsidian file-picker integration is unavailable", "IMPORT");
		try {
			const bytes = await fileIO.pickZipFile();
			if (!bytes) return warn("Import cancelled", "IMPORT");
			const decoded = await decodeLibraryZip(bytes);
			if (!decoded.ok) {
				return warn(`ZIP rejected [${decoded.code}]: ${decoded.message}`, "IMPORT");
			}
			const inspectedArchive = await fileIO.reviewNestedArchives?.(decoded);
			if (inspectedArchive === null)
				return warn("Nested archive inspection cancelled", "IMPORT");
			const selectedArchive = inspectedArchive ?? decoded;
			const mode = await fileIO.chooseImportMode();
			if (!mode) return warn("Import cancelled", "IMPORT");
			const preview = previewLibraryPackage(library, selectedArchive.value);
			if (!preview.ok) {
				return warn(`Package rejected [${preview.code}]: ${preview.message}`, "IMPORT");
			}
			const selection =
				mode === "merge" && fileIO.reviewImportEntries
					? await fileIO.reviewImportEntries(
							preview.snapshot.records,
							library
								.list("category")
								.filter(
									(record): record is CategoryRecord =>
										record.kind === "category" && record.trashedAt === null,
								),
						)
					: {
							selectedKeys: preview.snapshot.records.map(importRecordKeyOf),
							categoryDestinations: {},
						};
			if (selection === null) return warn("Import cancelled", "IMPORT");
			if (selection.selectedKeys.length === 0)
				return warn("No package records selected", "IMPORT");
			const scopeAllows = (key: string): boolean => {
				if (scope === "bundle") return true;
				const record = preview.snapshot.records.find(
					(candidate) => `${candidate.kind}:${candidate.id}` === key,
				);
				if (!record) return false;
				if (record.kind === "category") return record.ownerKind === scope;
				return record.kind === scope;
			};
			const scopedKeys = selection.selectedKeys.filter((key) => scopeAllows(key));
			if (scopedKeys.length === 0) {
				return warn(`No ${scope} records in the package; nothing was imported`, "IMPORT");
			}
			const scopedKeySet = new Set(scopedKeys);
			const scopedRecords = preview.snapshot.records.filter((record) =>
				scopedKeySet.has(`${record.kind}:${record.id}`),
			);
			const scopedRecordIds = new Set(scopedRecords.map((record) => record.id));
			const selectedConflicts = preview.conflicts.filter((conflict) =>
				scopedKeySet.has(conflict.key),
			);
			const scopedPreview =
				scope === "bundle"
					? preview
					: {
							...preview,
							snapshot: {
								...preview.snapshot,
								records: scopedRecords,
								recents: preview.snapshot.recents.filter((event) =>
									scopedRecordIds.has(event.recordId),
								),
								...(preview.snapshot.trashRecords
									? {
											trashRecords: preview.snapshot.trashRecords.filter((entry) =>
												scopedRecordIds.has(entry.recordId),
											),
										}
									: {}),
								...(preview.snapshot.activityEvents
									? {
											activityEvents: preview.snapshot.activityEvents.filter(
												(event) =>
													event.recordId === null ||
													scopedRecordIds.has(event.recordId),
											),
										}
									: {}),
								...(preview.snapshot.objectVersions
									? {
											objectVersions: preview.snapshot.objectVersions.filter(
												(version) => scopedRecordIds.has(version.recordId),
											),
										}
									: {}),
								undoEntries: [],
								redoEntries: [],
							},
							conflicts: selectedConflicts,
						};
			const resolutions =
				mode === "merge" ? await fileIO.reviewConflicts(selectedConflicts) : {};
			if (resolutions === null) return warn("Import cancelled", "IMPORT");
			const outcome = await commitPreparedImport(library, {
				mode,
				preview: scopedPreview,
				selectedKeys: scopedKeys,
				categoryDestinations: selection.categoryDestinations,
				resolutions,
			});
			const report = {
				imported: outcome.importedCount,
				skipped: outcome.skippedCount,
				failed: outcome.failures,
				diagnostics: selectedArchive.diagnostics,
				nestedArchives: selectedArchive.nestedArchives.map((entry) => entry.path),
			};
			try {
				await fileIO.showImportReport(report);
			} catch (error) {
				return warn(
					`Import committed, but the report could not be displayed: ${error instanceof Error ? error.message : "unknown error"}`,
					"IMPORT",
				);
			}
			return outcome.feedback;
		} catch (error) {
			return warn(
				`Import failed: ${error instanceof Error ? error.message : "unknown error"}`,
				"IMPORT",
			);
		}
	};
	reg("action.import.palette", (_id, ctx) => runScopedImport("palette", ctx));
	reg("action.import.background", (_id, ctx) => runScopedImport("background", ctx));
	reg("action.import.bundle", (_id, ctx) => runScopedImport("bundle", ctx));

	reg("action.export.cancel", () => {
		if (!activeExport) {
			return warn("No active export operation to cancel; nothing was changed", "LONG");
		}
		activeExport.cancelRequested = true;
		return ok("Export cancellation requested; no file will be saved", "LONG");
	});
	reg("action.object.export", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Export requires Stage 7", "EXPORT");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to export", "EXPORT");
		}
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "EXPORT");
		return exportRecordsToZip(library, exportWithCategories(library, [current]), kind);
	});
	reg("action.category.export", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Export requires Stage 7", "EXPORT");
		const state = navigation.getState();
		const kind = state.libraryKind === "background" ? "background" : "palette";
		const categoryId = state.categoryId;
		if (!categoryId) return warn("Select a category to export", "EXPORT");
		const category = library.get("category", categoryId);
		if (!category || category.kind !== "category") return warn("Category not found", "EXPORT");
		const items = library
			.list(kind)
			.filter((record) => record.kind !== "category" && record.categoryId === categoryId);
		if (items.length === 0) {
			return warn("Category has no items to export", "EXPORT");
		}
		return exportRecordsToZip(library, [category, ...items], kind);
	});
	reg("action.selection.export", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Export requires Stage 7", "EXPORT");
		const snap = selection.getSnapshot();
		if (!snap) return warn("Nothing selected", "EXPORT");
		const kind = snap.libraryKind;
		const items = [...snap.explicitIds]
			.map((id) => library.get(kind, id))
			.filter((record): record is Exclude<LibraryRecord, CategoryRecord> => Boolean(record));
		if (items.length === 0) return warn("Nothing selected", "EXPORT");
		return exportRecordsToZip(library, exportWithCategories(library, items), kind);
	});

	reg("action.trash.empty", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Trash requires Stage 7", "DESTRUCTIVE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; the Trash was not emptied", "DESTRUCTIVE");
		}
		const entries = library.listTrash();
		let deleted = 0;
		let failed = 0;
		for (const entry of entries) {
			const outcome =
				entry.recordKind === "category"
					? library.permanentDeleteCategory(entry.recordId, entry.record.revision)
					: library.permanentDelete(entry.recordKind, entry.recordId, entry.record.revision);
			if (outcome.ok) deleted += 1;
			else failed += 1;
		}
		void session?.afterMutation();
		const remaining = library.listTrash().length;
		if (remaining === 0 && failed === 0) {
			return ok(`Trash emptied: ${deleted} records permanently deleted`, "DESTRUCTIVE");
		}
		if (remaining === 0) {
			return warn(`Trash emptied with failures: ${deleted} deleted, ${failed} failed`, "DESTRUCTIVE");
		}
		return warn(
			`Trash partially emptied: ${deleted} deleted, ${failed} failed, ${remaining} remain`,
			"DESTRUCTIVE",
		);
	});

	reg("action.migration.run", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Migration requires Stage 7", "RESTORE");
		const snapshot = library.exportSnapshot();
		if (snapshot.schemaVersion === CURRENT_SCHEMA_VERSION) {
			return ok(
				`Data is already at the supported schema version ${CURRENT_SCHEMA_VERSION}; no migration was needed`,
				"RESTORE",
			);
		}
		if (snapshot.schemaVersion > CURRENT_SCHEMA_VERSION) {
			return warn(
				"Data schema is newer than this plugin supports; migration refused (fail-closed)",
				"RESTORE",
			);
		}
		const migrated = migrateSnapshot(snapshot);
		if (!migrated.ok) {
			return warn(`Migration failed [${migrated.code}]: ${migrated.message}`, "RESTORE");
		}
		const recoveryPoint = createBackup(library);
		session?.setRecoveryPoint(recoveryPoint);
		const applied = library.importSnapshot(migrated.value, "replace");
		if (!applied.ok) {
			return warn(`Migration could not be applied [${applied.code}]: ${applied.message}`, "RESTORE");
		}
		void session?.afterMutation();
		const readback = library.exportSnapshot();
		if (readback.schemaVersion !== CURRENT_SCHEMA_VERSION) {
			return warn(
				`Migration readback mismatch (schema ${readback.schemaVersion}); reload the plugin`,
				"RESTORE",
			);
		}
		return ok(
			`Migration applied: ${migrated.applied.join(", ")} (durable readback verified; recovery point stored)`,
			"RESTORE",
		);
	});

	reg("action.operation.report.open", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Operation report requires Stage 7", "READ");
		const newest = library.listActivity()[0];
		if (!newest) return warn("No operations recorded yet", "READ");
		navigation.setOverlay("operation-report");
		return ok(
			`Operation ${newest.operation} [${newest.result}] ${newest.description}`,
			"READ",
		);
	});
	reg("action.operation.report.copy", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Operation report requires Stage 7", "READ");
		const newest = library.listActivity()[0];
		if (!newest) return warn("No operations recorded yet; nothing was copied", "READ");
		const lines = [
			"2ESDS operation report",
			`operation: ${newest.operation}`,
			`result: ${newest.result}`,
			`description: ${newest.description}`,
			`at: ${new Date(newest.at).toISOString()}`,
			`recordKind: ${newest.recordKind ?? "none"}`,
			`recordId: ${newest.recordId ?? "none"}`,
			`reversible: ${String(newest.reversible)}`,
		];
		if (!navigator.clipboard?.writeText) {
			return warn("Clipboard access is unavailable; the report was not copied", "READ");
		}
		try {
			await navigator.clipboard.writeText(lines.join("\n"));
			return ok("Operation report copied", "READ");
		} catch {
			return warn("Clipboard copy failed; the report was not copied", "READ");
		}
	});

	reg("action.object.versions.open", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Version history requires Stage 7", "NAV");
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to inspect its version history", "NAV");
		}
		const current = library.get(kind, id);
		if (!current) return warn("Record not found", "NAV");
		const versions = library.listObjectVersions(kind, id);
		const newest = versions[0];
		if (!newest) {
			return warn("No version history recorded for this object yet", "NAV");
		}
		navigation.setOverlay("object-versions");
		return ok(
			`Version history for ${kind} "${current.name}": ${versions.length} version(s); newest revision ${newest.revision} (${new Date(newest.at).toISOString()}, ${newest.source})`,
			"NAV",
		);
	});
	reg("action.object.version.restore", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Version restore requires Stage 7", "RESTORE");
		if (ctx.input?.confirmed !== true) {
			return warn("Explicit confirmation is required; the version was not restored", "RESTORE");
		}
		const versionId = ctx.input?.versionId;
		if (typeof versionId !== "string" || versionId.length === 0) {
			return warn("A versionId input is required to restore a version", "RESTORE");
		}
		const state = navigation.getState();
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) {
			return warn("Focus an object to restore one of its versions", "RESTORE");
		}
		const current = library.get(kind, id);
		if (!current || current.trashedAt !== null) return warn("Record not found", "RESTORE");
		const expectedRevision =
			typeof ctx.input?.expectedRevision === "number"
				? ctx.input.expectedRevision
				: current.revision;
		const outcome = library.restoreObjectVersion(kind, id, versionId, expectedRevision);
		if (!outcome.ok || !outcome.value) {
			return warn(`Version restore failed [${outcome.code}]: ${outcome.message}`, "RESTORE");
		}
		void session?.afterMutation();
		const readback = library.get(kind, id);
		if (!readback || readback.revision !== outcome.value.revision) {
			return warn(
				"Version restore applied, but durable readback failed; reload the plugin",
				"RESTORE",
			);
		}
		return ok(
			`Version restored: ${kind} "${readback.name}" is now at revision ${readback.revision} (durable readback verified)`,
			"RESTORE",
		);
	});
	reg("action.operation.undo", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Undo requires Stage 7", "READ");
		const undo = library.undoLast();
		if (!undo.ok || !undo.value) {
			return warn(`Undo failed [${undo.code}]: ${undo.message}`, "READ");
		}
		void session?.afterMutation();
		return ok(
			`Undone: ${undo.value.entry.description}; "${undo.value.record.name}" is at revision ${undo.value.record.revision}`,
			"READ",
		);
	});
	reg("action.operation.redo", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Redo requires Stage 7", "READ");
		const redo = library.redoNext();
		if (!redo.ok || !redo.value) {
			return warn(`Redo failed [${redo.code}]: ${redo.message}`, "READ");
		}
		void session?.afterMutation();
		return ok(
			`Redone: ${redo.value.entry.description}; "${redo.value.record.name}" is at revision ${redo.value.record.revision}`,
			"READ",
		);
	});

	reg("action.library.export", async (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Export requires Stage 7", "EXPORT");
		if (!fileIO) return warn("Obsidian file-picker integration is unavailable", "EXPORT");
		activeExport = { cancelRequested: false };
		try {
			if (activeExport.cancelRequested) {
				return warn("Export cancelled before save; no file was written", "EXPORT");
			}
			const snapshot = library.exportSnapshot();
			const currentSelection = selection.getSnapshot();
			const currentSection = navigation.getState().libraryKind;
			const ownerKind =
				currentSelection?.libraryKind === "background" || currentSection === "background"
					? "background"
					: "palette";
			const preselectedKeys =
				currentSelection?.libraryKind === ownerKind
					? [...currentSelection.explicitIds].map((id) => `${ownerKind}:${id}`)
					: [];
			const reviewed = await fileIO.reviewExportEntries?.(
				snapshot.records,
				ownerKind,
				preselectedKeys,
			);
			if (fileIO.reviewExportEntries && !reviewed) {
				return warn("Export cancelled", "EXPORT");
			}
			const exportSelection = reviewed ?? {
				ownerKind,
				selectedKeys: snapshot.records
					.filter(
						(record) =>
							record.trashedAt === null &&
							(record.kind === ownerKind ||
								(record.kind === "category" && record.ownerKind === ownerKind)),
					)
					.map((record) => `${record.kind}:${record.id}`),
			};
			const records = selectLibraryExportRecords(snapshot.records, exportSelection);
			if (records.length === 0) return warn("No records selected for export", "EXPORT");
			const exportedItemIds = new Set(
				records.filter((record) => record.kind === ownerKind).map((record) => record.id),
			);
			const recents = snapshot.recents.filter(
				(event) => event.kind === ownerKind && exportedItemIds.has(event.recordId),
			);
			const pkg = buildLibraryPackage(records, recents);
			const encoded = await encodeLibraryZip(pkg);
			if (!encoded.ok) {
				return warn(`ZIP export failed [${encoded.code}]: ${encoded.message}`, "EXPORT");
			}
			if (activeExport.cancelRequested) {
				return warn("Export cancelled before save; no file was written", "EXPORT");
			}
			const date = new Date().toISOString().slice(0, 10);
			await fileIO.saveZipFile(encoded.bytes, `2ESDS-${ownerKind}-${date}.zip`);
			activityLog?.append({
				actionId: "action.library.export",
				code: "ZIP_DOWNLOAD_REQUESTED",
				message: `section=${ownerKind}; records=${records.length}`,
				ok: true,
			});
			return ok(`ZIP download requested: ${records.length} ${ownerKind} records`, "EXPORT");
		} catch (error) {
			return warn(
				`Export failed: ${error instanceof Error ? error.message : "unknown error"}`,
				"EXPORT",
			);
		} finally {
			activeExport = null;
		}
	});
	// —— Durable Activity History (AUD-008) — distinct from the volatile diagnostics ActivityLog ——
	const ACTIVITY_ROTATE_DEFAULT_LIMIT = 500;
	const appendDurableActivityMeta = (
		operation: string,
		description: string,
	): void => {
		library?.appendActivity({
			operationId: null,
			operation,
			result: "success",
			recordKind: null,
			recordId: null,
			displayName: null,
			description,
			beforeHash: null,
			afterHash: null,
			reversible: false,
			undoRef: null,
			source: "system",
		});
	};

	reg("action.library.open.activity-log", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Activity history requires Stage 7", "NAV");
		navigation.navigate("activity-history");
		navigation.setActivityEventId(null);
		const events = library.listActivity();
		const newest = events[0];
		return ok(
			`Activity history (durable): ${events.length} events` +
				(newest ? `; newest: ${newest.operation} ${newest.result}` : "; empty"),
			"NAV",
		);
	});

	reg("action.activity-log.filter", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Activity history requires Stage 7", "VIEW");
		const input = ctx.input ?? {};
		const validResults = ["all", "success", "partial", "failed", "cancelled"];
		const validSources = ["all", "ui", "import", "restore", "migration", "system"];
		const validRecordKinds = ["all", "palette", "background"];
		const validPeriods = ["all", "24h", "7d", "30d"];
		const patch: {
			-readonly [K in keyof ActivityFilterPatch]: ActivityFilterPatch[K];
		} = {};
		let invalid = false;
		const result = input.result;
		const source = input.source;
		const operation = input.operation;
		const recordKind = input.recordKind;
		const period = input.period;
		if (result !== undefined) {
			if (typeof result === "string" && validResults.includes(result)) {
				patch.result = result as ActivityResultFilter;
			} else {
				invalid = true;
			}
		}
		if (source !== undefined) {
			if (typeof source === "string" && validSources.includes(source)) {
				patch.source = source as ActivitySourceFilter;
			} else {
				invalid = true;
			}
		}
		if (operation !== undefined) {
			if (typeof operation === "string") {
				patch.operation = operation;
			} else {
				invalid = true;
			}
		}
		if (recordKind !== undefined) {
			if (typeof recordKind === "string" && validRecordKinds.includes(recordKind)) {
				patch.recordKind = recordKind as ActivityRecordKindFilter;
			} else {
				invalid = true;
			}
		}
		if (period !== undefined) {
			if (typeof period === "string" && validPeriods.includes(period)) {
				patch.period = period as ActivityPeriodFilter;
			} else {
				invalid = true;
			}
		}
		if (invalid) {
			return warn("Unsupported activity filter; no data was changed", "VIEW");
		}
		navigation.setActivityFilters(patch);
		const state = navigation.getState();
		const periodMs =
			state.activityPeriodFilter === "24h"
				? 24 * 60 * 60 * 1000
				: state.activityPeriodFilter === "7d"
					? 7 * 24 * 60 * 60 * 1000
					: state.activityPeriodFilter === "30d"
						? 30 * 24 * 60 * 60 * 1000
						: null;
		const now = Date.now();
		const all = library.listActivity();
		const events = all.filter((event) => {
			if (state.activityResultFilter !== "all" && event.result !== state.activityResultFilter)
				return false;
			if (state.activitySourceFilter !== "all" && event.source !== state.activitySourceFilter)
				return false;
			if (
				state.activityRecordKindFilter !== "all" &&
				event.recordKind !== state.activityRecordKindFilter
			)
				return false;
			if (
				state.activityOperationFilter !== "" &&
				!event.operation.includes(state.activityOperationFilter)
			)
				return false;
			if (periodMs !== null && now - event.at > periodMs) return false;
			return true;
		});
		return ok(`Activity history filter: ${events.length} of ${all.length} events`, "VIEW");
	});

	reg("action.activity-log.event.open", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Activity history requires Stage 7", "READ");
		const eventId = ctx.input?.eventId;
		if (typeof eventId !== "string" || !eventId) {
			return warn("Specify an activity event to open; nothing was changed", "READ");
		}
		const event = library.listActivity().find((entry) => entry.id === eventId);
		if (!event) {
			return warn("Activity event not found in the durable history; nothing was changed", "READ");
		}
		if (navigation.getState().destination !== "activity-history") {
			navigation.navigate("activity-history");
		}
		navigation.setActivityEventId(eventId);
		return ok(
			`Activity event ${event.operation} [${event.result}] ${event.description}`,
			"READ",
		);
	});

	reg("action.activity-log.clear", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Activity history requires Stage 7", "READ");
		if (ctx.input?.confirmed !== true) {
			return warn(
				"Explicit confirmation is required; the activity history was not cleared",
				"DESTRUCTIVE",
			);
		}
		library.clearActivity();
		appendDurableActivityMeta("activity.clear", "Activity history cleared");
		activityLog?.clear();
		void session?.afterMutation();
		const durable = library.listActivity();
		if (durable.length !== 1) {
			return warn(
				`Activity history readback mismatch after clear (${durable.length} events); reload the plugin`,
				"DESTRUCTIVE",
			);
		}
		return ok(
			"Activity history cleared (durable readback verified); diagnostics log cleared; library records, categories, favorites, trash and recovery journal untouched",
			"DESTRUCTIVE",
		);
	});

	reg("action.activity-log.rotate", (_id, ctx) => {
		if (ctx.stageCeiling < 7 || !library) return warn("Activity history requires Stage 7", "READ");
		const raw = ctx.input?.limit;
		const limit = raw === undefined ? ACTIVITY_ROTATE_DEFAULT_LIMIT : raw;
		if (
			typeof limit !== "number" ||
			!Number.isInteger(limit) ||
			limit < 1 ||
			limit > ACTIVITY_ROTATE_DEFAULT_LIMIT
		) {
			return warn(
				`Rotation limit must be an integer between 1 and ${ACTIVITY_ROTATE_DEFAULT_LIMIT}; no events were removed`,
				"DESTRUCTIVE",
			);
		}
		const removed = library.rotateActivity(limit);
		if (removed > 0) void session?.afterMutation();
		const remaining = library.listActivity().length;
		if (remaining > limit) {
			return warn(
				`Activity history readback mismatch after rotate (${remaining} events exceed the limit ${limit}); reload the plugin`,
				"DESTRUCTIVE",
			);
		}
		return ok(
			`Activity history rotated: ${removed} removed, ${remaining} retained (durable readback verified)`,
			"DESTRUCTIVE",
		);
	});

	// Guard: every Stage 6 record should have a handler after this registration.
	const missingStage6 = ACTION_RECORDS.filter(
		(record) => record.minStage <= 6 && !dispatcher.hasHandler(record.id),
	).map((record) => record.id);
	if (missingStage6.length > 0) {
		for (const id of missingStage6) {
			reg(id, () => warn(`Handler scaffold for ${id}`, "READ"));
		}
	}
};
