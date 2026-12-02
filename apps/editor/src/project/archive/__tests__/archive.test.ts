import { describe, expect, mock, test } from "bun:test";
import { buildDefaultMaskInstance } from "@/masks";
import type { VideoElement } from "@/timeline";
import {
	setupEditor,
	videoClip,
	audioClip,
	textClip,
	t,
} from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import {
	ARCHIVE_CHUNK_BYTES,
	createProjectArchive,
	readProjectArchive,
} from "../archive";
import { restoreProjectArchive } from "../restore";
import type { ArchiveManifest } from "../schema";

function fixture() {
	const editor = setupEditor({
		main: [videoClip({ id: "video", start: 0, duration: 2, sourceIn: 1 })],
		audio: [[audioClip({ id: "audio", start: 0, duration: 2 })]],
		text: [
			[
				textClip({
					id: "caption",
					start: 0,
					duration: 2,
					content: "한국어 백업",
				}),
			],
		],
	});
	const project = editor.project.getActive();
	const assets: MediaAsset[] = [
		{
			id: "media-video",
			name: "영상.webm",
			type: "video",
			width: 320,
			height: 240,
			fps: 25,
			hasAudio: false,
			duration: 4,
			file: new File([new Uint8Array([0, 1, 2, 255])], "영상.webm", {
				type: "video/webm",
				lastModified: 42,
			}),
		},
		{
			id: "media-audio",
			name: "음악.wav",
			type: "audio",
			duration: 2,
			file: new File(["audio bytes"], "음악.wav", {
				type: "audio/wav",
				lastModified: 43,
			}),
		},
	];
	return { project, assets, editor };
}

async function rewrite({
	archive,
	mutate,
}: {
	archive: Blob;
	mutate: (manifest: ArchiveManifest) => void;
}) {
	const header = new Uint8Array(await archive.slice(0, 44).arrayBuffer());
	const length = new DataView(header.buffer).getUint32(8, true);
	const manifest = JSON.parse(
		await archive.slice(44, 44 + length).text(),
	) as ArchiveManifest;
	mutate(manifest);
	const json = new Blob([JSON.stringify(manifest)]);
	new DataView(header.buffer).setUint32(8, json.size, true);
	header.set(
		new Uint8Array(
			await crypto.subtle.digest("SHA-256", await json.arrayBuffer()),
		),
		12,
	);
	return new Blob([header, json, archive.slice(44 + length)]);
}

function storage() {
	return {
		canStoreFile: mock(async () => ({
			canStore: true,
			reason: "enough-space" as const,
			availableBytes: 1e9,
		})),
		saveMediaAsset: mock(async (_args: unknown) => {}),
		saveProject: mock(async (_args: unknown) => {}),
		deleteProjectMedia: mock(async (_args: unknown) => {}),
		deleteProject: mock(async (_args: unknown) => {}),
	};
}

