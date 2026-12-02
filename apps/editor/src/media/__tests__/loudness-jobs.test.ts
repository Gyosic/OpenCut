import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AddTrackCommand } from "@/commands/timeline";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	audioClip,
	setupEditor,
	t,
	textClip,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import * as audio from "../audio";
import { LoudnessJobs, loudnessJobs } from "../loudness-jobs";
import type { MediaAsset } from "../types";

const SAMPLE_RATE = 8000;
const assets: MediaAsset[] = [
	{
		id: "media-video",
		type: "video",
		name: "talk.mp4",
		hasAudio: true,
		file: new File(["v"], "talk.mp4"),
	},
	{
		id: "media-audio",
		type: "audio",
		name: "music.wav",
		file: new File(["a"], "music.wav"),
	},
];

/** 997 Hz sine whose amplitude changes per second of source time. */
function source(amplitudes: number[]) {
	const samples = new Float32Array(amplitudes.length * SAMPLE_RATE);
	for (let i = 0; i < samples.length; i++) {
		const amplitude = amplitudes[Math.floor(i / SAMPLE_RATE)];
		samples[i] = amplitude * Math.sin((2 * Math.PI * 997 * i) / SAMPLE_RATE);
	}
	return { channels: [samples], sampleRate: SAMPLE_RATE };
}

function withClick(decoded: ReturnType<typeof source>) {
	decoded.channels[0][1000] = 0.9;
	return decoded;
}

const sources: Record<string, ReturnType<typeof source>> = {
	// Loud first 4 s, quiet (−20 dB) last 4 s.
	"media-video": source([0.5, 0.5, 0.5, 0.5, 0.05, 0.05, 0.05, 0.05]),
	// Quiet sine with one near-full-scale click: raising it is peak-limited.
	"media-audio": withClick(source([0.05, 0.05, 0.05, 0.05, 0.05])),
};
const decode = async ({ asset }: { asset: MediaAsset }) => sources[asset.id];

function setup() {
	const editor = setupEditor({
		main: [
			videoClip({ id: "loud", start: 0, duration: 4 }),
			videoClip({ id: "quiet", start: 4, duration: 4, sourceIn: 4 }),
		],
		audio: [
			[{ ...audioClip({ id: "music", start: 0, duration: 5 }), volume: 0 }],
		],
		text: [[textClip({ id: "caption", start: 0, duration: 1, content: "hi" })]],
	});
	spyOn(editor.media, "getAssets").mockReturnValue(assets);
	return editor;
}

const volumes = (editor: ReturnType<typeof setup>) =>
	Object.fromEntries(
		[
			...tracksOf(editor).main.elements,
			...tracksOf(editor).audio[0].elements,
		].map((element) => [
			element.id,
			(element as { volume?: number }).volume,
		]),
	);

afterEach(() => {
	for (const mock of [audio.decodeSourceChannels]) {
		(mock as { mockRestore?: () => void }).mockRestore?.();
	}
});

