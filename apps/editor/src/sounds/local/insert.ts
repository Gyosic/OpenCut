import { BatchCommand } from "@/commands/batch-command";
import { AddMediaAssetCommand } from "@/commands/media/add-media-asset";
import { InsertElementCommand } from "@/commands/timeline/element/insert-element";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { CreateUploadAudioElement } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { type MediaTime, mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import {
	encodeWav,
	getLocalSoundEffect,
	type LocalSoundEffect,
	renderLocalSoundEffect,
	SFX_SAMPLE_RATE,
} from "./synth";

/** Media library name of a built-in effect; reused if already imported. */
export const soundEffectAssetName = ({
	effect,
}: {
	effect: LocalSoundEffect;
}) => `SFX ${effect.name}.wav`;

export function soundEffectFile({
	effect,
}: {
	effect: LocalSoundEffect;
}): File {
	const bytes = encodeWav({
		samples: renderLocalSoundEffect({ id: effect.id }),
		sampleRate: SFX_SAMPLE_RATE,
	});
	return new File([bytes], soundEffectAssetName({ effect }), {
		type: "audio/wav",
		lastModified: 0,
	});
}

/**
 * One undoable command that puts a built-in effect on the timeline: adds
 * the generated WAV to the media library (unless this project already has
 * it) and inserts an audio clip at `start`. The clip is an ordinary
 * imported-audio clip, so waveform, volume, loudness, export and backup
 * treat it like any other file.
 */
export function buildSoundEffectCommand({
	editor,
	effectId,
	start,
	trackId,
	volumeDb,
}: {
	editor: EditorCore;
	effectId: string;
	start: MediaTime;
	trackId?: string;
	volumeDb?: number;
}): {
	command: BatchCommand;
	insert: InsertElementCommand;
	effect: LocalSoundEffect;
} | null {
	const effect = getLocalSoundEffect({ id: effectId });
	const project = editor.project.getActiveOrNull();
	if (!effect || !project) return null;
	const name = soundEffectAssetName({ effect });
	const existing = editor.media
		.getAssets()
		.find(
			(asset) =>
				asset.type === "audio" && asset.name === name && !asset.ephemeral,
		);
	const commands = [];
	let mediaId: string;
	if (existing) {
		mediaId = existing.id;
	} else {
		const file = soundEffectFile({ effect });
		const asset: Omit<MediaAsset, "id"> = {
			name,
			type: "audio",
			file,
			duration: effect.duration,
			...(typeof URL.createObjectURL === "function"
				? { url: URL.createObjectURL(file) }
				: {}),
		};
		const add = new AddMediaAssetCommand(project.metadata.id, asset);
		mediaId = add.getAssetId();
		commands.push(add);
	}
	const duration = mediaTimeFromSeconds({ seconds: effect.duration });
	const element: CreateUploadAudioElement = {
		type: "audio",
		sourceType: "upload",
		mediaId,
		name: effect.name,
		startTime: start,
		duration,
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		sourceDuration: duration,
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
	return { command: new BatchCommand(commands), insert, effect };
}
