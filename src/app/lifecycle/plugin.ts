/**
 * 2ESDS plugin entry — Stage 4 rendering + Stage 6 shell + Stage 7 library foundation.
 */

import { apiVersion, Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { ActionDispatcher } from "../../features/actions/dispatcher";
import type { ActionContext } from "../../features/actions/types";
import { MemoryCatalogRepository } from "../../features/catalogs/memory-catalog-repository";
import { EditorSession } from "../../features/editors/editor-session";
import { NavigationController } from "../../features/navigation/navigation-controller";
import { registerNavigationActions } from "../../features/navigation/register-actions";
import { ObsidianPackageFileIO } from "../../platform/obsidian/persistence/package-file-io";
import { MemoryLibraryRepository } from "../../features/persistence/library-repository";
import {
	createBackup,
	createBackupFromSnapshot,
	restoreBackup,
} from "../../features/persistence/backup-restore";
import {
	importPreparedLibraryPackage,
	importPreparedLibraryPackageBestEffort,
} from "../../features/persistence/package-import";
import type {
	ImportObjectFailure,
	ImportProgress,
} from "../../features/persistence/package-import";
import type { ImportOperationIntent } from "../../features/persistence/operation-journal";
import {
	loadLibraryFromPluginData,
	saveLibraryToPluginData,
} from "../../features/persistence/plugin-data-adapter";
import { LibrarySession } from "../../features/persistence/library-session";
import { ActivityLog } from "../../features/persistence/activity-log";
import { OperationJournal } from "../../features/persistence/operation-journal";
import { recoverInterruptedImport } from "../../features/persistence/startup-recovery";
import { SelectionModel } from "../../features/selection/selection-model";
import { StylingController } from "../../features/styling/styling-controller";
import { NoteStylingService } from "../../features/styling/note-styling-service";
import {
	extractNoteAssignments,
	saveNoteAssignmentsToPluginData,
} from "../../features/persistence/plugin-data-adapter";
import { TFile } from "obsidian";
import type { StyleSession } from "../../core/visualization/apply";
import {
	createLivePreviewExtensions,
	registerLivePreviewLeafHandler,
} from "../../platform/obsidian/live-preview/live-preview-adapter";
import { normalizeNoteAssignments } from "../../features/styling/note-assignments";
import {
	clearAllEsdsRoots,
	registerReadingViewProcessor,
} from "../../platform/obsidian/reading-view/reading-view-adapter";
import {
	ESDS_VIEW_TYPE,
	EsdsMainView,
	type EsdsViewServices,
} from "../../platform/obsidian/view/esds-main-view";

export class ESDSPlugin extends Plugin {
	private controller: StylingController | null = null;
	private navigation: NavigationController | null = null;
	private catalogs: MemoryCatalogRepository | null = null;
	private library: MemoryLibraryRepository | null = null;
	private librarySession: LibrarySession | null = null;
	private libraryLoadOk = true;
	private activityLog: ActivityLog | null = null;
	private journal: OperationJournal | null = null;
	private packageFileIO: ObsidianPackageFileIO | null = null;
	private pendingImportIntent: ImportOperationIntent | null = null;
	private pendingImportEntryId: string | null = null;
	private actions: ActionDispatcher | null = null;
	private noteStyling: NoteStylingService | null = null;
	private livePreviewRefresh: { applyActive: () => void } | null = null;
	private editors: EditorSession | null = null;
	private selection: SelectionModel | null = null;

	override async onload(): Promise<void> {
		this.controller = new StylingController({
			capabilities: {
				kind: "reading-view",
				effectProviders: ["esds.core"],
				maxBackgroundLayers: 8,
				cssVariables: true,
			},
			hostApiVersion: apiVersion,
		});

		this.navigation = new NavigationController();
		this.catalogs = new MemoryCatalogRepository([]);
		this.library = new MemoryLibraryRepository();
		const loaded = await loadLibraryFromPluginData(this, this.library);
		this.libraryLoadOk = loaded.ok;
		if (!loaded.ok) {
			new Notice(
				`2ESDS library could not be loaded: ${loaded.message}. Stage 7 actions are disabled to protect existing data.`,
			);
		}
		this.activityLog = new ActivityLog();
		this.journal = new OperationJournal();
		let recoveryPoint = loaded.recoveryPoint;
		let migrationBackup = loaded.migrationBackup;
		let storageGeneration = loaded.generation;
		if (loaded.ok && loaded.journalEntries.length > 0) {
			this.journal.hydrate(loaded.journalEntries);
			const recovery = recoverInterruptedImport(this.library, this.journal, recoveryPoint);
			if (recovery.status === "recovered") {
				const saved = await saveLibraryToPluginData(
					this,
					this.library,
					loaded.lastBackup,
					this.journal.list(),
					null,
					migrationBackup,
					undefined,
					storageGeneration,
				);
				if (saved.ok) {
					storageGeneration = saved.generation ?? storageGeneration;
					recoveryPoint = null;
					this.pendingImportIntent = recovery.importIntent;
					this.pendingImportEntryId = recovery.importIntent ? recovery.operationId : null;
					new Notice(
						this.pendingImportIntent
							? "Import recovery completed. Run “Resume interrupted import” from the command palette to continue safely."
							: recovery.operation === "backup.restore"
								? "Interrupted backup restore was rolled back to the pre-restore library."
								: "Interrupted import was rolled back to the pre-import library.",
					);
				} else {
					this.libraryLoadOk = false;
					new Notice(
						`Import recovery restored the pre-import library in memory, but saving it failed: ${saved.message}. Stage 7 actions are disabled until storage is safe.`,
					);
				}
			} else if (recovery.status === "blocked") {
				this.libraryLoadOk = false;
				new Notice(
					`Import recovery was blocked [${recovery.code}]: ${recovery.message}. Stage 7 actions are disabled to protect existing data.`,
				);
			} else {
				this.journal.failIncomplete("recovered-after-restart");
			}
			if (this.libraryLoadOk && !this.pendingImportIntent) {
				const resumable = this.journal.latestResumableImport();
				if (resumable?.importIntent) {
					this.pendingImportIntent = resumable.importIntent;
					this.pendingImportEntryId = resumable.id;
				}
			}
		}
		if (
			this.libraryLoadOk &&
			(loaded.appliedMigrations.length > 0 || migrationBackup !== null)
		) {
			let candidate = migrationBackup;
			if (!candidate && loaded.preMigrationSnapshot) {
				candidate = createBackupFromSnapshot(loaded.preMigrationSnapshot);
			}
			if (!candidate) {
				this.libraryLoadOk = false;
				new Notice(
					"Schema migration requires a verified pre-migration backup, but one could not be created. Stage 7 actions are disabled to protect existing data.",
				);
			} else {
				const backupProbe = new MemoryLibraryRepository();
				const backupCheck = restoreBackup(backupProbe, candidate, "replace");
				const backupMatchesLoadedState =
					backupCheck.ok &&
					JSON.stringify(backupProbe.exportSnapshot()) ===
						JSON.stringify(this.library.exportSnapshot());
				if (!backupMatchesLoadedState) {
					this.libraryLoadOk = false;
					new Notice(
						"Pre-migration backup failed integrity or snapshot-consistency verification. Stage 7 actions are disabled to protect existing data.",
					);
				} else {
					if (!migrationBackup && loaded.preMigrationSnapshot) {
						const prepared = await saveLibraryToPluginData(
							this,
							this.library,
							loaded.lastBackup,
							this.journal.list(),
							recoveryPoint,
							candidate,
							loaded.preMigrationSnapshot,
							storageGeneration,
						);
						if (!prepared.ok) {
							this.libraryLoadOk = false;
							new Notice(
								`Pre-migration backup could not be persisted and verified: ${prepared.message}. The original schema remains authoritative; Stage 7 actions are disabled.`,
							);
						} else {
							storageGeneration = prepared.generation ?? storageGeneration;
							migrationBackup = candidate;
						}
					}
					if (this.libraryLoadOk) {
						const committed = await saveLibraryToPluginData(
							this,
							this.library,
							loaded.lastBackup,
							this.journal.list(),
							recoveryPoint,
							null,
							undefined,
							storageGeneration,
						);
						if (!committed.ok) {
							this.libraryLoadOk = false;
							new Notice(
								`Migrated library could not be committed and verified: ${committed.message}. The pre-migration backup is retained; Stage 7 actions are disabled.`,
							);
						} else {
							storageGeneration = committed.generation ?? storageGeneration;
							migrationBackup = null;
							new Notice(
								loaded.appliedMigrations.length > 0
									? `Library schema migration completed and verified: ${loaded.appliedMigrations.join(", ")}`
									: "Recovered and cleared a completed migration backup.",
							);
						}
					}
				}
			}
		}

		this.librarySession = new LibrarySession(
			this.library,
			this.catalogs,
			this,
			this.journal,
			storageGeneration,
		);
		this.librarySession.hydrateEnvelopeState({
			lastBackup: loaded.ok ? loaded.lastBackup : null,
			recoveryPoint: loaded.ok ? recoveryPoint : null,
			migrationBackup: loaded.ok ? migrationBackup : null,
		});
		this.librarySession.syncCatalogFromLibrary();
		if (!this.libraryLoadOk) {
			this.librarySession.markUnhealthy(
				"Library load or migration verification failed; refresh is required before persistent actions",
			);
		}
		this.actions = new ActionDispatcher();
		this.editors = new EditorSession();
		this.selection = new SelectionModel();
		this.packageFileIO = new ObsidianPackageFileIO(this.app, activeDocument);
		const storedAssignments = extractNoteAssignments(await this.loadData());
		const normalizedAssignments = normalizeNoteAssignments(storedAssignments);
		this.noteStyling = new NoteStylingService(
			{
				getActiveNotePath: () => {
					const active = this.app.workspace.getActiveFile();
					return active instanceof TFile && active.extension === "md"
						? active.path
						: null;
				},
				getRecordData: (kind, id) => {
					if (kind === "palette") {
						const record = this.library?.get("palette", id);
						if (!record || record.trashedAt !== null || record.kind !== "palette")
							return null;
						if (record.payload) return structuredClone(record.payload);
						return {
							id: record.id,
							name: record.name,
							notes: record.notes,
							roleColors: { ...record.roleColors },
						};
					}
					const record = this.library?.get("background", id);
					if (!record || record.trashedAt !== null || record.kind !== "background")
						return null;
					if (record.payload) return structuredClone(record.payload);
					return {
						id: record.id,
						name: record.name,
						notes: record.notes,
						baseColor: record.baseColor,
						layers: record.layers.map((layer) => ({ ...layer })),
					};
				},
				controller: this.controller,
				onSessionChanged: (_session) => {
					try {
						const docs = new Set<Document>([document, activeDocument]);
						this.app.workspace.iterateAllLeaves((leaf) => {
							const doc = leaf.view.containerEl?.ownerDocument;
							if (doc) docs.add(doc);
						});
						docs.forEach((doc) => clearAllEsdsRoots(doc));
					} catch {
						// workspace may be unavailable in some test hosts
					}
					this.livePreviewRefresh?.applyActive();
				},
				loadSaved: () => this.noteStyling?.getSavedData() ?? { version: 1, notes: {} },
				save: (data) => saveNoteAssignmentsToPluginData(this, data).then((r) => r.ok),
			},
			normalizedAssignments.ok ? normalizedAssignments.value : { version: 1, notes: {} },
		);
		registerNavigationActions(
			this.actions,
			this.navigation,
			this.catalogs,
			this.selection,
			this.editors,
			this.library,
			this.librarySession,
			this.activityLog,
			this.journal,
			this.packageFileIO,
			this.noteStyling,
		);
		if (this.pendingImportIntent && this.libraryLoadOk) {
			this.addCommand({
				id: "esds-resume-interrupted-import",
				name: "Resume interrupted import",
				callback: () => {
					void this.resumeInterruptedImport();
				},
			});
		}

		const services: EsdsViewServices = {
			navigation: this.navigation,
			catalogs: this.catalogs,
			actions: this.actions,
			editors: this.editors,
			selection: this.selection,
			getActionContext: (input) => this.buildActionContext(input),
			library: this.library,
		};

		this.registerView(ESDS_VIEW_TYPE, (leaf) => new EsdsMainView(leaf, services));
		this.addCommand({
			id: "esds-open-main",
			name: "Open library shell",
			callback: () => {
				void this.activateMainView();
			},
		});
		// Ribbon via official Obsidian API (may be hidden on some Android builds).
		this.addRibbonIcon("palette", "Open 2ESDS library", () => {
			void this.activateMainView();
		});

		this.registerEditorExtension(createLivePreviewExtensions());

		const getSession = (): StyleSession | null => this.controller?.getState().session ?? null;
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				void this.noteStyling?.restoreForActiveNote();
			}),
		);
		registerReadingViewProcessor(this, getSession);
		this.livePreviewRefresh = registerLivePreviewLeafHandler(this, getSession);
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (file instanceof TFile && file.extension === "md") {
					void this.noteStyling?.handleRename(oldPath, file.path);
				}
			}),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (file instanceof TFile && file.extension === "md") {
					void this.noteStyling?.handleDelete(file.path);
				}
			}),
		);
	}

	override onunload(): void {
		try {
			const docs = new Set<Document>([document, activeDocument]);
			this.app.workspace.iterateAllLeaves((leaf) => {
				const doc = leaf.view.containerEl?.ownerDocument;
				if (doc) docs.add(doc);
			});
			docs.forEach((doc) => clearAllEsdsRoots(doc));
		} catch {
			// workspace/document may be unavailable in some test hosts
		}
		if (this.libraryLoadOk && this.librarySession) {
			void this.librarySession.persist();
		}
		this.noteStyling = null;
		this.livePreviewRefresh = null;
		this.controller?.deactivate();
		this.controller = null;
		this.navigation = null;
		this.catalogs = null;
		this.library = null;
		this.librarySession = null;
		this.activityLog = null;
		this.journal = null;
		this.actions = null;
		this.editors = null;
		this.selection = null;
	}

	getStylingController(): StylingController | null {
		return this.controller;
	}

	getLibraryRepository(): MemoryLibraryRepository | null {
		return this.library;
	}

	private buildActionContext(input?: Readonly<Record<string, unknown>>): ActionContext {
		const snap = this.selection?.getSnapshot();
		return {
			hasPaletteSelection:
				snap?.libraryKind === "palette" && (snap?.explicitIds.size ?? 0) > 0,
			hasBackgroundSelection:
				snap?.libraryKind === "background" && (snap?.explicitIds.size ?? 0) > 0,
			canApplyPreview: Boolean(
				this.editors?.getDraft() && (this.editors?.getDraft()?.errors.length ?? 1) === 0,
			),
			stageCeiling: this.libraryLoadOk ? 7 : 6,
			hasDurableStorage: Boolean(
				this.libraryLoadOk &&
				this.librarySession?.hasPersistenceHost &&
				this.librarySession.isHealthy,
			),
			...(input ? { input } : {}),
		};
	}

	private async resumeInterruptedImport(): Promise<void> {
		const library = this.library;
		const session = this.librarySession;
		const journal = this.journal;
		const intent = this.pendingImportIntent;
		if (
			!this.libraryLoadOk ||
			!library ||
			!session ||
			!journal ||
			!intent ||
			!this.packageFileIO
		) {
			new Notice("There is no recovered import available to resume.");
			return;
		}

		const recoveryPoint = createBackup(library);
		session.setRecoveryPoint(recoveryPoint);
		const entry = journal.start(
			"package.import.resume",
			`Resuming ${intent.mode} import; records=${intent.snapshot.records.length}`,
			intent,
		);
		const intentSaved = await session.persist();
		if (!intentSaved.ok) {
			journal.complete(entry.id, "failed", intentSaved.message);
			await session.persist();
			new Notice(
				`Import was not resumed because its recovery point could not be saved: ${intentSaved.message}`,
			);
			return;
		}
		if (this.pendingImportEntryId && this.pendingImportEntryId !== entry.id) {
			journal.clearImportIntent(this.pendingImportEntryId);
			const previousIntentCleared = await session.persist();
			if (!previousIntentCleared.ok) {
				this.libraryLoadOk = false;
				new Notice(
					`The previous recovery intent could not be cleared: ${previousIntentCleared.message}. Stage 7 actions are disabled.`,
				);
				return;
			}
		}
		this.pendingImportEntryId = entry.id;

		let imported = 0;
		let skipped = 0;
		let failures: ImportObjectFailure[] = [];
		let storageFailure: string | null = null;
		let lastFailedCount = 0;
		if (intent.mode === "merge") {
			const result = await importPreparedLibraryPackageBestEffort(
				library,
				intent.snapshot,
				intent.resolutions,
				{
					selectedKeys: intent.selectedKeys,
					categoryDestinations: intent.categoryDestinations,
					onCommit: async (progress: ImportProgress) => {
						journal.updateProgress(entry.id, progress);
						journal.updateRecord(entry.id, {
							key: progress.lastRecordKey,
							status: "committed",
						});
						return session.afterMutation();
					},
					onFailure: async (progress: ImportProgress) => {
						journal.updateProgress(entry.id, progress);
						const status = progress.failed > lastFailedCount ? "failed" : "skipped";
						lastFailedCount = progress.failed;
						journal.updateRecord(entry.id, {
							key: progress.lastRecordKey,
							status,
						});
						return session.persist();
					},
					onRollback: async (progress: ImportProgress) => {
						journal.updateProgress(entry.id, progress);
						journal.updateRecord(entry.id, {
							key: progress.lastRecordKey,
							status: "failed",
						});
						return session.afterMutation();
					},
				},
			);
			imported = result.imported;
			skipped = result.skipped;
			failures = [...result.failed];
			storageFailure = result.storageFailure;
		} else {
			const result = importPreparedLibraryPackage(
				library,
				intent.snapshot,
				"replace",
				intent.resolutions,
			);
			if (result.ok) {
				imported = result.imported ?? 0;
				skipped = result.skipped ?? 0;
				const saved = await session.afterMutation();
				if (!saved.ok) {
					const rollback = restoreBackup(library, recoveryPoint, "replace");
					const rollbackSaved = await session.afterMutation();
					storageFailure = rollback.ok
						? `Replace import save failed; rollback ${rollbackSaved.ok ? "saved" : "could not be saved"}: ${saved.message}`
						: `Replace import and rollback failed: ${rollback.message}`;
				}
			} else {
				storageFailure = `${result.code}: ${result.message}`;
			}
		}

		if (storageFailure) {
			const rollback = restoreBackup(library, recoveryPoint, "replace");
			const rollbackSaved = rollback.ok ? await session.afterMutation() : null;
			if (!rollback.ok || !rollbackSaved?.ok) {
				this.libraryLoadOk = false;
				new Notice(
					`Resume attempt could not be safely rolled back: ${rollback.ok ? rollbackSaved?.message : rollback.message}. Stage 7 actions are disabled.`,
				);
				return;
			}
			journal.complete(
				entry.id,
				"rolled_back",
				`Resume attempt rolled back: ${storageFailure}`,
			);
			const rollbackJournalSaved = await session.persist();
			if (!rollbackJournalSaved.ok) {
				this.libraryLoadOk = false;
				new Notice(
					`The library was restored, but the recovery journal could not be saved: ${rollbackJournalSaved.message}. Stage 7 actions are disabled.`,
				);
				return;
			}
			this.pendingImportIntent = intent;
			this.pendingImportEntryId = entry.id;
			new Notice(
				"The import was rolled back safely. Fix the storage problem, then run Resume interrupted import again.",
			);
			return;
		}

		const detail = `imported=${imported}; skipped=${skipped}; failed=${failures.length}`;
		journal.complete(
			entry.id,
			storageFailure || failures.length > 0 ? "failed" : "committed",
			detail,
		);
		const finalized = await session.persist();
		if (!finalized.ok) {
			this.libraryLoadOk = false;
			new Notice(
				`Import finished in memory, but its journal could not be finalized: ${finalized.message}. Stage 7 actions are disabled.`,
			);
			return;
		}

		session.setRecoveryPoint(null);
		const cleared = await session.persist();
		if (!cleared.ok) {
			session.setRecoveryPoint(recoveryPoint);
			this.libraryLoadOk = false;
			new Notice(
				`Import finished, but its recovery point could not be cleared: ${cleared.message}. Stage 7 actions are disabled.`,
			);
			return;
		}
		this.pendingImportIntent = null;
		this.pendingImportEntryId = null;
		try {
			await this.packageFileIO.showImportReport({
				imported,
				skipped,
				failed: failures,
				diagnostics: [],
				nestedArchives: [],
			});
		} catch {
			new Notice("Import resumed and saved, but its report could not be displayed.");
			return;
		}
		new Notice(
			storageFailure || failures.length > 0
				? `Import resumed with issues: ${imported} imported, ${skipped} skipped, ${failures.length} failed.`
				: `Import resumed: ${imported} imported, ${skipped} skipped.`,
		);
	}

	/**
	 * Obsidian invokes this when plugin data is changed by Sync or another
	 * external writer. Keep the current view read-only until the plugin is
	 * reloaded and the newer generation has been loaded.
	 */
	override onExternalSettingsChange(): void {
		if (!this.libraryLoadOk) return;
		this.librarySession?.markUnhealthy(
			"Plugin data changed externally. Reload the plugin before editing.",
		);
		new Notice(
			"ESDS data changed outside Obsidian. Reload the plugin before editing to avoid overwriting newer changes.",
		);
	}

	private async activateMainView(): Promise<void> {
		const { workspace } = this.app;
		try {
			const existing = workspace.getLeavesOfType(ESDS_VIEW_TYPE);
			const leaf = existing[0] ?? workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
			await leaf.setViewState({ type: ESDS_VIEW_TYPE, active: true });
			await workspace.revealLeaf(leaf);
			workspace.setActiveLeaf(leaf, { focus: true });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`2ESDS: не удалось открыть библиотеку. ${message}`);
		}
	}
}
