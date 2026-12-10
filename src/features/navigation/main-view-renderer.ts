/**
 * Framework-free renderer for the 2ESDS main view.
 * Depends only on an injected Document, a UiLifecycleOwner and view services,
 * so the full render/interaction surface is testable without Obsidian runtime.
 */
import type { ActionDispatcher } from "../actions/dispatcher";
import { getActionVisualMetadata } from "../actions/action-visual-metadata";
import type { ActionContext, ActionFeedback } from "../actions/types";
import type { MemoryCatalogRepository } from "../catalogs/memory-catalog-repository";
import { DEFAULT_CATALOG_PAGE_SIZE } from "../catalogs/types";
import type { EditorSession } from "../editors/editor-session";
import type { LibraryRepository } from "../persistence/library-repository";
import type { SelectionModel } from "../selection/selection-model";
import {
	createButton,
	createCard,
	createCheckbox,
	createInlineMessage,
	createSelect,
	createTextInput,
} from "../shared-ui/components";
import { UiLifecycleScope, type UiLifecycleOwner } from "../shared-ui/contracts";
import { FeedbackCoalescer } from "../shared-ui/feedback-coalescer";
import { RU } from "../shared-ui/i18n-ru";
import { semanticClassIds } from "../../core/semantic-classes/ids";
import { createStyleSession } from "../../core/visualization/apply";
import type { PaletteV2 } from "../../core/palette/types";
import { applyBackgroundPreviewStyles } from "./background-preview";
import { renderCategoryCover, resolveCoverItemId } from "./category-cover";
import type { NavigationController } from "./navigation-controller";
import {
	createTimeoutScheduler,
	SEARCH_DEBOUNCE_MS,
	SearchDebounceController,
	type DebounceScheduler,
} from "./search-debounce";
import { PREVIEW_SCALES, type LibraryKind, type NavigationState } from "./types";

/** Representative semantic roles shown in the compact design-system preview. */
const PREVIEW_ROLE_IDS = ["st-le", "st-de", "st-im", "st-wa", "st-da", "st-su"] as const;

export interface MainViewRendererServices {
	readonly navigation: NavigationController;
	readonly catalogs: MemoryCatalogRepository;
	readonly actions: ActionDispatcher;
	readonly editors: EditorSession;
	readonly selection: SelectionModel;
	readonly getActionContext: (input?: Readonly<Record<string, unknown>>) => ActionContext;
	/** Read-only durable access (Activity History, versions) - optional so unit stacks can omit it. */
	readonly library?: LibraryRepository;
	/** Injectable timer source for deterministic tests; production uses real timeouts. */
	readonly searchDebounceScheduler?: DebounceScheduler;
}

function clearChildren(root: HTMLElement): void {
	while (root.firstChild) root.removeChild(root.firstChild);
}

interface ActivityEventLike {
	at: number;
	result: string;
	source: string;
	recordKind: string | null;
	operation: string;
}

