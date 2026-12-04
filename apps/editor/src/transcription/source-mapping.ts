import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline";
import { doesElementHaveEnabledAudio } from "@/timeline/audio-separation";
import { clampRetimeRate } from "@/retime/rate";
import { mediaTimeToSeconds } from "@/wasm";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { buildCaptionChunks } from "./caption";
import type { SourceTranscript } from "./source";
import type { TranscriptionWord } from "./types";

export interface MappedTranscriptWord extends TranscriptionWord {
	trackId: string;
	elementId: string;
	wordIndex: number;
	sourceStart: number;
	sourceEnd: number;
}

/** Source seconds -> visible clip seconds; split/repeated/retimed clips remain independent. */
export function mapSourceTranscript({
	tracks,
	asset,
	transcript,
}: {
	tracks: SceneTracks;
	asset: MediaAsset;
	transcript: SourceTranscript;
}): MappedTranscriptWord[] {
	const mapped: MappedTranscriptWord[] = [];
	if (asset.id !== transcript.mediaId) return mapped;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		if ("muted" in track && track.muted) continue;
		for (const element of track.elements) {
			if (
				(element.type !== "video" && element.type !== "audio") ||
				!("mediaId" in element) ||
				element.mediaId !== asset.id ||
				element.muted ||
				!doesElementHaveEnabledAudio({ element, mediaAsset: asset })
			)
				continue;
			const start = mediaTimeToSeconds({ time: element.startTime });
			const duration = mediaTimeToSeconds({ time: element.duration });
			const sourceIn = mediaTimeToSeconds({ time: element.trimStart });
			const rate = clampRetimeRate({ rate: element.retime?.rate ?? 1 });
			const sourceOut = sourceIn + duration * rate;
			transcript.words.forEach((word, wordIndex) => {
				const sourceStart = Math.max(sourceIn, word.start);
				const sourceEnd = Math.min(sourceOut, word.end);
				if (sourceEnd <= sourceStart) return;
				mapped.push({
					text: word.text,
					start: start + (sourceStart - sourceIn) / rate,
					end: start + (sourceEnd - sourceIn) / rate,
					trackId: track.id,
					elementId: element.id,
					wordIndex,
					sourceStart,
					sourceEnd,
				});
			});
		}
	}
	return mapped.sort((a, b) => a.start - b.start);
}

export function insertSourceCaptions({
	editor,
	asset,
	transcript,
}: {
	editor: EditorCore;
	asset: MediaAsset;
	transcript: SourceTranscript;
}): string | null {
	if (
		editor.project.getActive().metadata.id !== transcript.projectId ||
		!editor.media
			.getAssets()
			.some((item) => item.id === asset.id && item.file === asset.file)
	)
		throw new Error("Source no longer belongs to this project");
	const mapped = mapSourceTranscript({
		tracks: editor.scenes.getActiveScene().tracks,
		asset,
		transcript,
	});
	const clips = new Map<string, MappedTranscriptWord[]>();
	for (const word of mapped) {
		const words = clips.get(word.elementId) ?? [];
		words.push(word);
		clips.set(word.elementId, words);
	}
	const captions = [...clips.values()].flatMap((words) =>
		buildCaptionChunks({ segments: [], words, minDuration: 0 }),
	);
	return insertCaptionChunksAsTextTrack({ editor, captions });
}
