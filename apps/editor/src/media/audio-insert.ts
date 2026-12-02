import { BatchCommand } from "@/commands/batch-command";
import { AddMediaAssetCommand } from "@/commands/media/add-media-asset";
import { InsertElementCommand } from "@/commands/timeline/element/insert-element";
import type { EditorCore } from "@/core";
import type { CreateUploadAudioElement } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { type MediaTime, mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import type { MediaAsset } from "./types";

/**
 * One undoable command that adds a generated audio file to the media
 * library (or reuses `reuseAssetId`) and puts it on the timeline as an
 * ordinary imported-audio clip. Used by built-in sound effects (T4.6) and
 * TTS narration (T4.7).
 */
export function buildAudioFileInsertCommand({
	editor,
	file,
	duration,
	clipName,
	start,
	trackId,
	volumeDb,
	reuseAssetId,
}: {
	editor: EditorCore;
	file: File;
	/** Seconds. */
	duration: number;
	clipName: string;
	start: MediaTime;
	trackId?: string;
	volumeDb?: number;
	reuseAssetId?: string;
}): { command: BatchCommand; insert: InsertElementCommand } | null {
	const project = editor.project.getActiveOrNull();
	if (!project) return null;
	const commands = [];
	let mediaId = reuseAssetId;
	if (!mediaId) {
		const asset: Omit<MediaAsset, "id"> = {
			name: file.name,
			type: "audio",
			file,
			duration,
			...(typeof URL.createObjectURL === "function"
				? { url: URL.createObjectURL(file) }
				: {}),
		};
		const add = new AddMediaAssetCommand(project.metadata.id, asset);
		mediaId = add.getAssetId();
		commands.push(add);
	}
	const length = mediaTimeFromSeconds({ seconds: duration });
	const element: CreateUploadAudioElement = {
		type: "audio",
		sourceType: "upload",
		mediaId,
		name: clipName,
		startTime: start,
		duration: length,
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		sourceDuration: length,
		volume: volumeDb ?? DEFAULTS.element.volume,
		muted: false,
	};
	const insert = new InsertElementCommand({
		element,
		placement: trackId
			? { mode: "explicit", trackId }
			: { mode: "auto", trackType: "audio" },
	});
	commands.push(insert);
	return { command: new BatchCommand(commands), insert };
}
