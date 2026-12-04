import type { TimelineElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { transformProjectV28ToV29 } from "@/services/storage/migrations/transformers/v28-to-v29";
import { manifestSchema, type ArchiveManifest } from "./schema";

const MAGIC = "OCUTBKP1";
const HEADER_SIZE = 44;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
export const ARCHIVE_CHUNK_BYTES = 4 * 1024 * 1024;

export class ProjectArchiveError extends Error {
	constructor(
		public readonly code:
			| "INVALID_ARCHIVE"
			| "UNSUPPORTED_VERSION"
			| "MISSING_MEDIA"
			| "EXTERNAL_ASSET"
			| "STORAGE_FULL"
			| "RESTORE_FAILED",
	) {
		super(code);
		this.name = "ProjectArchiveError";
	}
}

async function digest({
	blob,
}: {
	blob: Blob;
}): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(
		await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
	);
}
async function chunkHashes({ blob }: { blob: Blob }): Promise<string[]> {
	const hashes: string[] = [];
	for (let offset = 0; offset < blob.size; offset += ARCHIVE_CHUNK_BYTES) {
		const hash = await digest({
			blob: blob.slice(offset, offset + ARCHIVE_CHUNK_BYTES),
		});
		hashes.push(
			Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join(""),
		);
	}
	return hashes;
}

function validateReferences({ manifest }: { manifest: ArchiveManifest }) {
	const assets = new Map(manifest.assets.map((asset) => [asset.id, asset]));
	if (assets.size !== manifest.assets.length)
		throw new ProjectArchiveError("INVALID_ARCHIVE");
	for (const analysis of manifest.project.analyses ?? [])
		if (!assets.has(analysis.mediaId))
			throw new ProjectArchiveError("MISSING_MEDIA");
	const scenes = manifest.project.scenes;
	if (
		new Set(scenes.map((scene) => scene.id)).size !== scenes.length ||
		!scenes.some((scene) => scene.id === manifest.project.currentSceneId) ||
		scenes.filter((scene) => scene.isMain).length !== 1
	)
		throw new ProjectArchiveError("INVALID_ARCHIVE");
	for (const scene of scenes) {
		const tracks = [
			scene.tracks.main,
			...scene.tracks.overlay,
			...scene.tracks.audio,
		];
		const elements = tracks.flatMap<TimelineElement>((track) => track.elements);
		if (
			new Set(tracks.map((track) => track.id)).size !== tracks.length ||
			new Set(elements.map((element) => element.id)).size !== elements.length
		)
			throw new ProjectArchiveError("INVALID_ARCHIVE");
		for (const element of elements) {
			if (element.type === "sticker")
				throw new ProjectArchiveError("EXTERNAL_ASSET");
			if ("mediaId" in element) {
				const asset = assets.get(element.mediaId);
				if (!asset || asset.type !== element.type)
					throw new ProjectArchiveError("MISSING_MEDIA");
			}
		}
	}
}

/** A portable snapshot: JSON manifest + original file bytes, without base64 copies. */
export async function createProjectArchive({
	project,
	mediaAssets,
}: {
	project: TProject;
	mediaAssets: MediaAsset[];
}): Promise<Blob> {
	const snapshot = JSON.parse(JSON.stringify(project));
	// Analyses of media no longer in the project are not part of the backup.
	if (project.analyses)
		snapshot.analyses = project.analyses.filter((analysis) =>
			mediaAssets.some((asset) => asset.id === analysis.mediaId),
		);
	// Library audio is a remote URL, not an imported local file. Never silently
	// produce a backup that depends on that URL still working at restore time.
	for (const scene of project.scenes) {
		if (
			scene.tracks.audio.some((track) =>
				track.elements.some((element) => element.sourceType === "library"),
			)
		)
			throw new ProjectArchiveError("EXTERNAL_ASSET");
	}
	const assets = [];
	for (const asset of mediaAssets) {
		assets.push({
			id: asset.id,
			name: asset.name,
			type: asset.type,
			size: asset.file.size,
			lastModified: asset.file.lastModified,
			mimeType: asset.file.type,
			width: asset.width,
			height: asset.height,
			duration: asset.duration,
			fps: asset.fps,
			hasAudio: asset.hasAudio,
			ephemeral: asset.ephemeral,
			thumbnailUrl: asset.thumbnailUrl?.startsWith("data:image/")
				? asset.thumbnailUrl
				: undefined,
			chunks: await chunkHashes({ blob: asset.file }),
		});
	}
	const manifest = manifestSchema.parse({
		format: "opencut-project",
		version: 1,
		project: snapshot,
		assets,
	});
	validateReferences({ manifest });
	const json = new Blob([JSON.stringify(manifest)]);
	if (json.size > MAX_MANIFEST_BYTES)
		throw new ProjectArchiveError("INVALID_ARCHIVE");
	const header = new Uint8Array(HEADER_SIZE);
	header.set(new TextEncoder().encode(MAGIC));
	new DataView(header.buffer).setUint32(8, json.size, true);
	header.set(await digest({ blob: json }), 12);
	return new Blob([header, json, ...mediaAssets.map((asset) => asset.file)], {
		type: "application/octet-stream",
	});
}

