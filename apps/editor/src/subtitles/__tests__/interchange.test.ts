import { expect, test } from "bun:test";
import { parseSubtitleFile } from "../parse";
import { serializeSubtitles, textTrackCaptions } from "../serialize";
import {
	setupEditor,
	textClip,
	tracksOf,
	spans,
} from "@/agent/__tests__/fixtures";
import { updateSubtitle } from "../edit";

test("VTT handles BOM, CRLF, identifiers, short/long timecodes, notes and plain cue markup", () => {
	const result = parseSubtitleFile({
		fileName: "captions.VTT",
		input:
			"\uFEFFWEBVTT example\r\n\r\nNOTE ignore\r\ncomment\r\n\r\nSTYLE\r\n::cue { color: red }\r\n\r\nintro\r\n00:01.125 --> 00:02.500 align:start\r\n<v 지수><b>안녕</b> &amp; <i>환영</i>\r\n둘째 줄\r\n\r\n01:02:03.000 --> 01:02:04.000\r\n다음\r\n",
	});
	expect(result.captions).toEqual([
		{ text: "안녕 & 환영\n둘째 줄", startTime: 1.125, duration: 1.375 },
		{ text: "다음", startTime: 3723, duration: 1 },
	]);
	expect(result.skippedCueCount).toBe(0);
	expect(result.warnings).toHaveLength(1);
});

test("invalid VTT header fails; malformed cues are skipped without shifting valid cues", () => {
	expect(() =>
		parseSubtitleFile({
			fileName: "bad.vtt",
			input: "00:01.000 --> 00:02.000\ntext",
		}),
	).toThrow("header");
	const result = parseSubtitleFile({
		fileName: "bad.vtt",
		input:
			"WEBVTT\n\n00:61.000 --> 00:62.000\nwrong\n\n00:03.000 --> 00:01.000\nreverse\n\n00:01.000 --> 00:02.000\n\n00:05.000 --> 00:06.000\nvalid",
	});
	expect(result.skippedCueCount).toBe(3);
	expect(result.captions).toEqual([
		{ text: "valid", startTime: 5, duration: 1 },
	]);
});

for (const format of ["srt", "vtt"] as const) {
	test(`${format} round-trip preserves literal markup, Korean, multiline text and rounded endpoints`, () => {
		const captions = [
			{ text: "둘째", startTime: 3600, duration: 1 },
			{
				text: "<b>문자</b> & <script>literal</script>\n둘째 줄",
				startTime: 59.9996,
				duration: 0.9994,
			},
		];
		const output = serializeSubtitles({ captions, format });
		const result = parseSubtitleFile({
			fileName: `captions.${format}`,
			input: output,
		});
		expect(result.captions).toEqual([
			{ ...captions[1], startTime: 60, duration: 0.9990000000000023 },
			captions[0],
		]);
		expect(output).toContain(
			format === "vtt"
				? "00:01:00.000 --> 00:01:00.999"
				: "00:01:00,000 --> 00:01:00,999",
		);
		expect(result.skippedCueCount).toBe(0);
	});
}

test("exports round tiny positive durations to at least 1ms and reject invalid timing/text", () => {
	expect(
		serializeSubtitles({
			format: "vtt",
			captions: [{ text: "짧게", startTime: 0, duration: 0.00001 }],
		}),
	).toContain("00:00:00.000 --> 00:00:00.001");
	for (const cue of [
		{ text: "", startTime: 0, duration: 1 },
		{ text: "bad", startTime: -1, duration: 1 },
		{ text: "bad", startTime: 0, duration: Number.NaN },
	])
		expect(() =>
			serializeSubtitles({ format: "srt", captions: [cue] }),
		).toThrow();
});

test("track export is isolated, sorted and uses current visible duration after trims", () => {
	const editor = setupEditor({
		text: [
			[
				{
					...textClip({ id: "b", start: 3, duration: 1, content: "B" }),
					trimStart: textClip({ id: "x", start: 0, duration: 0.5, content: "" })
						.duration,
				},
				textClip({ id: "a", start: 1, duration: 1, content: "A" }),
				{
					...textClip({
						id: "hidden",
						start: 0,
						duration: 1,
						content: "hidden",
					}),
					hidden: true,
				},
			],
			[textClip({ id: "other", start: 0, duration: 1, content: "other" })],
		],
	});
	const track = tracksOf(editor).overlay[0];
	if (track.type !== "text") throw new Error("text expected");
	expect(textTrackCaptions({ track })).toEqual([
		{ text: "A", startTime: 1, duration: 1 },
		{ text: "B", startTime: 3, duration: 1 },
	]);
});

test("subtitle content and time update is one undoable command and invalid/no-op edits preserve revision", () => {
	const editor = setupEditor({
		text: [[textClip({ id: "a", start: 1, duration: 1, content: "원문" })]],
	});
	const before = editor.command.getRevision();
	const options = {
		editor,
		trackId: "text-0",
		elementId: "a",
		text: "수정\n자막",
		start: 1.2,
		end: 2.6,
	};
	updateSubtitle(options);
	expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[1.2, 2.6]]);
	expect(editor.command.getRevision()).toBe(before + 1);
	updateSubtitle(options);
	expect(editor.command.getRevision()).toBe(before + 1);
	for (const patch of [
		{ start: -1 },
		{ end: 0 },
		{ text: " " },
		{ start: Number.NaN },
	])
		expect(() => updateSubtitle({ ...options, ...patch })).toThrow();
	expect(editor.command.getRevision()).toBe(before + 1);
	editor.command.undo();
	expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[1, 2]]);
	editor.command.redo();
	expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[1.2, 2.6]]);
	expect(() => updateSubtitle({ ...options, elementId: "missing" })).toThrow(
		"no longer exists",
	);
});
