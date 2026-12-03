import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import {
	ProxyManager,
	type ProxyStore,
	readyProxyKey,
} from "@/media/proxy/proxy-manager";
import { proxySize, wantsAutoProxy } from "@/media/proxy/proxy-size";
import { buildScene, proxyMediaKey } from "@/services/renderer/scene-builder";
import type { SceneTracks, VideoElement } from "@/timeline";
import { mediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import type { VideoNode } from "@/services/renderer/nodes/video-node";

describe("proxySize", () => {
	test("scales the short side to 720 and keeps even sizes", () => {
		expect(proxySize({ width: 3840, height: 2160 })).toEqual({
			width: 1280,
			height: 720,
		});
		expect(proxySize({ width: 2160, height: 3840 })).toEqual({
			width: 720,
			height: 1280,
		});
		expect(proxySize({ width: 2000, height: 700 })).toBeNull();
		expect(proxySize({ width: 2560, height: 1081 })).toEqual({
			width: 1706,
			height: 720,
		});
	});

	test("no proxy for 720p or smaller", () => {
		expect(proxySize({ width: 1280, height: 720 })).toBeNull();
		expect(proxySize({ width: 0, height: 0 })).toBeNull();
	});

	test("only videos above 1080p get one automatically", () => {
		expect(wantsAutoProxy({ type: "video", width: 1920, height: 1080 })).toBe(
			false,
		);
		expect(wantsAutoProxy({ type: "video", width: 2560, height: 1440 })).toBe(
			true,
		);
		expect(wantsAutoProxy({ type: "image", width: 4000, height: 3000 })).toBe(
			false,
		);
	});
});

function asset(overrides: Partial<MediaAsset> = {}): MediaAsset {
	return {
		id: "m1",
		name: "big.mp4",
		type: "video",
		width: 3840,
		height: 2160,
		file: new File(["original"], "big.mp4"),
		url: "blob:original",
		...overrides,
	} as MediaAsset;
}

function memoryStore(initial: Record<string, File> = {}) {
	const files = new Map(Object.entries(initial));
	const store: ProxyStore = {
		get: async (key) => files.get(key) ?? null,
		set: async (key, file) => void files.set(key, file),
		remove: async (key) => void files.delete(key),
		list: async () => [...files.keys()],
	};
	return { files, store };
}

function setup({
	assets = [asset()],
	generate,
	stored = {},
}: {
	assets?: MediaAsset[];
	generate?: ConstructorParameters<typeof ProxyManager>[0]["generate"];
	stored?: Record<string, File>;
} = {}) {
	const editor = {
		media: { getAssets: () => assets },
		project: { getActiveOrNull: () => ({ metadata: { id: "p1" } }) },
	} as unknown as EditorCore;
	const { files, store } = memoryStore(stored);
	const values = new Map<string, string>();
	const manager = new ProxyManager({
		editor,
		createStore: () => store,
		generate:
			generate ??
			(async ({ onProgress }) => {
				onProgress?.(0.5);
				return new File(["proxy"], "big.proxy.webm");
			}),
		storage: {
			getItem: (key) => values.get(key) ?? null,
			setItem: (key, value) => void values.set(key, value),
		},
	});
	return { manager, files, values };
}

describe("ProxyManager", () => {
	test("generates, stores and offers the proxy to the preview", async () => {
		const { manager, files } = setup();
		const seen: string[] = [];
		manager.subscribe(() => {
			const state = manager.getState({ mediaId: "m1" });
			if (state) seen.push(state.status);
		});
		manager.request({ mediaId: "m1" });
		await manager.idle();
		expect(seen).toContain("generating");
		expect(manager.getState({ mediaId: "m1" })).toMatchObject({
			status: "ready",
			width: 1280,
			height: 720,
		});
		expect(files.has("m1")).toBe(true);
		expect(manager.previewFiles().get("m1")?.name).toBe("big.proxy.webm");
		expect(readyProxyKey(manager.getSnapshot())).toBe("m1");
	});

	test("original preview source hides proxies and is remembered", async () => {
		const { manager, values } = setup();
		manager.request({ mediaId: "m1" });
		await manager.idle();
		manager.setPreviewSource({ source: "original" });
		expect(manager.previewFiles().size).toBe(0);
		expect(readyProxyKey(manager.getSnapshot())).toBe("");
		expect(values.get("opencut-preview-source")).toBe("original");
	});

	test("failure is reported and can be retried", async () => {
		let fail = true;
		const { manager } = setup({
			generate: async () => {
				if (fail) throw new Error("no encoder");
				return new File(["proxy"], "p.webm");
			},
		});
		manager.request({ mediaId: "m1" });
		await manager.idle();
		expect(manager.getState({ mediaId: "m1" })).toEqual({
			status: "failed",
			error: "no encoder",
		});
		expect(manager.previewFiles().size).toBe(0);
		fail = false;
		manager.request({ mediaId: "m1" });
		await manager.idle();
		expect(manager.getState({ mediaId: "m1" })?.status).toBe("ready");
	});

	test("rejects small videos and non-videos", () => {
		const { manager } = setup({
			assets: [
				asset({ id: "small", width: 1280, height: 720 }),
				asset({ id: "img", type: "image" }),
			],
		});
		expect(() => manager.request({ mediaId: "small" })).toThrow(/720p/);
		expect(() => manager.request({ mediaId: "img" })).toThrow(/videos/);
		expect(() => manager.request({ mediaId: "missing" })).toThrow();
	});

	test("auto request only for videos above 1080p", async () => {
		const { manager } = setup({
			assets: [asset(), asset({ id: "hd", width: 1920, height: 1080 })],
		});
		manager.autoRequest({
			asset: asset({ id: "hd", width: 1920, height: 1080 }),
		});
		manager.autoRequest({ asset: asset() });
		await manager.idle();
		expect(manager.getState({ mediaId: "hd" })).toBeUndefined();
		expect(manager.getState({ mediaId: "m1" })?.status).toBe("ready");
	});

	test("remove cancels a running proxy and deletes the stored file", async () => {
		let aborted = false;
		const { manager, files } = setup({
			generate: ({ signal }) =>
				new Promise((_resolve, reject) => {
					signal?.addEventListener("abort", () => {
						aborted = true;
						reject(new Error("canceled"));
					});
				}),
		});
		manager.request({ mediaId: "m1" });
		await Promise.resolve();
		expect(manager.getState({ mediaId: "m1" })?.status).toBe("generating");
		await manager.remove({ mediaId: "m1" });
		await manager.idle();
		expect(aborted).toBe(true);
		expect(manager.getState({ mediaId: "m1" })).toBeUndefined();
		expect(files.has("m1")).toBe(false);
	});

	test("load restores stored proxies of the project", async () => {
		const { manager } = setup({
			stored: { m1: new File(["proxy"], "p.webm"), gone: new File(["x"], "x") },
		});
		await manager.load({ projectId: "p1" });
		expect(manager.getState({ mediaId: "m1" })?.status).toBe("ready");
		// A proxy whose media no longer exists is ignored.
		expect(manager.getState({ mediaId: "gone" })).toBeUndefined();
	});
});

describe("buildScene with proxies", () => {
	const element: VideoElement = {
		id: "v1",
		type: "video",
		name: "V",
		startTime: ZERO_MEDIA_TIME,
		duration: mediaTime({ ticks: 120000 }),
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		mediaId: "m1",
		transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
		opacity: 1,
	};
	const tracks: SceneTracks = {
		overlay: [],
		main: {
			id: "main",
			type: "video",
			name: "Main",
			muted: false,
			hidden: false,
			elements: [element],
		},
		audio: [],
	};
	const proxyFile = new File(["proxy"], "p.webm");
	const videoParams = (isPreview: boolean) => {
		const root = buildScene({
			tracks,
			mediaAssets: [asset()],
			duration: 120000,
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "blur", blurIntensity: 8 },
			isPreview,
			previewFiles: new Map([["m1", proxyFile]]),
		});
		return root.children.map(
			(node) => (node as VideoNode).params as { mediaId: string; file: File },
		);
	};

	test("preview decodes the proxy under its own cache key", () => {
		for (const params of videoParams(true)) {
			expect(params.file).toBe(proxyFile);
			expect(params.mediaId).toBe(proxyMediaKey("m1"));
		}
	});

	test("export always decodes the original", () => {
		const params = videoParams(false);
		expect(params).toHaveLength(2); // blur background + video
		for (const node of params) {
			expect(node.file.name).toBe("big.mp4");
			expect(node.mediaId).toBe("m1");
		}
	});
});