describe("project archives", () => {
	test("round trip preserves edits, Korean text, dates and every media byte", async () => {
		const { project, assets } = fixture();
		project.scenes[0].bookmarks = [{ time: t(1), note: "메모" }];
		const video = project.scenes[0].tracks.main.elements[0] as VideoElement;
		// Audio fades (T3.7) are project data and must survive a backup.
		video.fadeIn = t(0.5);
		// Transitions (T4.4) too.
		video.transitionIn = { type: "crossfade", duration: t(0.5) };
		const [audio] = project.scenes[0].tracks.audio[0].elements;
		if (audio.type === "audio") audio.fadeOut = t(1);
		video.animations = {
			bindings: {
				opacity: {
					path: "opacity",
					kind: "number",
					components: [{ key: "value", channelId: "channel" }],
				},
			},
			channels: {
				channel: {
					kind: "scalar",
					keys: [
						{
							id: "key",
							time: t(0),
							value: 0.5,
							segmentToNext: "linear",
							tangentMode: "auto",
							leftHandle: { dt: t(-0.1), dv: 0 },
						},
					],
				},
			},
		};
		const archive = await createProjectArchive({
			project,
			mediaAssets: assets,
		});
		const result = await readProjectArchive({ file: archive });
		expect(result.project).toEqual(project);
		for (let index = 0; index < assets.length; index++) {
			expect(await result.mediaAssets[index].file.arrayBuffer()).toEqual(
				await assets[index].file.arrayBuffer(),
			);
			expect(result.mediaAssets[index].file.type).toBe(assets[index].file.type);
			expect(result.mediaAssets[index].file.lastModified).toBe(
				assets[index].file.lastModified,
			);
		}
		expect(result.mediaAssets[0].fps).toBe(25);
		expect(result.mediaAssets[0].hasAudio).toBe(false);
	});

	test("preserves every built-in mask, effects, image assets and graphic tracks", async () => {
		const { project, assets } = fixture();
		const video = project.scenes[0].tracks.main.elements[0] as VideoElement;
		video.masks = [
			"split",
			"cinematic-bars",
			"rectangle",
			"ellipse",
			"heart",
			"diamond",
			"star",
			"text",
			"custom",
		].map((maskType) =>
			buildDefaultMaskInstance({
				maskType: maskType as import("@/masks/types").MaskType,
			}),
		);
		video.effects = [
			{
				id: "blur",
				type: "gaussian-blur",
				params: { radius: 4 },
				enabled: true,
			},
		];
		project.scenes[0].tracks.main.elements.push({
			...video,
			id: "image",
			type: "image",
			mediaId: "media-image",
		});
		assets.push({
			id: "media-image",
			name: "image.png",
			type: "image",
			file: new File(["image bytes"], "image.png", { type: "image/png" }),
		});
		const { mediaId: _mediaId, ...graphicBase } = video;
		project.scenes[0].tracks.overlay.push({
			id: "graphic-track",
			name: "Graphics",
			type: "graphic",
			hidden: false,
			elements: [
				{
					...graphicBase,
					id: "graphic",
					type: "graphic",
					definitionId: "rectangle",
					params: { fill: "#ffffff" },
				},
			],
		});
		expect(
			(
				await readProjectArchive({
					file: await createProjectArchive({ project, mediaAssets: assets }),
				})
			).project,
		).toEqual(project);
	});

	test("reports failed cleanup instead of hiding a partially failed restore", async () => {
		const { project, assets } = fixture();
		const target = storage();
		target.saveMediaAsset.mockImplementation(async () => {
			throw new Error("quota exceeded");
		});
		target.deleteProjectMedia.mockImplementation(async () => {
			throw new Error("cleanup failed");
		});
		await expect(
			restoreProjectArchive({
				file: await createProjectArchive({ project, mediaAssets: assets }),
				storage: target,
			}),
		).rejects.toMatchObject({ code: "RESTORE_FAILED" });
	});

	test("takes the project snapshot before asynchronous hashing", async () => {
		const { project, assets } = fixture();
		const pending = createProjectArchive({ project, mediaAssets: assets });
		project.scenes[0].name = "changed during export";
		expect(
			(await readProjectArchive({ file: await pending })).project.scenes[0]
				.name,
		).toBe("Main scene");
	});

	test("hashes across chunk boundaries without reading the entire file", async () => {
		const { project, assets } = fixture();
		assets[0].file = new File(
			[new Uint8Array(ARCHIVE_CHUNK_BYTES + 3)],
			"large.webm",
		);
		assets[0].file.arrayBuffer = () => {
			throw new Error("whole-file read");
		};
		const archive = await createProjectArchive({
			project,
			mediaAssets: assets,
		});
		expect(
			(await readProjectArchive({ file: archive })).mediaAssets[0].file.size,
		).toBe(ARCHIVE_CHUNK_BYTES + 3);
	});

	test("rejects missing media instead of creating a partial backup", async () => {
		const { project } = fixture();
		await expect(
			createProjectArchive({ project, mediaAssets: [] }),
		).rejects.toMatchObject({ code: "MISSING_MEDIA" });
	});

	test("rejects remote library audio rather than relying on a URL", async () => {
		const { project, assets } = fixture();
		project.scenes[0].tracks.audio[0].elements = [
			{
				...audioClip({ id: "remote", start: 0, duration: 2 }),
				sourceType: "library",
				sourceUrl: "https://example.invalid/audio.wav",
			},
		];
		await expect(
			createProjectArchive({ project, mediaAssets: assets }),
		).rejects.toMatchObject({ code: "EXTERNAL_ASSET" });
	});

	for (const corruption of [
		"header",
		"manifest",
		"media",
		"truncated",
		"trailing",
	] as const) {
		test(`rejects ${corruption} corruption before any storage write`, async () => {
			const { project, assets } = fixture();
			const bytes = new Uint8Array(
				await (
					await createProjectArchive({ project, mediaAssets: assets })
				).arrayBuffer(),
			);
			const index =
				corruption === "header"
					? 0
					: corruption === "manifest"
						? 50
						: bytes.length - 1;
			bytes[index] ^= 1;
			const file =
				corruption === "truncated"
					? new Blob([bytes.slice(0, -1)])
					: corruption === "trailing"
						? new Blob([bytes, "extra"])
						: new Blob([bytes]);
			const target = storage();
			await expect(
				restoreProjectArchive({ file, storage: target }),
			).rejects.toMatchObject({ code: "INVALID_ARCHIVE" });
			expect(target.saveMediaAsset).not.toHaveBeenCalled();
			expect(target.saveProject).not.toHaveBeenCalled();
		});
	}

	for (const invalid of [
		"scene",
		"duplicate",
		"path",
		"canvas",
		"reference",
		"version",
	] as const) {
		test(`rejects invalid ${invalid} in a correctly hashed manifest`, async () => {
			const { project, assets } = fixture();
			const archive = await createProjectArchive({
				project,
				mediaAssets: assets,
			});
			const file = await rewrite({
				archive,
				mutate: (manifest) => {
					if (invalid === "scene") manifest.project.currentSceneId = "missing";
					if (invalid === "duplicate")
						manifest.assets[1].id = manifest.assets[0].id;
					if (invalid === "path") manifest.assets[0].id = "../outside";
					if (invalid === "canvas")
						manifest.project.settings.canvasSize.width = 0;
					if (invalid === "reference") manifest.assets[0].id = "unknown";
					if (invalid === "version")
						Object.assign(manifest.project, { version: 999 });
				},
			});
			await expect(readProjectArchive({ file })).rejects.toBeInstanceOf(Error);
		});
	}

	test("restore writes media before publishing a new project with isolated identity", async () => {
		const { project, assets } = fixture();
		const file = await createProjectArchive({ project, mediaAssets: assets });
		const target = storage();
		const order: string[] = [];
		target.saveMediaAsset.mockImplementation(async () => {
			order.push("media");
		});
		target.saveProject.mockImplementation(async () => {
			order.push("project");
		});
		const restored = await restoreProjectArchive({ file, storage: target });
		expect(restored.metadata.id).not.toBe(project.metadata.id);
		expect(restored.scenes).toEqual(project.scenes);
		expect(order).toEqual(["media", "media", "project"]);
		expect(target.deleteProject).not.toHaveBeenCalled();
	});

	for (const stage of ["media", "project"] as const) {
		test(`rolls back a ${stage} storage failure without deleting the source project`, async () => {
			const { project, assets } = fixture();
			const file = await createProjectArchive({ project, mediaAssets: assets });
			const target = storage();
			const failure = new Error("storage failed");
			if (stage === "media")
				target.saveMediaAsset.mockImplementation(async () => {
					throw failure;
				});
			else
				target.saveProject.mockImplementation(async () => {
					throw failure;
				});
			await expect(
				restoreProjectArchive({ file, storage: target }),
			).rejects.toBe(failure);
			expect(target.deleteProjectMedia).toHaveBeenCalledTimes(1);
			expect(target.deleteProject).toHaveBeenCalledTimes(1);
			expect(target.deleteProject.mock.calls[0][0]).not.toEqual({
				id: project.metadata.id,
			});
		});
	}

	test("insufficient quota does not write or delete anything", async () => {
		const { project, assets } = fixture();
		const target = storage();
		target.canStoreFile.mockImplementation(async () => ({
			canStore: false,
			reason: "enough-space",
			availableBytes: 0,
		}));
		await expect(
			restoreProjectArchive({
				file: await createProjectArchive({ project, mediaAssets: assets }),
				storage: target,
			}),
		).rejects.toMatchObject({ code: "STORAGE_FULL" });
		expect(target.saveMediaAsset).not.toHaveBeenCalled();
		expect(target.deleteProject).not.toHaveBeenCalled();
	});
});
