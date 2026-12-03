import type { EditorCore } from "@/core";

/** What the header shows about autosave (T6.4). */
export type SaveStatus =
	| { state: "saved"; savedAt: number | null }
	| { state: "pending" }
	| { state: "saving" }
	| { state: "error"; message: string; attempts: number; retryInMs: number };

/** Unsaved changes that were still pending when a session ended. */
export type UnsavedMarker = { projectId: string; since: number };

type SaveManagerOptions = {
	debounceMs?: number;
	/** Waits before retrying a failed save; the last one repeats. */
	retryDelaysMs?: number[];
	storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
	now?: () => number;
};

const MARKER_PREFIX = "opencut-unsaved:";
const markerKey = (projectId: string) => `${MARKER_PREFIX}${projectId}`;

/**
 * Debounced autosave of the active project (IndexedDB). T6.4 (D-045):
 * failures keep the changes dirty and retry with backoff, the status is
 * observable, and a small localStorage marker records "changes not saved
 * yet" so the next session can tell that the last one ended before saving.
 */
export class SaveManager {
	private debounceMs: number;
	private retryDelaysMs: number[];
	private isPaused = false;
	private isSaving = false;
	private hasPendingSave = false;
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private unsubscribeHandlers: Array<() => void> = [];
	private failures = 0;
	private status: SaveStatus = { state: "saved", savedAt: null };
	private listeners = new Set<() => void>();
	private markedProjectId: string | null = null;

	constructor(
		private editor: EditorCore,
		private readonly options: SaveManagerOptions = {},
	) {
		this.debounceMs = options.debounceMs ?? 800;
		this.retryDelaysMs = options.retryDelaysMs ?? [
			2_000, 5_000, 15_000, 30_000,
		];
	}

	private storage() {
		if (this.options.storage !== undefined) return this.options.storage;
		return typeof localStorage === "undefined" ? null : localStorage;
	}

	private now() {
		return this.options.now?.() ?? Date.now();
	}

	start(): void {
		if (this.unsubscribeHandlers.length > 0) return;

		this.unsubscribeHandlers = [
			this.editor.scenes.subscribe(() => {
				this.markDirty();
			}),
			this.editor.timeline.subscribe(() => {
				this.markDirty();
			}),
		];
	}

	stop(): void {
		for (const unsubscribe of this.unsubscribeHandlers) {
			unsubscribe();
		}
		this.unsubscribeHandlers = [];
		this.clearTimer();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getStatus = (): SaveStatus => this.status;

	private setStatus(status: SaveStatus) {
		this.status = status;
		for (const listener of this.listeners) listener();
	}

	pause(): void {
		this.isPaused = true;
	}

	resume(): void {
		this.isPaused = false;
		if (this.hasPendingSave) {
			this.queueSave();
		}
	}

	markDirty({ force = false }: { force?: boolean } = {}): void {
		if (this.isPaused && !force) return;
		this.hasPendingSave = true;
		this.writeMarker();
		if (this.status.state !== "error" && this.status.state !== "saving")
			this.setStatus({ state: "pending" });
		this.queueSave();
	}

	async flush(): Promise<void> {
		this.hasPendingSave = true;
		await this.saveNow();
	}

	/** Saves now only if something is waiting (tab hidden / closing). */
	async flushPending(): Promise<void> {
		if (!this.hasPendingSave) return;
		await this.saveNow();
	}

	/** Retry a failed save right away (the header button). */
	async retryNow(): Promise<void> {
		await this.flush();
	}

	getIsDirty(): boolean {
		return this.hasPendingSave || this.isSaving;
	}

	/**
	 * Reads and clears the marker a previous session left for this project.
	 * Returns null when the last session saved everything.
	 */
	takeUnsavedMarker({
		projectId,
	}: {
		projectId: string;
	}): UnsavedMarker | null {
		if (this.markedProjectId === projectId) return null;
		const storage = this.storage();
		const raw = storage?.getItem(markerKey(projectId));
		if (!raw) return null;
		storage?.removeItem(markerKey(projectId));
		const since = Number(JSON.parse(raw)?.since);
		return Number.isFinite(since) ? { projectId, since } : null;
	}

	private activeProjectId(): string | null {
		return this.editor.project.getActiveOrNull()?.metadata.id ?? null;
	}

	private writeMarker() {
		const projectId = this.activeProjectId();
		if (!projectId || this.markedProjectId === projectId) return;
		try {
			this.storage()?.setItem(
				markerKey(projectId),
				JSON.stringify({ since: this.now() }),
			);
			this.markedProjectId = projectId;
		} catch {
			// localStorage full or blocked: recovery notice is best effort.
		}
	}

	private clearMarker() {
		if (!this.markedProjectId) return;
		this.storage()?.removeItem(markerKey(this.markedProjectId));
		this.markedProjectId = null;
	}

	private queueSave(delayMs = this.debounceMs): void {
		if (this.isSaving) return;
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
		}
		this.saveTimer = setTimeout(() => {
			void this.saveNow();
		}, delayMs);
	}

	private async saveNow(): Promise<void> {
		if (this.isSaving) return;
		if (!this.hasPendingSave) return;

		const activeProject = this.editor.project.getActiveOrNull();
		if (!activeProject) return;
		if (this.editor.project.getIsLoading()) return;
		if (this.editor.project.getMigrationState().isMigrating) return;

		this.isSaving = true;
		this.hasPendingSave = false;
		this.clearTimer();
		this.setStatus({ state: "saving" });

		let failed: unknown = null;
		try {
			await this.editor.project.saveCurrentProject({ throwOnError: true });
		} catch (error) {
			failed = error;
		} finally {
			this.isSaving = false;
		}

		if (failed) {
			// Keep the changes dirty and try again later.
			this.hasPendingSave = true;
			this.failures += 1;
			const retryInMs =
				this.retryDelaysMs[
					Math.min(this.failures - 1, this.retryDelaysMs.length - 1)
				];
			this.setStatus({
				state: "error",
				message: failed instanceof Error ? failed.message : String(failed),
				attempts: this.failures,
				retryInMs,
			});
			this.queueSave(retryInMs);
			return;
		}

		this.failures = 0;
		if (this.hasPendingSave) {
			this.setStatus({ state: "pending" });
			this.queueSave();
			return;
		}
		this.clearMarker();
		this.setStatus({ state: "saved", savedAt: this.now() });
	}

	private clearTimer(): void {
		if (!this.saveTimer) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = null;
	}
}
