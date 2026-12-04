import type { EditorCore } from "@/core";
import { AddTrackCommand, InsertElementCommand } from "@/commands";
import type { Command } from "@/commands/base-command";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import { AgentTransactionCommand } from "@/agent/transaction";
import type { SubtitleCue } from "./types";

/** Commands that add a new top text track holding one text clip per caption. */
export function captionTrackCommands({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): { trackId: string; commands: Command[] } {
	if (
		captions.some(
			(caption) =>
				!caption.text.trim() ||
				!Number.isFinite(caption.startTime) ||
				caption.startTime < 0 ||
				!Number.isFinite(caption.duration) ||
				caption.duration <= 0,
		)
	)
		throw new Error("Invalid caption timing or text");

	const addTrackCommand = new AddTrackCommand("text", 0);
	const trackId = addTrackCommand.getTrackId();
	const canvasSize = editor.project.getActive().settings.canvasSize;
	const insertCommands = captions.map(
		(caption, index) =>
			new InsertElementCommand({
				placement: { mode: "explicit", trackId },
				element: buildSubtitleTextElement({
					index,
					caption,
					canvasSize,
				}),
			}),
	);
	return { trackId, commands: [addTrackCommand, ...insertCommands] };
}

export function insertCaptionChunksAsTextTrack({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): string | null {
	if (captions.length === 0) {
		return null;
	}
	const { trackId, commands } = captionTrackCommands({ editor, captions });
	editor.command.execute({
		command: new AgentTransactionCommand({
			label: "Insert captions",
			body: (tx) => {
				for (const command of commands) tx.run(command);
			},
		}),
	});

	return trackId;
}
