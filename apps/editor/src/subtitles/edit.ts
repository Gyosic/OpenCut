import type { EditorCore } from "@/core";
import { mediaTimeFromSeconds } from "@/wasm";

export function updateSubtitle({
	editor,
	trackId,
	elementId,
	text,
	start,
	end,
}: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	text: string;
	start: number;
	end: number;
}): void {
	if (
		!text.trim() ||
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start < 0 ||
		end <= start
	)
		throw new Error("Invalid subtitle text or timing");
	const track = editor.scenes
		.getActiveScene()
		.tracks.overlay.find(
			(track) => track.id === trackId && track.type === "text",
		);
	const element = track?.elements.find((element) => element.id === elementId);
	if (!element || element.type !== "text")
		throw new Error("Subtitle no longer exists");
	const startTime = mediaTimeFromSeconds({ seconds: start });
	const duration = mediaTimeFromSeconds({ seconds: end - start });
	if (duration <= 0) throw new Error("Subtitle duration is too short");
	if (
		element.content === text &&
		element.startTime === startTime &&
		element.duration === duration
	)
		return;
	editor.timeline.updateElements({
		updates: [
			{ trackId, elementId, patch: { content: text, startTime, duration } },
		],
	});
}