describe("loudness normalization job", () => {
	test("measures each clip's trimmed region and sets all volumes in one undo step", async () => {
		const editor = setup();
		const jobs = new LoudnessJobs({ editor, decode });
		const started = jobs.start({
			clipIds: ["loud", "quiet", "music"],
			targetLufs: -16,
		});
		expect(started.status).toBe("running");
		const done = await jobs.wait({ jobId: started.id });

		expect(done.status).toBe("complete");
		expect(done.changed).toBe(true);
		const [loud, quiet, music] = done.clips;
		// The same source, measured over different trims: 20 LU apart.
		expect(
			(loud.measuredLufs as number) - (quiet.measuredLufs as number),
		).toBeCloseTo(20, 0);
		expect(loud.volumeAfter).toBeCloseTo(
			-16 - (loud.measuredLufs as number),
			0,
		);
		// A quiet clip cannot be raised past the −1 dBFS peak ceiling.
		expect(music.limitedBy).toBe("peak");
		expect(music.volumeAfter).toBeCloseTo(
			-1 - (music.samplePeakDb as number),
			0,
		);
		expect(volumes(editor)).toEqual({
			loud: loud.volumeAfter,
			quiet: quiet.volumeAfter,
			music: music.volumeAfter,
		});

		editor.command.undo();
		expect(volumes(editor)).toEqual({
			loud: undefined,
			quiet: undefined,
			music: 0,
		});
	});

	test("rejects the result when the timeline changed while measuring", async () => {
		const editor = setup();
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const jobs = new LoudnessJobs({
			editor,
			decode: async (args) => {
				await gate;
				return decode(args);
			},
		});
		const { id } = jobs.start({ clipIds: ["loud"], targetLufs: -16 });
		editor.command.execute({ command: new AddTrackCommand("text") });
		const revision = editor.command.getRevision();
		release();
		const done = await jobs.wait({ jobId: id });
		expect(done).toMatchObject({
			status: "failed",
			error: { code: "STALE_REVISION" },
		});
		expect(volumes(editor).loud).toBeUndefined();
		expect(editor.command.getRevision()).toBe(revision);
	});

	test("cancel leaves the timeline untouched and frees the slot", async () => {
		const editor = setup();
		const jobs = new LoudnessJobs({
			editor,
			decode: () => new Promise(() => {}),
		});
		const { id } = jobs.start({ clipIds: ["loud"], targetLufs: -16 });
		expect(() => jobs.start({ clipIds: ["quiet"], targetLufs: -16 })).toThrow(
			"already running",
		);
		jobs.cancel({ jobId: id });
		// The decode never resolves, so cancellation must not wait on it.
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(jobs.get({ jobId: id }).status).toBe("running");
		jobs.cancelAll();
	});

	test("rejects clips that cannot be normalized before starting", () => {
		const editor = setup();
		const jobs = new LoudnessJobs({ editor, decode });
		const code = (clipIds: string[]) => {
			try {
				jobs.start({ clipIds, targetLufs: -16 });
				return "started";
			} catch (error) {
				return (error as { code: string }).code;
			}
		};
		expect(code(["missing"])).toBe("NOT_FOUND");
		expect(code(["caption"])).toBe("UNSUPPORTED");
		const main = tracksOf(editor).main;
		main.elements = main.elements.map((element) =>
			element.id === "loud"
				? {
						...element,
						animations: {
							bindings: {
								volume: { components: [{ key: "value", channelId: "vol" }] },
							},
							channels: {
								vol: {
									valueKind: "number",
									keys: [
										{ id: "k1", time: t(0), value: 0, interpolation: "linear" },
										{
											id: "k2",
											time: t(1),
											value: -10,
											interpolation: "linear",
										},
									],
								},
							},
						} as never,
					}
				: element,
		);
		expect(code(["loud"])).toBe("UNSUPPORTED");
	});

	test("normalize_loudness runs as an agent job and reports the result", async () => {
		const editor = setup();
		const decodeSpy = spyOn(audio, "decodeSourceChannels").mockImplementation(
			(args) => decode(args),
		);
		try {
			const registry = createDefaultAgentToolRegistry();
			const started = registry.execute({
				editor,
				call: {
					name: "normalize_loudness",
					input: { clipIds: ["quiet"], targetLufs: -14 },
				},
			});
			expect(started).toMatchObject({ ok: true, changed: false });
			const jobId = (started as { output: { id: string } }).output.id;
			await loudnessJobs({ editor }).wait({ jobId });
			const read = registry.execute({
				editor,
				call: { name: "get_loudness_job", input: { jobId } },
			});
			expect(read).toMatchObject({
				ok: true,
				output: { status: "complete", changed: true, targetLufs: -14 },
			});
			expect(volumes(editor).quiet).toBeGreaterThan(10);
			editor.command.undo();
			expect(volumes(editor).quiet).toBeUndefined();

			const invalid = registry.execute({
				editor,
				call: { name: "normalize_loudness", input: { clipIds: ["caption"] } },
			});
			expect(invalid).toMatchObject({
				ok: false,
				error: { code: "UNSUPPORTED" },
			});
		} finally {
			decodeSpy.mockRestore();
		}
	});
});