/** Validate structure, references and every byte before writing any storage. */
export async function readProjectArchive({
	file,
}: {
	file: Blob;
}): Promise<{ project: TProject; mediaAssets: MediaAsset[] }> {
	try {
		const header = new Uint8Array(
			await file.slice(0, HEADER_SIZE).arrayBuffer(),
		);
		if (
			header.length !== HEADER_SIZE ||
			new TextDecoder().decode(header.slice(0, 8)) !== MAGIC
		)
			throw new ProjectArchiveError("INVALID_ARCHIVE");
		const length = new DataView(header.buffer).getUint32(8, true);
		if (
			length > MAX_MANIFEST_BYTES ||
			length === 0 ||
			HEADER_SIZE + length > file.size
		)
			throw new ProjectArchiveError("INVALID_ARCHIVE");
		const json = file.slice(HEADER_SIZE, HEADER_SIZE + length);
		const hash = await digest({ blob: json });
		if (!hash.every((value, index) => value === header[index + 12]))
			throw new ProjectArchiveError("INVALID_ARCHIVE");
		const raw = JSON.parse(await json.text());
		// v28 backups (before saved analyses) are upgraded in place.
		if (raw?.version === 1 && raw?.project?.version === 28)
			raw.project = transformProjectV28ToV29({ project: raw.project }).project;
		if (raw?.version !== 1 || raw?.project?.version !== CURRENT_PROJECT_VERSION)
			throw new ProjectArchiveError("UNSUPPORTED_VERSION");
		const manifest = manifestSchema.parse(raw);
		validateReferences({ manifest });
		const expectedSize = manifest.assets.reduce(
			(size, asset) => size + asset.size,
			HEADER_SIZE + length,
		);
		if (!Number.isSafeInteger(expectedSize) || expectedSize !== file.size)
			throw new ProjectArchiveError("INVALID_ARCHIVE");
		let offset = HEADER_SIZE + length;
		const mediaAssets: MediaAsset[] = [];
		for (const asset of manifest.assets) {
			const blob = file.slice(offset, offset + asset.size);
			offset += asset.size;
			const hashes = await chunkHashes({ blob });
			if (
				hashes.length !== asset.chunks.length ||
				hashes.some((value, index) => value !== asset.chunks[index])
			)
				throw new ProjectArchiveError("INVALID_ARCHIVE");
			const {
				chunks: _chunks,
				mimeType,
				size: _size,
				lastModified,
				...metadata
			} = asset;
			mediaAssets.push({
				...metadata,
				file: new File([blob], asset.name, { type: mimeType, lastModified }),
			});
		}
		const { project } = manifest;
		return {
			project: {
				...project,
				metadata: {
					...project.metadata,
					createdAt: new Date(project.metadata.createdAt),
					updatedAt: new Date(project.metadata.updatedAt),
				},
				scenes: project.scenes.map((scene) => ({
					...scene,
					createdAt: new Date(scene.createdAt),
					updatedAt: new Date(scene.updatedAt),
				})),
			},
			mediaAssets,
		};
	} catch (error) {
		if (error instanceof ProjectArchiveError) throw error;
		throw new ProjectArchiveError("INVALID_ARCHIVE");
	}
}
