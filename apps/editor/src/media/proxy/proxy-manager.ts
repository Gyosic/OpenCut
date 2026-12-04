import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { OPFSAdapter } from "@/services/storage/opfs-adapter";
import { proxyDirectory } from "@/services/storage/service";
import { generateProxy } from "./generate-proxy";
import { proxySize, wantsAutoProxy } from "./proxy-size";

export type ProxyState =
	| { status: "queued" }
	| { status: "generating"; progress: number }
	| { status: "ready"; file: File; width: number; height: number }
	| { status: "failed"; error: string };

export type PreviewSource = "proxy" | "original";

export interface ProxyStore {
	get(key: string): Promise<File | null>;
	set(key: string, file: File): Promise<void>;
	remove(key: string): Promise<void>;
	list(): Promise<string[]>;
}

/** Ids of proxies the preview uses now, as a stable string. */
export function readyProxyKey(snapshot: ProxySnapshot): string {
	if (snapshot.previewSource !== "proxy") return "";
	return [...snapshot.states]
		.filter(([, state]) => state.status === "ready")
		.map(([mediaId]) => mediaId)
		.sort()
		.join(",");
}

const PREVIEW_SOURCE_KEY = "opencut-preview-source";

export type ProxySnapshot = {
	states: ReadonlyMap<string, ProxyState>;
	previewSource: PreviewSource;
};

/**
 * Preview copies of large videos (T6.3, D-044): made one at a time in the
 * background, stored per project in OPFS, used only by the preview when the
 * preview source is "proxy". Export and analysis always read the original.
 */
export class ProxyManager {
	private states = new Map<string, ProxyState>();
	private queue: string[] = [];
	private running: Promise<void> | null = null;
	private abort: AbortController | null = null;
	private projectId: string | null = null;
	private store: ProxyStore | null = null;
	private listeners = new Set<() => void>();
	private snapshot: ProxySnapshot;
	private previewSource: PreviewSource;

	constructor(
		private readonly options: {
			editor: EditorCore;
			createStore?: (args: { projectId: string }) => ProxyStore;
			generate?: typeof generateProxy;
			storage?: Pick<Storage, "getItem" | "setItem"> | null;
		},
	) {
		const stored = this.storage()?.getItem(PREVIEW_SOURCE_KEY);
		this.previewSource = stored === "original" ? "original" : "proxy";
		this.snapshot = { states: new Map(), previewSource: this.previewSource };
	}

