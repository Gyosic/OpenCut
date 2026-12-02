import type { BatchCommand } from "@/commands/batch-command";
import type { InsertElementCommand } from "@/commands/timeline/element/insert-element";
import type { EditorCore } from "@/core";
import { buildAudioFileInsertCommand } from "@/media/audio-insert";
import type { MediaTime } from "@/wasm";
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
 * it) and inserts an ordinary audio clip at `start`.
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
	if (!effect || !editor.project.getActiveOrNull()) return null;
	const name = soundEffectAssetName({ effect });
	const existing = editor.media
		.getAssets()
		.find(
			(asset) =>
				asset.type === "audio" && asset.name === name && !asset.ephemeral,
		);
	const built = buildAudioFileInsertCommand({
		editor,
		file: existing?.file ?? soundEffectFile({ effect }),
		duration: effect.duration,
		clipName: effect.name,
		start,
		trackId,
		volumeDb,
		reuseAssetId: existing?.id,
	});
	return built ? { ...built, effect } : null;
}
