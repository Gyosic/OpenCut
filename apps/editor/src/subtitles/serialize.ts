import type { TextTrack } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import type { SubtitleCue } from "./types";

export function textTrackCaptions({
	track,
}: {
	track: TextTrack;
}): SubtitleCue[] {
	return track.elements
		.filter((element) => !element.hidden && element.content.trim())
		.map((element) => ({
			text: element.content,
			startTime: mediaTimeToSeconds({ time: element.startTime }),
			duration: mediaTimeToSeconds({ time: element.duration }),
		}))
		.sort((a, b) => a.startTime - b.startTime);
}

function formatTimestamp({
	milliseconds,
	separator,
}: {
	milliseconds: number;
	separator: string;
}): string {
	const hours = Math.floor(milliseconds / 3_600_000);
	const minutes = Math.floor(milliseconds / 60_000) % 60;
	const seconds = Math.floor(milliseconds / 1000) % 60;
	return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(milliseconds % 1000).padStart(3, "0")}`;
}

/** Export one explicitly selected text track; styles stay in the project. */
export function serializeSubtitles({
	captions,
	format,
}: {
	captions: SubtitleCue[];
	format: "srt" | "vtt";
}): string {
	const blocks = [...captions]
		.sort((a, b) => a.startTime - b.startTime)
		.map((cue, index) => {
			if (
				!Number.isFinite(cue.startTime) ||
				cue.startTime < 0 ||
				!Number.isFinite(cue.duration) ||
				cue.duration <= 0 ||
				!cue.text.trim()
			)
				throw new Error("Invalid subtitle cue");
			const start = Math.round(cue.startTime * 1000);
			const end = Math.max(
				start + 1,
				Math.round((cue.startTime + cue.duration) * 1000),
			);
			if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end))
				throw new Error("Subtitle time is too large");
			const separator = format === "srt" ? "," : ".";
			const text = cue.text
				.replace(/\r\n?/g, "\n")
				.trim()
				.replace(/\n[\t ]*\n+/g, "\n")
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;");
			return `${index + 1}\n${formatTimestamp({ milliseconds: start, separator })} --> ${formatTimestamp({ milliseconds: end, separator })}\n${text}`;
		});
	return `${format === "vtt" ? "WEBVTT\n\n" : ""}${blocks.join("\n\n")}\n`;
}