	private storage() {
		if (this.options.storage !== undefined) return this.options.storage;
		return typeof localStorage === "undefined" ? null : localStorage;
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getSnapshot = (): ProxySnapshot => this.snapshot;

	private notify() {
		this.snapshot = {
			states: new Map(this.states),
			previewSource: this.previewSource,
		};
		for (const listener of this.listeners) listener();
	}

	getState({ mediaId }: { mediaId: string }): ProxyState | undefined {
		return this.states.get(mediaId);
	}

	setPreviewSource({ source }: { source: PreviewSource }) {
		this.previewSource = source;
		this.storage()?.setItem(PREVIEW_SOURCE_KEY, source);
		this.notify();
	}

	/** Proxy files the preview should use now (empty when showing originals). */
	previewFiles(): Map<string, File> {
		const files = new Map<string, File>();
		if (this.previewSource !== "proxy") return files;
		for (const [mediaId, state] of this.states)
			if (state.status === "ready") files.set(mediaId, state.file);
		return files;
	}

	private asset(mediaId: string): MediaAsset | undefined {
		return this.options.editor.media
			.getAssets()
			.find((asset) => asset.id === mediaId);
	}

	/** Reads the proxies already stored for this project. */
	async load({ projectId }: { projectId: string }) {
		this.reset();
		this.projectId = projectId;
		const store = (this.options.createStore ?? defaultStore)({ projectId });
		this.store = store;
		let keys: string[] = [];
		try {
			keys = await store.list();
		} catch {
			return;
		}
		for (const mediaId of keys) {
			if (this.store !== store) return;
			const file = await store.get(mediaId).catch(() => null);
			const asset = this.asset(mediaId);
			const size =
				asset?.width && asset.height
					? proxySize({ width: asset.width, height: asset.height })
					: null;
			if (file && size)
				this.states.set(mediaId, { status: "ready", file, ...size });
		}
		this.notify();
	}

	/** Starts a proxy for a newly imported video above 1080p. */
	autoRequest({ asset }: { asset: MediaAsset }) {
		if (wantsAutoProxy(asset)) this.request({ mediaId: asset.id });
	}

	request({ mediaId }: { mediaId: string }): void {
		const asset = this.asset(mediaId);
		if (!asset || asset.type !== "video")
			throw new Error("Only imported videos can have a proxy");
		if (!proxySize({ width: asset.width ?? 0, height: asset.height ?? 0 }))
			throw new Error("This video is already 720p or smaller");
		const current = this.states.get(mediaId)?.status;
		if (current === "ready" || current === "queued" || current === "generating")
			return;
		if (!this.store) {
			const projectId =
				this.options.editor.project.getActiveOrNull()?.metadata.id;
			if (!projectId) throw new Error("No project is open");
			this.projectId = projectId;
			this.store = (this.options.createStore ?? defaultStore)({ projectId });
		}
		this.states.set(mediaId, { status: "queued" });
		this.queue.push(mediaId);
		this.notify();
		if (!this.running) this.running = this.drain();
	}

	private async drain() {
		try {
			while (this.queue.length > 0) {
				const mediaId = this.queue.shift() as string;
				await this.build(mediaId);
			}
		} finally {
			this.running = null;
		}
	}

	private async build(mediaId: string) {
		const store = this.store;
		const asset = this.asset(mediaId);
		if (!store || !asset?.width || !asset.height) {
			this.states.delete(mediaId);
			this.notify();
			return;
		}
		const abort = new AbortController();
		this.abort = abort;
		this.states.set(mediaId, { status: "generating", progress: 0 });
		this.notify();
		try {
			const file = await (this.options.generate ?? generateProxy)({
				file: asset.file,
				width: asset.width,
				height: asset.height,
				signal: abort.signal,
				onProgress: (progress) => {
					if (this.states.get(mediaId)?.status !== "generating") return;
					this.states.set(mediaId, { status: "generating", progress });
					this.notify();
				},
			});
			if (abort.signal.aborted || this.store !== store) return;
			await store.set(mediaId, file);
			const size = proxySize({ width: asset.width, height: asset.height });
			if (!size) throw new Error("This video is already 720p or smaller");
			this.states.set(mediaId, { status: "ready", file, ...size });
		} catch (error) {
			if (abort.signal.aborted || this.store !== store) return;
			this.states.set(mediaId, {
				status: "failed",
				error: error instanceof Error ? error.message : String(error),
			});
		} finally {
			if (this.abort === abort) this.abort = null;
			this.notify();
		}
	}

	/** Cancels a queued/running proxy or deletes a finished one. */
	async remove({ mediaId }: { mediaId: string }) {
		this.queue = this.queue.filter((id) => id !== mediaId);
		if (this.states.get(mediaId)?.status === "generating") this.abort?.abort();
		this.states.delete(mediaId);
		this.notify();
		await this.store?.remove(mediaId).catch(() => {});
	}

	/** Waits until nothing is queued or generating (tests, tools). */
	async idle() {
		while (this.running) await this.running;
	}

	reset() {
		this.abort?.abort();
		this.queue = [];
		this.states.clear();
		this.store = null;
		this.projectId = null;
		this.notify();
	}

	get activeProjectId() {
		return this.projectId;
	}
}

function defaultStore({ projectId }: { projectId: string }): ProxyStore {
	return new OPFSAdapter(proxyDirectory({ projectId }));
}

const managers = new WeakMap<EditorCore, ProxyManager>();
export function proxies({ editor }: { editor: EditorCore }): ProxyManager {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new ProxyManager({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