function filterActivityEvents<T extends ActivityEventLike>(
	events: readonly T[],
	state: NavigationState,
): readonly T[] {
	const periodMs =
		state.activityPeriodFilter === "24h"
			? 24 * 60 * 60 * 1000
			: state.activityPeriodFilter === "7d"
				? 7 * 24 * 60 * 60 * 1000
				: state.activityPeriodFilter === "30d"
					? 30 * 24 * 60 * 60 * 1000
					: null;
	const now = Date.now();
	return events.filter((event) => {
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
}

function isHTMLElement(value: unknown): value is HTMLElement {
	return typeof HTMLElement !== "undefined" && value instanceof HTMLElement;
}

function isHTMLInputElement(value: unknown): value is HTMLInputElement {
	return typeof HTMLInputElement !== "undefined" && value instanceof HTMLInputElement;
}

function div(doc: Document, className: string): HTMLDivElement {
	const node = doc.createElement("div");
	node.className = className;
	return node;
}

function heading(doc: Document, className: string, text: string): HTMLHeadingElement {
	const node = doc.createElement("h2");
	node.className = className;
	node.textContent = text;
	return node;
}

export class MainViewRenderer {
	private readonly doc: Document;
	private readonly owner: UiLifecycleScope;
	private readonly services: MainViewRendererServices;
	private feedback: ActionFeedback | null = null;
	private lastSearchFocusRevision = 0;
	private rootEl: HTMLElement | null = null;
	private activityClearArmed = false;
	private pendingCategoryDeleteId: string | null = null;
	private pendingVersionRestoreId: string | null = null;
	private pendingPermanentDeleteEntryId: string | null = null;
	private pendingEmptyTrashConfirmation = false;
	private pendingBackupRestoreConfirmation = false;
	private settingsLibraryKind: LibraryKind = "palette";
	private pendingFocusTargetId: string | null = null;
	private metadataEditorOpen = false;
	private metadataEditorTargetId: string | null = null;
	private metadataBaseRevision: number | null = null;
	private metadataDescriptionDraft = "";
	private metadataTagsDraft = "";
	private showHiddenCategories = false;
	private createCategoryDraft = "";
	private prefsHydratedKind: "palette" | "background" | null = null;
	private readonly searchDebounce: SearchDebounceController;
	private readonly feedbackCoalescer = new FeedbackCoalescer();
	private lastCatalogContext: string | null = null;
	private draggedItemIds: string[] | null = null;
	private cursorContextKey: string | null = null;
	private cursorByPage: Array<string | null> = [null];

	constructor(doc: Document, owner: UiLifecycleOwner, services: MainViewRendererServices) {
		this.doc = doc;
		this.owner = new UiLifecycleScope(owner);
		this.services = services;
		this.searchDebounce = new SearchDebounceController(
			services.searchDebounceScheduler ?? createTimeoutScheduler(),
			SEARCH_DEBOUNCE_MS,
		);
		owner.register(() => this.searchDebounce.cancel());
	}

	setFeedback(feedback: ActionFeedback | null): void {
		this.feedback = feedback;
	}

	render(root: HTMLElement): void {
		this.rootEl = root;
		this.redraw();
	}

	// prettier-ignore
	private redraw(): void {
		const root = this.rootEl;
		if (!root) return;
		const doc = this.doc;
		const activeElement = doc.activeElement;
		const activeId =
			isHTMLElement(activeElement) && root.contains(activeElement) ? activeElement.id : "";
		const selectionStart = isHTMLInputElement(activeElement)
			? activeElement.selectionStart
			: null;
		const selectionEnd = isHTMLInputElement(activeElement) ? activeElement.selectionEnd : null;
		this.owner.reset();
		clearChildren(root);
		const state = this.services.navigation.getState();
		// Gallery shell: scrollable content + fixed bottom navigation (Samsung Gallery IA).
		const gallery = div(doc, "esds-gallery-shell");
		root.setAttribute("data-esds-density", state.density);
		root.appendChild(gallery);
		const shell = div(doc, "esds-ui-responsive-grid esds-gallery-content");
		gallery.appendChild(shell);
		if (this.feedback) {
			const feedbackProps = {
				message: this.feedback.message,
				tone: this.feedback.tone,
				...(this.feedback.urgent !== undefined ? { urgent: this.feedback.urgent } : {}),
			};
			shell.appendChild(createInlineMessage(doc, feedbackProps));
		}
		switch (state.destination) {
			case "library-home":
				this.renderHome(shell);
				break;
			case "palette-library":
			case "background-library":
			case "favorites":
			case "recents":
			case "search-results":
				this.renderCatalog(shell, state);
				break;
			case "palette-editor":
			case "background-editor":
				this.renderEditor(shell, state);
				break;
			case "details-preview":
				this.renderDetails(shell, state);
				break;
			case "category":
				this.renderCategories(shell, state);
				break;
			case "selection-mode":
				this.renderSelectionMode(shell, state);
				break;
			case "activity-history":
				this.renderActivityHistory(shell, state);
				break;
			case "trash":
				this.renderTrash(shell, state);
				break;
			case "settings-help":
				this.renderSettingsHelp(shell, state);
				break;
			default:
				shell.appendChild(
					createCard(doc, {
						title: state.destination,
						description: "Registered Stage 6 destination.",
					}),
				);
		}
		if (state.overlayId === "object-versions") {
			this.renderVersionsOverlay(shell, state);
		} else if (state.overlayId === "operation-report") {
			this.renderOperationReportOverlay(shell);
		}
		// Fixed bottom navigation — always present, does not scroll with content.
		gallery.appendChild(this.renderBottomNav(state));
		const focusTargetId = this.pendingFocusTargetId ?? activeId;
		this.pendingFocusTargetId = null;
		if (focusTargetId) {
			const nextActive = root.querySelector<HTMLElement>(`#${focusTargetId}`);
			nextActive?.focus();
			if (isHTMLInputElement(nextActive) && selectionStart !== null && selectionEnd !== null) {
				nextActive.setSelectionRange(selectionStart, selectionEnd);
			}
		}
	}

	/** Samsung Gallery-style bottom navigation (5 tabs). Fixed, non-scrolling. */
	private renderBottomNav(state: NavigationState): HTMLElement {
		const doc = this.doc;
		const nav = doc.createElement("nav");
		nav.className = "esds-bottom-nav";
		nav.setAttribute("aria-label", "Основная навигация");
		const tabs: {
			id: string;
			label: string;
			active: boolean;
			onActivate: () => void;
		}[] = [
			{
				id: "palettes",
				label: RU.navPalettes,
				active:
					state.libraryKind === "palette" &&
					[
						"library-home",
						"palette-library",
						"category",
						"search-results",
						"details-preview",
						"palette-editor",
						"selection-mode",
					].includes(state.destination),
				onActivate: () => {
					void this.run("action.library.open.palette");
				},
			},
			{
				id: "backgrounds",
				label: RU.navBackgrounds,
				active:
					state.libraryKind === "background" &&
					[
						"library-home",
						"background-library",
						"category",
						"search-results",
						"details-preview",
						"background-editor",
						"selection-mode",
					].includes(state.destination),
				onActivate: () => {
					void this.run("action.library.open.background");
				},
			},
			{
				id: "favorites",
				label: RU.navFavorites,
				active: state.destination === "favorites",
				onActivate: () => {
					this.services.navigation.navigate("favorites", { retainReturn: true });
					this.redraw();
				},
			},
			{
				id: "recents",
				label: RU.navRecents,
				active: state.destination === "recents",
				onActivate: () => {
					this.services.navigation.navigate("recents", { retainReturn: true });
					this.redraw();
				},
			},
			{
				id: "menu",
				label: RU.navMenu,
				active:
					state.destination === "settings-help" ||
					state.destination === "activity-history" ||
					state.destination === "trash",
				onActivate: () => {
					this.services.navigation.navigate("settings-help", { retainReturn: true });
					this.redraw();
				},
			},
		];
		for (const tab of tabs) {
			const btn = doc.createElement("button");
			btn.type = "button";
			btn.className = "esds-bottom-nav-item" + (tab.active ? " is-active" : "");
			if (tab.active) btn.setAttribute("aria-current", "page");
			btn.setAttribute("data-esds-nav-tab", tab.id);
			btn.textContent = tab.label;
			btn.addEventListener("click", () => tab.onActivate());
			nav.appendChild(btn);
		}
		return nav;
	}

	private renderSettingsHelp(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		parent.appendChild(
			createCard(doc, {
				title: RU.navMenu,
				description: RU.settingsHelpDesc,
			}),
		);
		const menuItems = [
			{ label: RU.manageCategories, action: "action.library.open.categories" },
			{ label: RU.importPaletteZip, action: "action.import.palette" },
			{ label: RU.importBackgroundZip, action: "action.import.background" },
			{ label: RU.importBundleZip, action: "action.import.bundle" },
			{ label: RU.exportZip, action: "action.library.export" },
			{ label: RU.backupCreate, action: "action.backup.create" },
			{ label: RU.activityHistory, action: "action.library.open.activity-log" },
			{ label: RU.trash, action: "action.trash.open" },
			{ label: RU.operationReport, action: "action.operation.report.open" },
			{ label: RU.copyDiagnostics, action: "action.diagnostics.copy-report" },
			{ label: RU.settingsHotkeys, action: "action.settings.hotkey.configure" },
		] as const;
		for (const item of menuItems) {
			parent.appendChild(
				createButton(doc, this.owner, {
					label: item.label,
					onActivate: () => {
						void this.run(item.action);
					},
				}),
			);
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.backupRestorePreview,
				onActivate: () => {
					void this.run("action.backup.restore.inspect").then((feedback) => {
						if (
							feedback.tone === "success" &&
							this.services.navigation.getState().destination === "settings-help"
						) {
							this.pendingBackupRestoreConfirmation = true;
							this.redraw();
						}
					});
				},
			}),
		);
		if (this.pendingBackupRestoreConfirmation) {
			const panel = div(doc, "esds-delete-disposition");
			panel.setAttribute("role", "group");
			panel.setAttribute("aria-label", RU.backupRestoreConfirmBody);
			panel.setAttribute("data-esds-backup-restore-confirm", "true");
			const message = doc.createElement("p");
			message.textContent = RU.backupRestoreConfirmBody;
			panel.appendChild(message);
			panel.appendChild(
				createButton(doc, this.owner, {
					label: RU.backupRestoreConfirm,
					className: "esds-ui-button-danger",
					onActivate: () => {
						this.pendingBackupRestoreConfirmation = false;
						void this.run("action.backup.restore.commit", {
							confirmed: true,
							strategy: "replace",
						});
					},
				}),
			);
			panel.appendChild(
				createButton(doc, this.owner, {
					label: RU.backupRestoreCancel,
					onActivate: () => {
						this.pendingBackupRestoreConfirmation = false;
						this.redraw();
					},
				}),
			);
			parent.appendChild(panel);
		}
		const library = this.services.library;
		if (!library) {
			parent.appendChild(
				createCard(doc, {
					title: RU.libraryPreferences,
					description: RU.settingsUnavailable,
				}),
			);
			return;
		}
		parent.appendChild(
			createCard(doc, {
				title: RU.libraryPreferences,
				description: "Настройки сохраняются отдельно для палитр и фонов.",
			}),
		);
		const kindSelect = createSelect(doc, this.owner, {
			id: "esds-settings-library-kind",
			label: RU.settingsLibraryKind,
			value: this.settingsLibraryKind,
			options: [
				{ value: "palette", label: RU.navPalettes },
				{ value: "background", label: RU.navBackgrounds },
			],
			onValueChange: (value) => {
				if (value === "palette" || value === "background") {
					this.settingsLibraryKind = value;
					this.redraw();
				}
			},
		});
		parent.appendChild(kindSelect.root);
		const preferences = library.getPreferences(this.settingsLibraryKind);
		const preferenceSelects = [
			{
				id: "esds-settings-density",
				label: RU.settingsDensity,
				key: "density",
				value: preferences.density,
				options: [
					{ value: "large", label: RU.densityLarge },
					{ value: "medium", label: RU.densityComfortable },
					{ value: "compact", label: RU.densityCompact },
					{ value: "list", label: RU.layoutList },
				],
			},
			{
				id: "esds-settings-item-sort",
				label: RU.settingsItemSort,
				key: "itemSort",
				value: preferences.itemSort,
				options: [
					{ value: "default", label: RU.sortDefault },
					{ value: "name", label: RU.sortName },
					{ value: "nameDesc", label: RU.sortNameDesc },
					{ value: "updatedAt", label: RU.sortUpdated },
					{ value: "updatedAtOld", label: RU.sortUpdatedOld },
					{ value: "createdAt", label: RU.sortCreated },
					{ value: "createdAtOld", label: RU.sortCreatedOld },
					{ value: "lastUsedAt", label: RU.sortUsed },
					{ value: "lastUsedAtOld", label: RU.sortUsedOld },
					{ value: "name-asc", label: RU.sortName },
					{ value: "name-desc", label: RU.sortNameDesc },
					{ value: "created-desc", label: RU.sortCreated },
					{ value: "updated-desc", label: RU.sortUpdated },
					{ value: "last-used-desc", label: RU.sortUsed },
				],
			},
			{
				id: "esds-settings-category-sort",
				label: RU.settingsCategorySort,
				key: "categorySort",
				value: preferences.categorySort,
				options: [
					{ value: "manual", label: "Вручную" },
					{ value: "name-asc", label: RU.sortName },
					{ value: "name-desc", label: RU.sortNameDesc },
					{ value: "item-count", label: "По количеству объектов" },
					{ value: "updated-desc", label: RU.sortUpdated },
				],
			},
			{
				id: "esds-settings-search-scope",
				label: RU.settingsSearchScope,
				key: "searchScope",
				value: preferences.searchScope,
				options: [
					{ value: "category", label: RU.settingsSearchScopeCategory },
					{ value: "library", label: RU.settingsSearchScopeLibrary },
				],
			},
		] as const;
		for (const preference of preferenceSelects) {
			const select = createSelect(doc, this.owner, {
				id: preference.id,
				label: preference.label,
				value: preference.value,
				options: preference.options,
				onValueChange: (value) => {
					void this.run("action.settings.preference.set", {
						libraryKind: this.settingsLibraryKind,
						key: preference.key,
						value,
					});
				},
			});
			parent.appendChild(select.root);
		}
	}

	/** Persist catalog view preferences when library API is available. */
	private hydrateViewPreferences(kind: "palette" | "background"): void {
		if (this.prefsHydratedKind === kind) return;
		const library = this.services.library;
		if (!library?.getPreferences) {
			this.prefsHydratedKind = kind;
			return;
		}
		const prefs = library.getPreferences(kind);
		const nav = this.services.navigation;
		// Layout and density are independent; retain the legacy density=list fallback.
		const legacyList = prefs.layout === undefined && prefs.density === "list";
		nav.setLayout(prefs.layout ?? (legacyList ? "list" : "grid"));
		if (prefs.density === "large") nav.setDensity("large");
		else if (prefs.density === "compact") nav.setDensity("compact");
		else nav.setDensity("comfortable");
		const legacySortMap = {
			"name-asc": "name",
			"name-desc": "nameDesc",
			"created-desc": "createdAt",
			"updated-desc": "updatedAt",
			"last-used-desc": "lastUsedAt",
		} as const;
		const sortKey =
			prefs.itemSort in legacySortMap
				? legacySortMap[prefs.itemSort as keyof typeof legacySortMap]
				: (prefs.itemSort as import("./types").CatalogSortKey);
		nav.setSortKey(sortKey);
		this.prefsHydratedKind = kind;
	}

	private renderChrome(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		const bar = div(doc, "esds-ui-field");
		bar.appendChild(
			createButton(doc, this.owner, {
				label: RU.back,
				accessibleName: "Navigate back",
				onActivate: () => {
					const draft = this.services.editors.getDraft();
					const dirty = Boolean(draft?.dirty);
					if (
						(state.destination === "palette-editor" ||
							state.destination === "background-editor") &&
						dirty
					) {
						const outcome = this.services.navigation.requestExitEditor(true);
						this.feedback = {
							tone: "warning",
							message:
								outcome === "stayed"
									? "Draft is dirty \u2014 stay (safe default). Discard to leave."
									: "Left editor",
						};
						this.redraw();
						return;
					}
					const ok = this.services.navigation.goBack();
					this.feedback = {
						tone: ok ? "neutral" : "warning",
						message: ok ? RU.backOk : RU.noReturnSafe,
					};
					this.redraw();
				},
			}),
		);
		bar.appendChild(
			createButton(doc, this.owner, {
				label: RU.home,
				iconKey: getActionVisualMetadata("action.library.open.palette")?.iconKey ?? "home",
				onActivate: () => {
					this.services.navigation.navigate("library-home", { libraryKind: null });
					this.redraw();
				},
			}),
		);
		parent.appendChild(bar);
		parent.appendChild(heading(doc, "esds-ui-card-title", `2ESDS \u00b7 ${state.destination}`));
	}

	private renderHome(parent: HTMLElement): void {
		const doc = this.doc;
		this.renderChrome(parent, this.services.navigation.getState());
		parent.appendChild(
			createCard(doc, {
				title: RU.libraryHome,
				description: RU.libraryHomeDesc,
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.paletteLibrary,
				onActivate: () => {
					void this.run("action.library.open.palette");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.backgroundLibrary,
				onActivate: () => {
					void this.run("action.library.open.background");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.importBundleZip,
				onActivate: () => {
					void this.run("action.import.bundle");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.exportZip,
				onActivate: () => {
					void this.run("action.library.export");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.activityHistory,
				onActivate: () => {
					void this.run("action.library.open.activity-log");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.operationReport,
				onActivate: () => {
					void this.run("action.operation.report.open");
				},
			}),
		);
	}

	// prettier-ignore
	private renderCatalog(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		const kind = state.libraryKind ?? "palette";
		this.hydrateViewPreferences(kind);
		state = this.services.navigation.getState();
		this.renderChrome(parent, state);
		const favoritesOnly = state.destination === "favorites" || state.filterFavoritesOnly;
		const recentsOnly = state.destination === "recents" || state.filterRecentsOnly;
		const catalogContext = `${state.destination}:${kind}:${state.categoryId ?? ""}`;
		if (this.lastCatalogContext !== null && this.lastCatalogContext !== catalogContext) {
			this.searchDebounce.cancel();
		}
		this.lastCatalogContext = catalogContext;
		const searchScope = this.services.library?.getPreferences(kind).searchScope ?? "category";
		const effectiveCategoryId =
			state.queryText.trim().length > 0 && searchScope === "library"
				? null
				: state.categoryId;
		const cursorContextKey = JSON.stringify({
			destination: state.destination,
			libraryKind: kind,
				queryText: state.queryText,
				categoryId: effectiveCategoryId,
				sortKey: state.sortKey,
				favoritesOnly,
				recentsOnly,
				modifiedWithinDays: state.filterModifiedWithinDays,
				modifiedFromMs: state.filterModifiedFromMs,
				modifiedToMs: state.filterModifiedToMs,
			});
		if (this.cursorContextKey !== cursorContextKey) {
			this.cursorContextKey = cursorContextKey;
			this.cursorByPage = [null];
			if (state.pageIndex !== 0) {
				this.services.navigation.setPageIndex(0);
				state = this.services.navigation.getState();
			}
		}
		if (this.cursorByPage[state.pageIndex] === undefined) {
			this.cursorByPage = [null];
			this.services.navigation.setPageIndex(0);
			state = this.services.navigation.getState();
		}
		const query = {
			libraryKind: kind,
			queryText: state.queryText,
			categoryId: effectiveCategoryId,
			sortKey: state.sortKey,
			pageSize: DEFAULT_CATALOG_PAGE_SIZE,
			favoritesOnly,
			recentsOnly,
			...(state.filterModifiedWithinDays
				? { modifiedWithinDays: state.filterModifiedWithinDays }
				: {}),
			...(state.filterModifiedFromMs !== null ? { modifiedFromMs: state.filterModifiedFromMs } : {}),
			...(state.filterModifiedToMs !== null ? { modifiedToMs: state.filterModifiedToMs } : {}),
		};
		let page = this.services.catalogs.queryWithCursor({
			...query,
			cursor: this.cursorByPage[state.pageIndex] ?? null,
		});
		if (
			state.pageIndex > 0 &&
			(page.status === "out-of-range" || (page.items.length === 0 && page.totalCount > 0))
		) {
			this.cursorByPage = [null];
			this.services.navigation.setPageIndex(0);
			state = this.services.navigation.getState();
			page = this.services.catalogs.queryWithCursor({ ...query, cursor: null });
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.filters,
				accessibleName: "Toggle filter panel",
				onActivate: () => {
					void this.run("action.filter.open");
				},
			}),
		);
		if (state.filterPanelOpen) {
			const panel = div(doc, "esds-ui-filter-panel");
			panel.setAttribute("data-esds-filter-panel", "true");
			panel.setAttribute(
				"data-esds-filter-state",
				`favoritesOnly=${String(state.filterFavoritesOnly)};recentsOnly=${String(state.filterRecentsOnly)}`,
			);
			panel.appendChild(
				createCheckbox(doc, this.owner, {
					id: "esds-filter-favorites",
					label: RU.favoritesOnly,
					checked: state.filterFavoritesOnly,
					onCheckedChange: (checked) => {
						void this.run("action.filter.set", { field: "favoritesOnly", value: checked });
					},
				}),
			);
			panel.appendChild(
				createCheckbox(doc, this.owner, {
					id: "esds-filter-recents",
					label: RU.recentsOnly,
					checked: state.filterRecentsOnly,
					onCheckedChange: (checked) => {
						void this.run("action.filter.set", { field: "recentsOnly", value: checked });
					},
				}),
			);
			const modSelect = createSelect(doc, this.owner, {
				id: "esds-filter-modified",
				label: RU.filterModified,
				value:
					state.filterModifiedFromMs !== null || state.filterModifiedToMs !== null
						? "custom"
						: state.filterModifiedWithinDays === null
							? "all"
							: String(state.filterModifiedWithinDays),
				options: [
					{ value: "all", label: RU.filterModifiedAll },
					{ value: "1", label: RU.filterModified1d },
					{ value: "7", label: RU.filterModified7d },
					{ value: "30", label: RU.filterModified30d },
					{ value: "custom", label: RU.filterModifiedCustom },
				],
				onValueChange: (value) => {
					const days =
						value === "1" || value === "7" || value === "30"
							? (Number(value) as 1 | 7 | 30)
							: null;
					this.services.navigation.setModifiedWithinDays(days);
					this.redraw();
				},
			});
			panel.appendChild(modSelect.root);
			if (modSelect.root.querySelector('option[value="custom"]') !== null) {
				panel.setAttribute("data-esds-filter-custom", "true");
			}
			const formatDateInput = (ms: number | null): string => {
				if (ms === null) return "";
				const date = new Date(ms);
				const pad = (value: number) => String(value).padStart(2, "0");
				return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
			};
			const toDateMs = (raw: string, endOfDay: boolean): number | null => {
				const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
				if (match === null) return null;
				const year = Number(match[1]);
				const month = Number(match[2]);
				const day = Number(match[3]);
				const date = new Date(
					year,
					month - 1,
					day,
					endOfDay ? 23 : 0,
					endOfDay ? 59 : 0,
					endOfDay ? 59 : 0,
					endOfDay ? 999 : 0,
				);
				if (
					date.getFullYear() !== year ||
					date.getMonth() !== month - 1 ||
					date.getDate() !== day
				) return null;
				return date.getTime();
			};
			let customFromRaw = formatDateInput(state.filterModifiedFromMs);
			let customToRaw = formatDateInput(state.filterModifiedToMs);
			panel.appendChild(
				createTextInput(doc, this.owner, {
					id: "esds-filter-modified-from",
					label: RU.filterFrom,
					value: customFromRaw,
					onValueChange: (value) => {
						customFromRaw = value;
					},
				}).root,
			);
			panel.appendChild(
				createTextInput(doc, this.owner, {
					id: "esds-filter-modified-to",
					label: RU.filterTo,
					value: customToRaw,
					onValueChange: (value) => {
						customToRaw = value;
					},
				}).root,
			);
			panel.appendChild(
				createButton(doc, this.owner, {
					label: RU.applyFilters,
					onActivate: () => {
						const fromMs = customFromRaw.trim() === "" ? null : toDateMs(customFromRaw, false);
						const toMs = customToRaw.trim() === "" ? null : toDateMs(customToRaw, true);
						if (fromMs === null && toMs === null) return;
						this.services.navigation.setCustomModifiedRange(fromMs, toMs);
						this.redraw();
					},
				}),
			);
			panel.appendChild(
				createButton(doc, this.owner, {
					label: RU.resetFilters,
					onActivate: () => {
						void this.run("action.filter.reset");
					},
				}),
			);
			panel.appendChild(
				createButton(doc, this.owner, {
					label: RU.closeFilters,
					onActivate: () => {
						void this.run("action.filter.open");
					},
				}),
			);
			parent.appendChild(panel);
		}
		const activeFilterChips = div(doc, "esds-active-filter-chips");
		activeFilterChips.setAttribute("role", "group");
		activeFilterChips.setAttribute("aria-label", RU.filters);
		const addActiveFilterChip = (key: string, label: string, clear: () => void): void => {
			const chip = doc.createElement("button");
			chip.type = "button";
			chip.className = "esds-category-chip esds-active-filter-chip";
			chip.setAttribute("data-esds-filter-chip", key);
			chip.setAttribute("aria-label", `Снять фильтр: ${label}`);
			chip.textContent = `${label} ×`;
			chip.addEventListener("click", () => {
				clear();
				this.redraw();
			});
			activeFilterChips.appendChild(chip);
		};
		if (state.filterFavoritesOnly) {
			addActiveFilterChip("favoritesOnly", RU.favoritesOnly, () =>
				this.services.navigation.setFilter("favoritesOnly", false),
			);
		}
		if (state.filterRecentsOnly) {
			addActiveFilterChip("recentsOnly", RU.recentsOnly, () =>
				this.services.navigation.setFilter("recentsOnly", false),
			);
		}
		if (state.filterModifiedWithinDays !== null) {
			const label =
				state.filterModifiedWithinDays === 1
					? RU.filterModified1d
					: state.filterModifiedWithinDays === 7
						? RU.filterModified7d
						: RU.filterModified30d;
			addActiveFilterChip("modifiedWithinDays", label, () =>
				this.services.navigation.setModifiedWithinDays(null),
			);
		}
		if (state.filterModifiedFromMs !== null || state.filterModifiedToMs !== null) {
			const formatter = new Intl.DateTimeFormat("ru-RU", {
				day: "2-digit",
				month: "2-digit",
				year: "numeric",
			});
			const from = state.filterModifiedFromMs;
			const to = state.filterModifiedToMs;
			const rangeLabel =
				from !== null && to !== null
					? `${formatter.format(new Date(from))}–${formatter.format(new Date(to))}`
					: from !== null
						? `с ${formatter.format(new Date(from))}`
						: `до ${formatter.format(new Date(to!))}`;
			addActiveFilterChip(`modifiedRange`, `${RU.filterModified}: ${rangeLabel}`, () =>
				this.services.navigation.setCustomModifiedRange(null, null),
			);
		}
		if (activeFilterChips.childElementCount > 0) parent.appendChild(activeFilterChips);
		const search = createTextInput(doc, this.owner, {
			id: `esds-search-${kind}`,
			label: RU.search,
			value: state.queryText,
			onValueChange: (value) => {
				this.searchDebounce.schedule(value, (committed) => {
					void this.run("action.search.query", { queryText: committed });
				});
			},
		});
		parent.appendChild(search.root);
		if (state.searchFocusRevision !== this.lastSearchFocusRevision) {
			this.lastSearchFocusRevision = state.searchFocusRevision;
			search.input.focus();
		}
		// Quick category strip (Gallery Albums-style chips) with scroll affordance
		const stripWrap = div(doc, "esds-category-strip-wrap");
		const chipRow = div(doc, "esds-category-strip");
		chipRow.setAttribute("role", "toolbar");
		chipRow.setAttribute("aria-label", RU.categories);
		const allChip = doc.createElement("button");
		allChip.type = "button";
		allChip.className =
			"esds-category-chip" + (state.categoryId === null ? " is-active" : "");
		allChip.textContent = RU.allCategories;
		allChip.addEventListener("click", () => {
			this.services.navigation.navigate(state.destination, {
				libraryKind: kind,
				categoryId: null,
			});
			this.redraw();
		});
		chipRow.appendChild(allChip);
		const orderedCategories = this.services.library?.listCategoriesOrdered?.(kind) ?? [];
		const categoryNameById = new Map(
			orderedCategories.map((record) => [record.id, record.name] as const),
		);
		const hiddenCategoryIds = new Set(
			orderedCategories.filter((record) => record.isHidden).map((record) => record.id),
		);
		const quickBarExcludedIds = new Set(
			orderedCategories
				.filter((record) => record.isHiddenFromQuickBar === true)
				.map((record) => record.id),
		);
		const categories = this.services.catalogs
			.listCategorySummaries(kind)
			.filter(
				(cat) =>
					(this.showHiddenCategories || !hiddenCategoryIds.has(cat.categoryId)) &&
					!quickBarExcludedIds.has(cat.categoryId),
			);
		for (const cat of categories) {
			const chip = doc.createElement("button");
			chip.type = "button";
			chip.className =
				"esds-category-chip" +
				(state.categoryId === cat.categoryId ? " is-active" : "");
			chip.textContent = `${categoryNameById.get(cat.categoryId) ?? cat.categoryId} (${cat.itemCount})`;
			chip.addEventListener("click", () => {
				this.services.navigation.navigate(state.destination, {
					libraryKind: kind,
					categoryId: cat.categoryId,
				});
				this.redraw();
			});
			chip.addEventListener("dragover", (event) => {
				event.preventDefault();
			});
			chip.addEventListener("drop", (event) => {
				event.preventDefault();
				const ids = this.takeDraggedIds(event);
				if (!ids || ids.length === 0) return;
				if (ids.length === 1 && ids[0] === cat.categoryId) return;
				const snap = this.services.selection.getSnapshot();
				if (snap && snap.explicitIds.size > 1 && ids.some((id) => snap.explicitIds.has(id))) {
					void this.run("action.selection.move-category", {
						categoryId: cat.categoryId,
					});
					return;
				}
				void this.run("action.object.move-category", {
					id: ids[0],
					categoryId: cat.categoryId,
				});
			});
			chipRow.appendChild(chip);
		}
		const stripMetrics = () =>
			chipRow as unknown as {
				scrollLeft?: number;
				scrollWidth?: number;
				clientWidth?: number;
				scrollBy?: (options: { left: number; behavior: ScrollBehavior }) => void;
			};
		const scrollBack = doc.createElement("button");
		scrollBack.type = "button";
		scrollBack.className = "esds-strip-scroll-btn";
		scrollBack.setAttribute("data-esds-strip-scroll", "back");
		scrollBack.setAttribute("aria-label", RU.scrollStripBack);
		scrollBack.textContent = "‹";
		const scrollForward = doc.createElement("button");
		scrollForward.type = "button";
		scrollForward.className = "esds-strip-scroll-btn";
		scrollForward.setAttribute("data-esds-strip-scroll", "forward");
		scrollForward.setAttribute("aria-label", RU.scrollStripForward);
		scrollForward.textContent = "›";
		const updateScrollButtons = () => {
			const el = stripMetrics();
			const left = el.scrollLeft ?? 0;
			const width = el.scrollWidth ?? 0;
			const visible = el.clientWidth ?? 0;
			const overflowing = width > visible && visible > 0;
			scrollBack.disabled = !overflowing || left <= 0;
			scrollForward.disabled = !overflowing || left + visible >= width - 1;
		};
		const pageScroll = (direction: 1 | -1) => {
			const el = stripMetrics();
			const visible = el.clientWidth ?? 0;
			if (visible <= 0) return;
			el.scrollBy?.({
				left: direction * Math.max(1, Math.round(visible * 0.8)),
				behavior: "smooth",
			});
		};
		scrollBack.addEventListener("click", () => pageScroll(-1));
		scrollForward.addEventListener("click", () => pageScroll(1));
		chipRow.addEventListener("scroll", updateScrollButtons);
		stripWrap.appendChild(scrollBack);
		stripWrap.appendChild(chipRow);
		stripWrap.appendChild(scrollForward);
		updateScrollButtons();
		parent.appendChild(stripWrap);
		// Sort / layout / density toolbar (Gallery-style view controls)
		const viewBar = div(doc, "esds-view-toolbar");
		viewBar.setAttribute("role", "toolbar");
		const sortSelect = createSelect(doc, this.owner, {
			id: `esds-sort-${kind}`,
			label: "Сортировка",
			value: state.sortKey,
			options: [
				{ value: "default", label: RU.sortDefault },
				{ value: "name", label: RU.sortName },
				{ value: "nameDesc", label: RU.sortNameDesc },
				{ value: "updatedAt", label: RU.sortUpdated },
				{ value: "updatedAtOld", label: RU.sortUpdatedOld },
				{ value: "createdAt", label: RU.sortCreated },
				{ value: "createdAtOld", label: RU.sortCreatedOld },
				{ value: "lastUsedAt", label: RU.sortUsed },
				{ value: "lastUsedAtOld", label: RU.sortUsedOld },
			],
			onValueChange: (value) => {
				void this.run("action.settings.preference.set", {
					libraryKind: kind,
					key: "itemSort",
					value,
				});
			},
		});
		viewBar.appendChild(sortSelect.root);
		for (const [layout, label] of [
			["grid", RU.layoutGrid],
			["list", RU.layoutList],
		] as const) {
			const b = doc.createElement("button");
			b.type = "button";
			b.className = "esds-category-chip" + (state.layout === layout ? " is-active" : "");
			b.textContent = label;
			b.addEventListener("click", () => {
				void this.run("action.settings.preference.set", {
					libraryKind: kind,
					key: "layout",
					value: layout,
				});
			});
			viewBar.appendChild(b);
		}
		for (const [density, label] of [
			["large", RU.densityLarge],
			["comfortable", RU.densityComfortable],
			["compact", RU.densityCompact],
		] as const) {
			const b = doc.createElement("button");
			b.type = "button";
			b.className = "esds-category-chip" + (state.density === density ? " is-active" : "");
			b.textContent = label;
			b.addEventListener("click", () => {
				void this.run("action.settings.preference.set", {
					libraryKind: kind,
					key: "density",
					value: density === "comfortable" ? "medium" : density,
				});
			});
			viewBar.appendChild(b);
		}
		parent.appendChild(viewBar);
		parent.appendChild(
			createCard(doc, {
				title: kind === "palette" ? RU.paletteLibrary : RU.backgroundLibrary,
				description: RU.itemsPage(
					page.totalCount,
					state.pageIndex + 1,
					Math.max(Math.ceil(page.totalCount / DEFAULT_CATALOG_PAGE_SIZE), 1),
				),
			}),
		);
		if (page.status === "empty") {
			const emptyState = div(doc, "esds-empty-state");
			emptyState.setAttribute("data-esds-empty", kind);
			const illustration = div(doc, "esds-empty-illustration");
			illustration.setAttribute("aria-hidden", "true");
			for (const swatchClass of [
				"esds-empty-swatch-a",
				"esds-empty-swatch-b",
				"esds-empty-swatch-c",
			]) {
				illustration.appendChild(div(doc, `esds-empty-swatch ${swatchClass}`));
			}
			emptyState.appendChild(illustration);
			const emptyText = div(doc, "esds-empty-text");
			emptyText.textContent = RU.noItemsMatch;
			emptyState.appendChild(emptyText);
			const emptyHint = div(doc, "esds-empty-hint");
			emptyHint.textContent = RU.emptyStateHint;
			emptyState.appendChild(emptyHint);
			parent.appendChild(emptyState);
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.selectAllQuery,
				onActivate: () => {
					void this.run("action.selection.select-all-results");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.clearSelectionShort,
				onActivate: () => {
					void this.run("action.selection.clear");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.prevPage,
				disabled: state.pageIndex <= 0,
				onActivate: () => {
					this.services.navigation.setPageIndex(state.pageIndex - 1);
					this.redraw();
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.nextPage,
				disabled: page.nextCursor === null,
				onActivate: () => {
					if (page.nextCursor === null) return;
					this.cursorByPage[state.pageIndex + 1] = page.nextCursor;
					this.services.navigation.setPageIndex(state.pageIndex + 1);
					this.redraw();
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: kind === "palette" ? RU.newPalette : RU.newBackground,
				onActivate: () => {
					void this.run("action.object.create");
				},
			}),
		);
		const selected = this.services.selection.count();
		parent.appendChild(
			createInlineMessage(doc, {
				message: `${RU.selectedCount(selected)} (снимок выдачи)`,
				tone: "neutral",
			}),
		);
		const catalogItems = div(doc, "esds-catalog-items");
		catalogItems.setAttribute("data-layout", state.layout);
		catalogItems.setAttribute("data-density", state.density);
		let lastGroup: string | null = null;
		for (const item of page.items) {
			// Group headers by category when browsing the whole library
			if (!state.categoryId && item.categoryId !== lastGroup) {
				lastGroup = item.categoryId;
				const header = doc.createElement("div");
				header.className = "esds-group-header";
				header.setAttribute("data-esds-group", item.categoryId);
				header.textContent = item.categoryId || "Без категории";
				catalogItems.appendChild(header);
			}
			const selectedMark = this.services.selection.isSelected(item.ref) ? "\u2713 " : "";
			const meta = state.showMetadata
				? `${item.categoryId}${item.favorite ? " \u00b7 \u2605" : ""}`
				: item.favorite
					? "\u2605"
					: "";
			const card = createCard(doc, {
				title: `${selectedMark}${item.name}`,
				description: meta,
			});
			card.tabIndex = 0;
			card.setAttribute("data-esds-item-id", item.ref.id);
			card.draggable = true;
			card.addEventListener("dragstart", (event) => {
				const snap = this.services.selection.getSnapshot();
				const ids =
					snap &&
					snap.libraryKind === item.ref.libraryKind &&
					snap.explicitIds.has(item.ref.id)
						? [...snap.explicitIds]
						: [item.ref.id];
				this.draggedItemIds = ids;
				const transfer = event.dataTransfer;
				if (transfer) {
					try {
						transfer.setData("text/plain", ids.join(","));
						transfer.effectAllowed = "move";
					} catch {
						// Instance field fallback keeps the drag payload available.
					}
				}
			});
			card.addEventListener("click", () => {
				if (state.destination === "selection-mode") {
					this.services.selection.toggle(item.ref, {
						queryText: state.queryText,
						queryRevision: page.queryRevision,
						categoryId: state.categoryId,
					});
					this.redraw();
					return;
				}
				this.services.catalogs.markOpened(item.ref.libraryKind, item.ref.id);
				this.services.navigation.navigate("details-preview", {
					libraryKind: item.ref.libraryKind,
					retainReturn: true,
					focusedItemId: item.ref.id,
				});
			});
			catalogItems.appendChild(card);
		}
		parent.appendChild(catalogItems);
	}

	private renderEditor(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const kind = state.destination === "background-editor" ? "background" : "palette";
		let draft = this.services.editors.getDraft();
		if (!draft || draft.kind !== kind) {
			draft = this.services.editors.open(kind, `${kind}-draft`);
		}
		parent.appendChild(
			createCard(doc, {
				title: kind === "palette" ? "Palette Editor" : "Background Editor",
				description: `status=${draft.status} \u00b7 dirty=${draft.dirty} \u00b7 issues=${draft.issues.length} \u00b7 no Stage 7 write`,
			}),
		);
		if (draft.status === "conflict") {
			parent.appendChild(
				createInlineMessage(doc, {
					message: "Revision conflict \u2014 store advanced past baseRevision (fixture).",
					tone: "danger",
					urgent: true,
				}),
			);
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: state.validationDetailsOpen
					? "Hide validation details"
					: "Show validation details",
				onActivate: () => {
					void this.run("action.editor.validation.toggle-details");
				},
			}),
		);
		if (state.validationDetailsOpen) {
			const details = div(doc, "esds-ui-validation-details");
			details.setAttribute("data-esds-validation-details", "true");
			if (draft.issues.length === 0) {
				details.appendChild(
					createInlineMessage(doc, {
						message: "No validation issues.",
						tone: "success",
					}),
				);
			} else {
				for (const issue of draft.issues) {
					details.appendChild(
						createInlineMessage(doc, {
							message: `${issue.severity} \u00b7 ${issue.code} \u00b7 ${issue.fieldPath} \u00b7 ${issue.messageKey}`,
							tone: issue.severity === "error" ? "danger" : "warning",
						}),
					);
				}
			}
			parent.appendChild(details);
		}
		const scaleOptions = PREVIEW_SCALES.map((scale) => ({
			value: String(scale),
			label: `${String(scale)}\u00d7`,
		}));
		const scaleSelect = createSelect(doc, this.owner, {
			id: "esds-preview-scale",
			label: "Preview scale",
			value: String(state.previewScale),
			options: scaleOptions,
			onValueChange: (value) => {
				void this.run("action.preview.scale.set", { scale: Number(value) });
			},
		});
		parent.appendChild(scaleSelect.root);
		parent.appendChild(this.renderPreviewSurface(draft, state.previewScale));
		const nameField = createTextInput(doc, this.owner, {
			id: `esds-editor-name-${kind}`,
			label: "Name",
			value: draft.name,
			...(draft.fieldErrors.name ? { error: draft.fieldErrors.name } : {}),
			onValueChange: (value) => {
				this.services.editors.updateName(value);
				this.redraw();
			},
		});
		parent.appendChild(nameField.root);
		const notesField = createTextInput(doc, this.owner, {
			id: `esds-editor-notes-${kind}`,
			label: "Notes",
			value: draft.notes,
			...(draft.fieldErrors.notes ? { error: draft.fieldErrors.notes } : {}),
			onValueChange: (value) => {
				this.services.editors.updateNotes(value);
				this.redraw();
			},
		});
		parent.appendChild(notesField.root);
		if (kind === "palette") {
			parent.appendChild(
				createCard(doc, {
					title: "Semantic roles (30)",
					description: "Approved IDs only \u2014 no invent/rename.",
				}),
			);
			for (const role of semanticClassIds) {
				const roleField = createTextInput(doc, this.owner, {
					id: `esds-role-${role}`,
					label: role,
					value: draft.roleColors[role]?.color ?? "",
					...(draft.fieldErrors[`role.${role}.color`]
						? { error: draft.fieldErrors[`role.${role}.color`] }
						: {}),
					onValueChange: (value) => {
						this.services.editors.setRoleColor(role, value);
						this.redraw();
					},
				});
				parent.appendChild(roleField.root);
			}
		} else {
			const baseField = createTextInput(doc, this.owner, {
				id: "esds-bg-base",
				label: "Base color",
				value: draft.baseColor,
				...(draft.fieldErrors.baseColor ? { error: draft.fieldErrors.baseColor } : {}),
				onValueChange: (value) => {
					this.services.editors.updateBaseColor(value);
					this.redraw();
				},
			});
			parent.appendChild(baseField.root);
			parent.appendChild(
				createCard(doc, {
					title: "Layers",
					description: draft.layers
						.map((layer) => `${layer.id}:${layer.effectType}@${layer.opacity}`)
						.join(" \u00b7 "),
				}),
			);
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "Preview apply (session)",
				disabled: draft.errors.length > 0 || draft.status === "conflict",
				onActivate: () => {
					void this.run(
						kind === "palette" ? "action.palette.apply" : "action.background.apply",
					);
				},
			}),
		);
	}

	private renderPreviewSurface(
		draft: NonNullable<ReturnType<EditorSession["getDraft"]>>,
		scale: number,
	): HTMLElement {
		const doc = this.doc;
		const surface = div(doc, "esds-ui-preview-surface");
		surface.setAttribute("data-esds-preview-scale", String(scale));
		surface.setAttribute("data-scale", String(scale));
		surface.setAttribute("style", `width: ${Math.round(48 * scale)}px;`);
		if (draft.kind === "palette") {
			for (const role of semanticClassIds) {
				const color = draft.roleColors[role]?.color;
				if (!color) continue;
				const swatch = div(doc, "esds-ui-preview-swatch");
				swatch.setAttribute("data-role", role);
				swatch.setAttribute("style", `background: ${color};`);
				swatch.setAttribute("data-scale", String(scale));
				surface.appendChild(swatch);
			}
		} else {
			const swatch = div(doc, "esds-ui-preview-swatch");
			swatch.setAttribute("data-role", "base");
			swatch.setAttribute("style", `background: ${draft.baseColor};`);
			swatch.setAttribute("data-scale", String(scale));
			swatch.textContent = draft.layers
				.map((layer) => `${layer.id}:${layer.effectType}@${layer.opacity}`)
				.join(" \u00b7 ");
			surface.appendChild(swatch);
		}
		return surface;
	}

	private takeDraggedIds(event: Event): string[] | null {
		const transfer = (event as DragEvent).dataTransfer;
		if (transfer) {
			try {
				const raw = transfer.getData("text/plain");
				const ids = raw
					.split(",")
					.map((id) => id.trim())
					.filter((id) => id.length > 0);
				if (ids.length > 0) {
					this.draggedItemIds = null;
					return ids;
				}
			} catch {
				// Fall back to the instance field captured at dragstart.
			}
		}
		const fallback = this.draggedItemIds;
		this.draggedItemIds = null;
		return fallback;
	}

	// prettier-ignore
	private async run(
		id: Parameters<ActionDispatcher["dispatch"]>[0],
		input?: Readonly<Record<string, unknown>>,
	): Promise<ActionFeedback> {
		const feedback = await this.services.actions.dispatch(id, this.services.getActionContext(input));
		this.feedback =
			feedback.tone === "warning"
				? { ...feedback, message: this.feedbackCoalescer.record(feedback.tone, feedback.message).message }
				: feedback;
		if (id === "action.settings.preference.set" && feedback.tone === "success") {
			const kind = input?.libraryKind;
			if (kind === "palette" || kind === "background") {
				this.prefsHydratedKind = null;
				this.hydrateViewPreferences(kind);
			}
		}
		if (id === "action.object.update-metadata" && feedback.tone === "success") {
			this.metadataEditorOpen = false;
			this.metadataEditorTargetId = null;
			this.metadataBaseRevision = null;
		}
		this.redraw();
		return feedback;
	}

	private renderTrash(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const library = this.services.library;
		if (!library) {
			parent.appendChild(
				createCard(doc, { title: RU.trash, description: RU.trashUnavailable }),
			);
			return;
		}
		const entries = library.listTrash();
		const intro = div(doc, "esds-ui-card");
		const introTitle = heading(doc, "esds-ui-card-title", RU.trash);
		introTitle.id = "esds-trash-heading";
		introTitle.tabIndex = -1;
		intro.appendChild(introTitle);
		const description = doc.createElement("p");
		description.className = "esds-ui-card-description";
		description.textContent =
			entries.length === 0
				? RU.trashEmptyState
				: entries.length + " · " + (entries.length === 1 ? "элемент" : "элементов");
		intro.appendChild(description);
		parent.appendChild(intro);

		if (entries.length > 0) {
			const emptyButton = createButton(doc, this.owner, {
				label: RU.trashEmpty,
				onActivate: () => {
					this.pendingEmptyTrashConfirmation = true;
					this.pendingPermanentDeleteEntryId = null;
					this.pendingFocusTargetId = "esds-trash-confirm-empty";
					this.redraw();
				},
			});
			emptyButton.id = "esds-trash-empty";
			parent.appendChild(emptyButton);
		}

		if (this.pendingEmptyTrashConfirmation) {
			const panel = div(doc, "esds-delete-disposition");
			panel.setAttribute("role", "group");
			panel.setAttribute("aria-label", RU.trashEmptyConfirm);
			panel.setAttribute("data-esds-trash-empty-confirm", "true");
			const message = doc.createElement("p");
			message.textContent = RU.trashEmptyConfirm;
			panel.appendChild(message);
			const confirmEmpty = createButton(doc, this.owner, {
				label: RU.trashConfirmEmpty,
				accessibleName: RU.trashConfirmEmpty,
				className: "esds-ui-button-danger",
				onActivate: () => {
					this.pendingEmptyTrashConfirmation = false;
					this.pendingFocusTargetId = "esds-trash-heading";
					void this.run("action.trash.empty", { confirmed: true });
				},
			});
			confirmEmpty.id = "esds-trash-confirm-empty";
			panel.appendChild(confirmEmpty);
			const cancelEmpty = createButton(doc, this.owner, {
				label: RU.trashDeleteCancel,
				onActivate: () => {
					this.pendingEmptyTrashConfirmation = false;
					this.pendingFocusTargetId = "esds-trash-empty";
					this.redraw();
				},
			});
			cancelEmpty.id = "esds-trash-empty-cancel";
			panel.appendChild(cancelEmpty);
			parent.appendChild(panel);
		}

		const list = div(doc, "esds-trash-list");
		list.setAttribute("role", "list");
		list.setAttribute("aria-label", RU.trash);
		list.setAttribute("data-esds-trash-list", "true");
		for (const entry of entries) {
			const record = entry.record;
			const kindLabel =
				record.kind === "category"
					? "Категория"
					: record.kind === "palette"
						? "Палитра"
						: "Фон";
			const row = div(doc, "esds-ui-card esds-trash-entry");
			row.setAttribute("role", "listitem");
			row.setAttribute("data-esds-trash-entry", entry.id);
			const title = heading(doc, "esds-ui-card-title", record.name);
			title.id = "esds-trash-title-" + entry.id;
			row.setAttribute("aria-labelledby", title.id);
			row.appendChild(title);
			const meta = doc.createElement("p");
			meta.className = "esds-ui-card-description";
			meta.textContent =
				kindLabel + " · " + RU.trashDeletedAt(new Date(entry.deletedAt).toLocaleString());
			row.appendChild(meta);
			if (record.kind === "category" && entry.relatedRecordIds.length > 0) {
				const related = doc.createElement("p");
				related.className = "esds-ui-card-description";
				related.textContent = "Связанных объектов: " + entry.relatedRecordIds.length;
				row.appendChild(related);
			}
			const focusEntry = () => {
				this.services.navigation.navigate("trash", {
					libraryKind: record.kind === "category" ? record.ownerKind : record.kind,
					categoryId: record.kind === "category" ? record.id : null,
					focusedItemId: record.kind === "category" ? null : record.id,
					retainReturn: true,
				});
			};
			const actions = div(doc, "esds-album-actions");
			const restoreButton = createButton(doc, this.owner, {
				label: RU.trashRestore,
				onActivate: () => {
					focusEntry();
					this.pendingPermanentDeleteEntryId = null;
					this.pendingFocusTargetId = "esds-trash-heading";
					void this.run("action.trash.restore");
				},
			});
			restoreButton.id = "esds-trash-restore-" + entry.id;
			actions.appendChild(restoreButton);

			const deleteButton = createButton(doc, this.owner, {
				label: RU.trashDeletePermanently,
				onActivate: () => {
					this.pendingEmptyTrashConfirmation = false;
					this.pendingPermanentDeleteEntryId = entry.id;
					this.pendingFocusTargetId = "esds-trash-confirm-delete-" + entry.id;
					this.redraw();
				},
			});
			deleteButton.id = "esds-trash-delete-" + entry.id;
			actions.appendChild(deleteButton);

			if (this.pendingPermanentDeleteEntryId === entry.id) {
				const confirm = div(doc, "esds-delete-disposition");
				confirm.setAttribute("role", "group");
				confirm.setAttribute("aria-label", RU.trashDeleteConfirm(record.name));
				confirm.setAttribute("data-esds-trash-confirm", entry.id);
				const warning = doc.createElement("p");
				warning.textContent = RU.trashDeleteConfirm(record.name);
				confirm.appendChild(warning);
				const confirmDelete = createButton(doc, this.owner, {
					label: RU.trashConfirmDelete,
					accessibleName: RU.trashConfirmDelete,
					className: "esds-ui-button-danger",
					onActivate: () => {
						focusEntry();
						this.pendingPermanentDeleteEntryId = null;
						this.pendingFocusTargetId = "esds-trash-heading";
						void this.run("action.trash.delete-permanently", { confirmed: true });
					},
				});
				confirmDelete.id = "esds-trash-confirm-delete-" + entry.id;
				confirm.appendChild(confirmDelete);
				const cancelDelete = createButton(doc, this.owner, {
					label: RU.trashDeleteCancel,
					onActivate: () => {
						this.pendingPermanentDeleteEntryId = null;
						this.pendingFocusTargetId = "esds-trash-delete-" + entry.id;
						this.redraw();
					},
				});
				cancelDelete.id = "esds-trash-cancel-delete-" + entry.id;
				confirm.appendChild(cancelDelete);
				actions.appendChild(confirm);
			}
			row.appendChild(actions);
			list.appendChild(row);
		}
		parent.appendChild(list);
	}

	private renderActivityHistory(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const library = this.services.library;
		if (!library) {
			parent.appendChild(
				createCard(doc, {
					title: "Activity History",
					description: "Durable activity history is unavailable in this session.",
				}),
			);
			return;
		}
		const all = library.listActivity();
		const filtered = filterActivityEvents(all, state);
		parent.appendChild(
			createCard(doc, {
				title: "Activity History",
				description: `${all.length} durable events \u00b7 ${filtered.length} shown \u00b7 newest first \u00b7 separate from the diagnostics log`,
			}),
		);
		const resultSelect = createSelect(doc, this.owner, {
			id: "esds-activity-filter-result",
			label: "Result",
			value: state.activityResultFilter,
			options: ["all", "success", "partial", "failed", "cancelled"].map((value) => ({
				value,
				label: value,
			})),
			onValueChange: (value) => {
				void this.run("action.activity-log.filter", { result: value });
			},
		});
		parent.appendChild(resultSelect.root);
		const sourceSelect = createSelect(doc, this.owner, {
			id: "esds-activity-filter-source",
			label: "Source",
			value: state.activitySourceFilter,
			options: ["all", "ui", "import", "restore", "migration", "system"].map((value) => ({
				value,
				label: value,
			})),
			onValueChange: (value) => {
				void this.run("action.activity-log.filter", { source: value });
			},
		});
		parent.appendChild(sourceSelect.root);
		const recordKindSelect = createSelect(doc, this.owner, {
			id: "esds-activity-filter-record-kind",
			label: "Object type",
			value: state.activityRecordKindFilter,
			options: ["all", "palette", "background"].map((value) => ({ value, label: value })),
			onValueChange: (value) => {
				void this.run("action.activity-log.filter", { recordKind: value });
			},
		});
		parent.appendChild(recordKindSelect.root);
		const periodSelect = createSelect(doc, this.owner, {
			id: "esds-activity-filter-period",
			label: "Period",
			value: state.activityPeriodFilter,
			options: ["all", "24h", "7d", "30d"].map((value) => ({ value, label: value })),
			onValueChange: (value) => {
				void this.run("action.activity-log.filter", { period: value });
			},
		});
		parent.appendChild(periodSelect.root);
		const operationInput = createTextInput(doc, this.owner, {
			id: "esds-activity-filter-operation",
			label: "Operation",
			value: state.activityOperationFilter,
			onValueChange: (value) => {
				void this.run("action.activity-log.filter", { operation: value });
			},
		});
		parent.appendChild(operationInput.root);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "Reset activity filters",
				onActivate: () => {
					void this.run("action.activity-log.filter", {
						result: "all",
						source: "all",
						recordKind: "all",
						period: "all",
						operation: "",
					});
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: this.activityClearArmed ? "Confirm clear history" : "Clear history",
				onActivate: () => {
					if (!this.activityClearArmed) {
						this.activityClearArmed = true;
						this.feedback = {
							tone: "warning",
							message:
								"Clearing is destructive \u2014 click Confirm clear history to erase all events",
						};
						this.redraw();
						return;
					}
					this.activityClearArmed = false;
					void this.run("action.activity-log.clear", { confirmed: true });
				},
			}),
		);
		const rotateSelect = createSelect(doc, this.owner, {
			id: "esds-activity-rotate-limit",
			label: "Rotate to limit",
			value: "50",
			options: ["50", "100", "250", "500"].map((value) => ({ value, label: value })),
			onValueChange: (value) => {
				void this.run("action.activity-log.rotate", { limit: Number(value) });
			},
		});
		parent.appendChild(rotateSelect.root);
		if (state.activityEventId) {
			const focused = all.find((event) => event.id === state.activityEventId);
			const details = div(doc, "esds-ui-activity-event-details");
			details.setAttribute("data-esds-activity-event-details", "true");
			if (focused) {
				details.appendChild(
					createCard(doc, {
						title: `Event \u00b7 ${focused.operation} \u00b7 ${focused.result}`,
						description: [
							`at: ${new Date(focused.at).toISOString()}`,
							`source: ${focused.source}`,
							`object: ${focused.recordKind ?? "none"}`,
							`id: ${focused.recordId ?? "none"}`,
							`name: ${focused.displayName ?? "none"}`,
							`description: ${focused.description}`,
							`reversible: ${String(focused.reversible)}`,
							`beforeHash: ${focused.beforeHash ?? "none"}`,
							`afterHash: ${focused.afterHash ?? "none"}`,
						].join(" \u00b7 "),
					}),
				);
			} else {
				details.appendChild(
					createInlineMessage(doc, {
						message: "Activity event not found in the durable history.",
						tone: "warning",
					}),
				);
			}
			details.appendChild(
				createButton(doc, this.owner, {
					label: "Close event details",
					onActivate: () => {
						this.services.navigation.setActivityEventId(null);
						this.redraw();
					},
				}),
			);
			parent.appendChild(details);
		}
		if (all.length === 0) {
			parent.appendChild(
				createInlineMessage(doc, {
					message: "No activity events recorded yet.",
					tone: "neutral",
				}),
			);
			return;
		}
		if (filtered.length === 0) {
			parent.appendChild(
				createInlineMessage(doc, {
					message: "No events match the current filters.",
					tone: "neutral",
				}),
			);
			return;
		}
		for (const event of filtered) {
			const card = createCard(doc, {
				title: `${new Date(event.at).toISOString()} \u00b7 ${event.operation}`,
				description: `${event.recordKind ?? "none"} \u00b7 ${event.displayName ?? event.recordId ?? "no object"} \u00b7 ${event.result} \u00b7 ${event.source} \u00b7 ${event.description}`,
			});
			card.setAttribute("data-esds-activity-event", event.id);
			card.tabIndex = 0;
			card.addEventListener("click", () => {
				void this.run("action.activity-log.event.open", { eventId: event.id });
			});
			parent.appendChild(card);
		}
	}

	/**
	 * Compact but representative design-system preview built through the
	 * production pipeline (validate → RenderPlan → scoped stylesheet). Bounded
	 * DOM by construction; returns false when the payload cannot be styled.
	 */
	private renderDesignSystemPreview(sample: HTMLElement, payload: PaletteV2): boolean {
		const doc = this.doc;
		const result = createStyleSession({
			palette: payload,
			scopeSelector: ".esds-design-preview",
		});
		if (!result.ok) return false;
		const style = doc.createElement("style");
		style.textContent = result.session.stylesheet;
		sample.appendChild(style);
		sample.classList.add("esds-design-preview");

		const headings = div(doc, "esds-design-preview-headings");
		for (const [level, role] of [
			[1, "st-le"],
			[2, "st-fo"],
			[3, "st-lt"],
		] as const) {
			const heading = doc.createElement(`h${level}`);
			heading.className = role;
			heading.setAttribute("data-esds-preview-heading", role);
			heading.textContent = `Заголовок H${level}`;
			headings.appendChild(heading);
		}

		const body = doc.createElement("p");
		body.setAttribute("data-esds-preview-part", "body");
		const stDe = doc.createElement("span");
		stDe.className = "st-de";
		stDe.textContent = "определение";
		const stIm = doc.createElement("span");
		stIm.className = "st-im";
		stIm.textContent = "важное";
		const stWa = doc.createElement("span");
		stWa.className = "st-wa";
		stWa.textContent = "предупреждение";
		const bodyPlain = doc.createElement("span");
		bodyPlain.textContent = "Обычный текст, ";
		const bodyMid = doc.createElement("span");
		bodyMid.textContent = ", ";
		const bodyAnd = doc.createElement("span");
		bodyAnd.textContent = " и ";
		const bodyEnd = doc.createElement("span");
		bodyEnd.textContent = ".";
		body.append(bodyPlain, stDe, bodyMid, stIm, bodyAnd, stWa, bodyEnd);

		const inlineParagraph = doc.createElement("p");
		inlineParagraph.setAttribute("data-esds-preview-part", "inline-code");
		const inlineCode = doc.createElement("code");
		inlineCode.textContent = "inline_code";
		const inlinePrefix = doc.createElement("span");
		inlinePrefix.textContent = "Строка с ";
		const inlineSuffix = doc.createElement("span");
		inlineSuffix.textContent = " внутри.";
		inlineParagraph.append(inlinePrefix, inlineCode, inlineSuffix);

		const pre = doc.createElement("pre");
		pre.setAttribute("data-esds-preview-part", "block-code");
		const preCode = doc.createElement("code");
		preCode.textContent = "const answer = 42;";
		pre.appendChild(preCode);

		const table = doc.createElement("table");
		table.setAttribute("data-esds-preview-part", "table");
		const thead = doc.createElement("thead");
		const headRow = doc.createElement("tr");
		for (const label of ["Колонка A", "Колонка B"]) {
			const th = doc.createElement("th");
			th.textContent = label;
			headRow.appendChild(th);
		}
		thead.appendChild(headRow);
		const tbody = doc.createElement("tbody");
		for (const cells of [
			["значение 1", "значение 2"],
			["значение 3", "значение 4"],
		]) {
			const row = doc.createElement("tr");
			for (const cellText of cells) {
				const td = doc.createElement("td");
				td.textContent = cellText;
				row.appendChild(td);
			}
			tbody.appendChild(row);
		}
		table.append(thead, tbody);

		const callouts = [
			{ kind: "note", role: "st-no", title: "Note", content: "Информация и заметка." },
			{ kind: "tip", role: "st-su", title: "Tip", content: "Совет и полезная подсказка." },
			{ kind: "important", role: "st-im", title: "Important", content: "Важный акцент." },
			{ kind: "warning", role: "st-wa", title: "Warning", content: "Предупреждение." },
		].map(({ kind, role, title, content }) => {
			const callout = doc.createElement("div");
			callout.className = `callout ${role}`;
			callout.setAttribute("data-callout", kind);
			callout.setAttribute("data-esds-preview-part", "callout");
			callout.setAttribute("data-esds-callout-kind", kind);
			const calloutTitle = doc.createElement("div");
			calloutTitle.className = "callout-title";
			calloutTitle.textContent = title;
			const calloutContent = doc.createElement("div");
			calloutContent.className = "callout-content";
			calloutContent.textContent = content;
			callout.append(calloutTitle, calloutContent);
			return callout;
		});

		const roleStrip = div(doc, "esds-design-preview-roles");
		roleStrip.setAttribute("data-esds-role-count", String(PREVIEW_ROLE_IDS.length));
		for (const classId of PREVIEW_ROLE_IDS) {
			const short = classId.startsWith("st-") ? classId.slice(3) : classId;
			const cell = doc.createElement("span");
			cell.className = classId;
			cell.setAttribute("data-esds-role", classId);
			cell.textContent = short;
			roleStrip.appendChild(cell);
		}

		sample.append(headings, body, inlineParagraph, pre, table, ...callouts, roleStrip);
		return true;
	}

	private renderDetails(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id) {
			parent.appendChild(
				createCard(doc, {
					title: "Details / Preview",
					description: "No focused object \u2014 open an item from a library.",
				}),
			);
			return;
		}
		const item = this.services.catalogs.getById(kind, id);
		const editableRecord = this.services.library?.get(kind, id) ?? null;
		if (!item) {
			parent.appendChild(
				createCard(doc, {
					title: "Details / Preview",
					description: "Object not found in session catalog.",
				}),
			);
			return;
		}
		parent.appendChild(
			createCard(doc, {
				title: item.name,
				description: `${kind} \u00b7 ${item.categoryId}${item.favorite ? " \u00b7 \u2605" : ""} \u00b7 id ${item.ref.id}`,
			}),
		);
		// Large preview (~90% width of content area) — sample educational note surface
		const preview = div(doc, "esds-large-preview");
		preview.setAttribute("data-esds-large-preview", kind);
		const sample = doc.createElement("div");
		sample.className = "esds-large-preview-sample";
		if (kind === "palette") {
			const record = this.services.library?.get("palette", id);
			const payload =
				record && record.kind === "palette" && record.payload ? record.payload : null;
			if (payload && this.renderDesignSystemPreview(sample, payload)) {
				sample.setAttribute("data-esds-preview-mode", "design-system");
			} else {
				sample.setAttribute("data-esds-preview-mode", "role-swatches");
				const roleColors =
					record && record.kind === "palette" ? record.roleColors : undefined;
				const grid = div(doc, "esds-role-preview-grid");
				grid.setAttribute("data-esds-role-count", String(semanticClassIds.length));
				for (const classId of semanticClassIds) {
					const short = classId.startsWith("st-") ? classId.slice(3) : classId;
					const cell = doc.createElement("span");
					cell.className = classId;
					cell.setAttribute("data-esds-role", classId);
					cell.textContent = short;
					const color = roleColors?.[short] ?? roleColors?.[classId];
					if (color) cell.style.color = color;
					grid.appendChild(cell);
				}
				sample.appendChild(grid);
				const note = doc.createElement("div");
				note.className = "esds-large-preview-note";
				note.setAttribute("data-esds-preview-note", "swatch-fallback");
				note.textContent = RU.previewSwatchFallback;
				sample.appendChild(note);
			}
		} else {
			sample.classList.add("esds-large-preview-background");
			const bg = this.services.library?.get("background", id);
			if (bg && bg.kind === "background") {
				applyBackgroundPreviewStyles(sample, bg);
				const layerNote = doc.createElement("div");
				const source = sample.getAttribute("data-esds-bg-source");
				const degraded =
					source === "legacy-solid"
						? " · preview: solid base only (no layer payload)"
						: "";
				layerNote.textContent = `${bg.layers.length} layers · ${item.name}${degraded}`;
				sample.appendChild(layerNote);
			} else {
				sample.textContent = item.name;
			}
		}
		preview.appendChild(sample);
		parent.appendChild(preview);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "Применить",
				onActivate: () => {
					void this.run(
						kind === "palette" ? "action.palette.apply" : "action.background.apply",
					);
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: item.favorite ? "Убрать из избранного" : "В избранное",
				onActivate: () => {
					void this.run(
						item.favorite
							? "action.object.favorite.remove"
							: "action.object.favorite.add",
					);
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "В корзину",
				onActivate: () => {
					void this.run("action.object.trash", { confirmed: true });
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "Edit",
				onActivate: () => {
					void this.run("action.object.edit");
				},
			}),
		);
		if (
			editableRecord &&
			editableRecord.trashedAt === null &&
			(editableRecord.kind === "palette" || editableRecord.kind === "background")
		) {
			parent.appendChild(
				createButton(doc, this.owner, {
					label: "Изменить описание и теги",
					onActivate: () => {
						this.metadataEditorOpen = true;
						this.metadataEditorTargetId = id;
						this.metadataBaseRevision = editableRecord.revision;
						this.metadataDescriptionDraft = editableRecord.payload?.description ?? "";
						this.metadataTagsDraft = editableRecord.tags.join(", ");
						this.redraw();
					},
				}),
			);
		}
		parent.appendChild(
			createButton(doc, this.owner, {
				label: "Version history",
				onActivate: () => {
					void this.run("action.object.versions.open");
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.operationReport,
				onActivate: () => {
					void this.run("action.operation.report.open");
				},
			}),
		);
		if (
			this.metadataEditorOpen &&
			this.metadataEditorTargetId === id &&
			editableRecord &&
			editableRecord.trashedAt === null &&
			(editableRecord.kind === "palette" || editableRecord.kind === "background")
		) {
			const editor = div(doc, "esds-ui-metadata-editor");
			editor.setAttribute("data-esds-metadata-editor", "true");
			editor.setAttribute("role", "group");
			editor.setAttribute("aria-label", "Редактирование метаданных объекта");
			editor.appendChild(heading(doc, "esds-ui-card-title", "Метаданные объекта"));
			const descriptionField = createTextInput(doc, this.owner, {
				id: "esds-metadata-description",
				label: "Описание",
				value: this.metadataDescriptionDraft,
				disabled: editableRecord.payload === null,
				description:
					editableRecord.payload === null
						? "У объекта нет структурированного payload; можно изменить только теги."
						: "До 2000 символов. Пустое значение удаляет описание.",
				onValueChange: (value) => {
					this.metadataDescriptionDraft = value;
				},
			});
			descriptionField.input.maxLength = 2000;
			descriptionField.root.setAttribute("data-esds-metadata-field", "description");
			const tagsField = createTextInput(doc, this.owner, {
				id: "esds-metadata-tags",
				label: "Теги",
				value: this.metadataTagsDraft,
				placeholder: "english, grammar, study",
				description: "Теги через запятую; максимум 32 уникальных тега.",
				onValueChange: (value) => {
					this.metadataTagsDraft = value;
				},
			});
			tagsField.input.maxLength = 2000;
			tagsField.root.setAttribute("data-esds-metadata-field", "tags");
			editor.append(descriptionField.root, tagsField.root);
			editor.appendChild(
				createButton(doc, this.owner, {
					label: "Сохранить",
					onActivate: () => {
						const input: Record<string, unknown> = {
							kind,
							id,
							revision: this.metadataBaseRevision,
							tags: this.metadataTagsDraft,
						};
						if (editableRecord.payload !== null) {
							input.description = this.metadataDescriptionDraft;
						}
						void this.run("action.object.update-metadata", input);
					},
				}),
			);
			editor.appendChild(
				createButton(doc, this.owner, {
					label: "Отмена",
					onActivate: () => {
						this.metadataEditorOpen = false;
						this.metadataEditorTargetId = null;
						this.metadataBaseRevision = null;
						this.redraw();
					},
				}),
			);
			parent.appendChild(editor);
		}
	}

	// prettier-ignore
	private renderVersionsOverlay(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		const library = this.services.library;
		if (!library) return;
		const kind = state.libraryKind;
		const id = state.focusedItemId;
		if (!kind || !id || (kind !== "palette" && kind !== "background")) return;
		const container = div(doc, "esds-ui-overlay");
		container.setAttribute("data-esds-object-versions-overlay", "true");
		container.appendChild(heading(doc, "esds-ui-card-title", "Version history"));
		const versions = library.listObjectVersions(kind, id);
		for (const version of versions) {
			const row = div(doc, "esds-ui-version-row");
			row.setAttribute("data-esds-object-version", version.id);
			const label = div(doc, "esds-ui-version-label");
			label.textContent = `r${version.revision} \u00b7 ${version.source} \u00b7 ${new Date(version.at).toISOString()} \u00b7 ${version.record.name}`;
			row.appendChild(label);
			row.appendChild(
				createButton(doc, this.owner, {
					label: "Восстановить эту версию",
					onActivate: () => {
						this.pendingVersionRestoreId = version.id;
						this.redraw();
					},
				}),
			);
			container.appendChild(row);
		}
		if (this.pendingVersionRestoreId) {
			const pending = versions.find((v) => v.id === this.pendingVersionRestoreId);
			if (pending) {
				const panel = div(doc, "esds-delete-disposition");
				const info = doc.createElement("div");
				info.className = "esds-album-meta";
				info.textContent = `Восстановить версию r${pending.revision} объекта «${pending.record.name}»? Текущее состояние объекта будет заменено.`;
				panel.appendChild(info);
				panel.appendChild(
					createButton(doc, this.owner, {
						label: "Восстановить",
						onActivate: () => {
							const versionId = this.pendingVersionRestoreId;
							this.pendingVersionRestoreId = null;
							if (versionId) {
								void this.run("action.object.version.restore", {
									versionId,
									confirmed: true,
								});
							}
						},
					}),
				);
				panel.appendChild(
					createButton(doc, this.owner, {
						label: "Отмена",
						onActivate: () => {
							this.pendingVersionRestoreId = null;
							this.redraw();
						},
					}),
				);
				container.appendChild(panel);
			} else {
				this.pendingVersionRestoreId = null;
			}
		}
		container.appendChild(
			createButton(doc, this.owner, {
				label: "Close versions",
				onActivate: () => {
					this.services.navigation.setOverlay(null);
					this.pendingVersionRestoreId = null;
					this.redraw();
				},
			}),
		);
		parent.appendChild(container);
	}

	// prettier-ignore
	private renderOperationReportOverlay(parent: HTMLElement): void {
		const doc = this.doc;
		const library = this.services.library;
		if (!library) return;
		const newest = library.listActivity()[0];
		if (!newest) return;
		const container = div(doc, "esds-ui-overlay");
		container.setAttribute("data-esds-operation-report", "true");
		container.appendChild(heading(doc, "esds-ui-card-title", "Operation report"));
		const body = div(doc, "esds-ui-operation-report-body");
		body.textContent = `Operation ${newest.operation} [${newest.result}] ${newest.description}`;
		container.appendChild(body);
		container.appendChild(
			createButton(doc, this.owner, {
				label: "Close report",
				onActivate: () => {
					this.services.navigation.setOverlay(null);
					this.redraw();
				},
			}),
		);
		parent.appendChild(container);
	}

	private renderCategories(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const kind = state.libraryKind ?? "palette";
		const library = this.services.library;
		const summaries = this.services.catalogs.listCategorySummaries(kind);
		const ordered = library?.listCategoriesOrdered?.(kind) ?? [];
		// Prefer durable ordered list when available; fall back to catalog summaries
		const rows =
			ordered.length > 0
				? ordered
						.filter((record) => record.ownerKind === kind)
						.map((record) => ({
							categoryId: record.id,
							itemCount:
								summaries.find((s) => s.categoryId === record.id)?.itemCount ?? 0,
							name: record.name,
							updatedAt: record.updatedAt,
							isPinned: record.isPinned,
							isHidden: record.isHidden,
							coverItemId: record.coverItemId,
							revision: record.revision,
						}))
				: summaries.map((s) => ({
						categoryId: s.categoryId,
						itemCount: s.itemCount,
						name: s.categoryId,
						updatedAt: 0,
						isPinned: false,
						isHidden: false,
						coverItemId: null as string | null,
						revision: 0,
					}));
		parent.appendChild(
			createCard(doc, {
				title: RU.albumsTitle,
				description: `${rows.length} · ${kind === "palette" ? RU.navPalettes : RU.navBackgrounds}`,
			}),
		);
		const createField = createTextInput(doc, this.owner, {
			id: "esds-create-category-name",
			label: RU.createCategory,
			value: this.createCategoryDraft,
			placeholder: "Название категории",
			onValueChange: (value) => {
				this.createCategoryDraft = value;
			},
		});
		parent.appendChild(createField.root);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: RU.createCategory,
				onActivate: () => {
					const name = this.createCategoryDraft.trim();
					if (!name) {
						this.feedback = {
							tone: "warning",
							message: "Введите название категории",
						};
						this.redraw();
						return;
					}
					void this.run(
						kind === "palette"
							? "action.category.create.palette"
							: "action.category.create.background",
						{ name },
					);
					this.createCategoryDraft = "";
				},
			}),
		);
		parent.appendChild(
			createButton(doc, this.owner, {
				label: this.showHiddenCategories ? "Скрыть скрытые" : "Показать скрытые",
				onActivate: () => {
					this.showHiddenCategories = !this.showHiddenCategories;
					this.redraw();
				},
			}),
		);
		const categorySort = library?.getPreferences(kind).categorySort ?? "manual";
		const sortedRows = [...rows].sort((a, b) => {
			switch (categorySort) {
				case "name-asc":
					return a.name.localeCompare(b.name) || a.categoryId.localeCompare(b.categoryId);
				case "name-desc":
					return b.name.localeCompare(a.name) || a.categoryId.localeCompare(b.categoryId);
				case "item-count":
					return b.itemCount - a.itemCount || a.name.localeCompare(b.name);
				case "updated-desc":
					return b.updatedAt - a.updatedAt || a.name.localeCompare(b.name);
				default:
					return 0;
			}
		});
		const visibleRows = this.showHiddenCategories
			? sortedRows
			: sortedRows.filter((row) => !row.isHidden);
		const grid = div(doc, "esds-albums-grid");
		grid.setAttribute("data-esds-albums", kind);
		if (visibleRows.length === 0) {
			grid.appendChild(
				createInlineMessage(doc, {
					message: RU.albumEmpty,
					tone: "neutral",
				}),
			);
		}
		const visibleOrdered = visibleRows;
		for (const [index, category] of visibleOrdered.entries()) {
			if (category.isHidden) {
				// Still list hidden albums with muted style so they remain manageable
			}
			const album = div(doc, "esds-album-card");
			album.tabIndex = 0;
			album.setAttribute("data-esds-category-id", category.categoryId);
			if (category.isPinned) album.setAttribute("data-esds-pinned", "true");
			if (category.isHidden) album.setAttribute("data-esds-hidden", "true");
			const cover = div(doc, "esds-album-cover");
			cover.setAttribute("aria-hidden", "true");
			// Cover from real category content (stable, not text-only)
			const page =
				category.itemCount > 0
					? this.services.catalogs.query({
							libraryKind: kind,
							queryText: "",
							categoryId: category.categoryId,
							sortKey: "updatedAt",
							pageIndex: 0,
							pageSize: 24,
							favoritesOnly: false,
							recentsOnly: false,
						})
					: null;
			const candidates = page?.items ?? [];
			const coverItemId = resolveCoverItemId(category.coverItemId, candidates, {
				kind,
				categoryId: category.categoryId,
				...(library ? { library } : {}),
			});
			const coverLabel =
				coverItemId != null
					? (this.services.catalogs.getById(kind, coverItemId)?.name ?? coverItemId)
					: null;
			renderCategoryCover(doc, cover, kind, coverItemId, library, coverLabel);
			const title = doc.createElement("div");
			title.className = "esds-album-title";
			title.textContent = category.name || category.categoryId;
			const meta = doc.createElement("div");
			meta.className = "esds-album-meta";
			const badges: string[] = [`${category.itemCount} items`];
			if (category.isPinned) badges.push("📌");
			if (category.isHidden) badges.push("скрыт");
			meta.textContent = badges.join(" · ");
			const actions = div(doc, "esds-album-actions");
			// Rename via text input + apply
			const renameField = createTextInput(doc, this.owner, {
				id: `esds-rename-${category.categoryId}`,
				label: RU.renameCategory,
				value: category.name || category.categoryId,
				placeholder: "Новое имя",
			});
			actions.appendChild(renameField.root);
			actions.appendChild(
				createButton(doc, this.owner, {
					label: "OK",
					onActivate: () => {
						const name = renameField.input.value.trim();
						if (!name || !library) return;
						this.services.navigation.navigate("category", {
							libraryKind: kind,
							categoryId: category.categoryId,
							retainReturn: true,
						});
						void this.run("action.category.rename", { name });
					},
				}),
			);
			actions.appendChild(
				createButton(doc, this.owner, {
					label: category.isPinned ? RU.unpinCategory : RU.pinCategory,
					onActivate: () => {
						this.services.navigation.navigate("category", {
							libraryKind: kind,
							categoryId: category.categoryId,
							retainReturn: true,
						});
						void this.run("action.category.pin");
					},
				}),
			);
			actions.appendChild(
				createButton(doc, this.owner, {
					label: "↑",
					disabled: categorySort !== "manual" || index === 0,
					onActivate: () => {
						this.services.navigation.navigate("category", {
							libraryKind: kind,
							categoryId: category.categoryId,
							retainReturn: true,
						});
						void this.run("action.category.reorder", { delta: -1 });
					},
				}),
			);
			actions.appendChild(
				createButton(doc, this.owner, {
					label: "↓",
					disabled: categorySort !== "manual" || index >= visibleOrdered.length - 1,
					onActivate: () => {
						this.services.navigation.navigate("category", {
							libraryKind: kind,
							categoryId: category.categoryId,
							retainReturn: true,
						});
						void this.run("action.category.reorder", { delta: 1 });
					},
				}),
			);
			actions.appendChild(
				createButton(doc, this.owner, {
					label: category.isHidden ? RU.showCategory : RU.hideCategory,
					onActivate: () => {
						this.services.navigation.navigate("category", {
							libraryKind: kind,
							categoryId: category.categoryId,
							retainReturn: true,
						});
						void this.run(
							category.isHidden ? "action.category.show" : "action.category.hide",
						);
					},
				}),
			);
			const del = doc.createElement("button");
			del.type = "button";
			del.className = "esds-category-chip";
			del.textContent = RU.deleteCategory;
			del.addEventListener("click", (event) => {
				event.stopPropagation();
				this.pendingCategoryDeleteId = category.categoryId;
				this.redraw();
			});
			actions.appendChild(del);
			if (this.pendingCategoryDeleteId === category.categoryId) {
				const panel = div(doc, "esds-delete-disposition");
				panel.setAttribute("data-esds-delete-panel", category.categoryId);
				const info = doc.createElement("div");
				info.className = "esds-album-meta";
				info.textContent = `Удалить «${category.name || category.categoryId}» (${category.itemCount} объектов)?`;
				panel.appendChild(info);
				const runTrash = (
					disposition: "uncategorized" | "block" | "move",
					destinationCategoryId?: string,
				) => {
					// P0: no direct repository mutation from renderer — go through action dispatcher
					this.services.navigation.navigate("category", {
						libraryKind: kind,
						categoryId: category.categoryId,
						retainReturn: true,
					});
					this.pendingCategoryDeleteId = null;
					void this.run("action.category.trash", {
						confirmed: true,
						disposition,
						...(destinationCategoryId ? { destinationCategoryId } : {}),
					});
				};
				panel.appendChild(
					createButton(doc, this.owner, {
						label: "В корзину + без категории",
						onActivate: () => runTrash("uncategorized"),
					}),
				);
				const destinationOptions = ordered
					.filter((record) => record.id !== category.categoryId)
					.map((record) => ({ value: record.id, label: record.name }));
				if (destinationOptions.length === 0) {
					for (const summary of summaries) {
						if (summary.categoryId !== category.categoryId) {
							destinationOptions.push({
								value: summary.categoryId,
								label: summary.categoryId,
							});
						}
					}
				}
				if (destinationOptions.length > 0) {
					let moveDestinationId = destinationOptions[0]!.value;
					const destinationSelect = createSelect(doc, this.owner, {
						id: `esds-delete-destination-${category.categoryId}`,
						label: RU.deleteDestinationLabel,
						options: destinationOptions,
						value: moveDestinationId,
						onValueChange: (value) => {
							moveDestinationId = value;
						},
					});
					panel.appendChild(destinationSelect.root);
					panel.appendChild(
						createButton(doc, this.owner, {
							label: RU.deleteMoveToCategory,
							onActivate: () => runTrash("move", moveDestinationId),
						}),
					);
				}
				panel.appendChild(
					createButton(doc, this.owner, {
						label: "Только если пуста",
						onActivate: () => runTrash("block"),
					}),
				);
				panel.appendChild(
					createButton(doc, this.owner, {
						label: "Отмена",
						onActivate: () => {
							this.pendingCategoryDeleteId = null;
							this.redraw();
						},
					}),
				);
				actions.appendChild(panel);
			}
			album.append(cover, title, meta, actions);
			album.addEventListener("click", (event) => {
				const target = event.target as HTMLElement | null;
				if (
					target &&
					(target.tagName === "BUTTON" ||
						target.tagName === "INPUT" ||
						target.closest?.(".esds-album-actions"))
				) {
					return;
				}
				this.services.navigation.navigate(
					kind === "palette" ? "palette-library" : "background-library",
					{ libraryKind: kind, categoryId: category.categoryId, retainReturn: true },
				);
				this.redraw();
			});
			grid.appendChild(album);
		}
		parent.appendChild(grid);
	}

	private renderSelectionMode(parent: HTMLElement, state: NavigationState): void {
		const doc = this.doc;
		this.renderChrome(parent, state);
		const count = this.services.selection.count();
		parent.appendChild(
			createCard(doc, {
				title: RU.selectionTitle,
				description: RU.selectedCount(count),
			}),
		);
		const bar = div(doc, "esds-bulk-bar");
		bar.setAttribute("role", "toolbar");
		bar.setAttribute("aria-label", RU.selectionTitle);
		const actions: { label: string; action: string }[] = [
			{ label: RU.selectAll, action: "action.selection.select-all-results" },
			{ label: RU.invertSelection, action: "action.selection.invert" },
			{ label: RU.clearSelection, action: "action.selection.clear" },
			{ label: RU.bulkFavorite, action: "action.selection.favorite.add" },
			{ label: RU.bulkUnfavorite, action: "action.selection.favorite.remove" },
			{ label: RU.bulkTrash, action: "action.selection.trash" },
			{ label: RU.exitSelection, action: "action.selection.exit" },
		];
		for (const item of actions) {
			bar.appendChild(
				createButton(doc, this.owner, {
					label: item.label,
					onActivate: () => {
						void this.run(item.action);
					},
				}),
			);
		}
		parent.appendChild(bar);
		if (state.libraryKind) {
			const kind = state.libraryKind;
			const categories = this.services.catalogs.listCategorySummaries(kind);
			const orderedCategories = this.services.library?.listCategoriesOrdered?.(kind) ?? [];
			const categoryNamesById = new Map(
				orderedCategories.map((record) => [record.id, record.name] as const),
			);
			const itemCountsById = new Map(
				categories.map((summary) => [summary.categoryId, summary.itemCount] as const),
			);
			const moveSelect = createSelect(doc, this.owner, {
				id: "esds-bulk-move-category",
				label: "Переместить в категорию",
				value: state.categoryId ?? "",
				options: [
					{ value: "", label: "Без категории" },
					...orderedCategories.map((record) => ({
						value: record.id,
						label: `${categoryNamesById.get(record.id) ?? record.id} (${itemCountsById.get(record.id) ?? 0})`,
					})),
				],
				onValueChange: (value) => {
					void this.run("action.selection.move-category", {
						categoryId: value === "" ? null : value,
					});
				},
			});
			parent.appendChild(moveSelect.root);
			this.renderCatalog(parent, state);
		}
	}
}
