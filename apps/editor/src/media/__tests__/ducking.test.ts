import { describe, expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	audioClip,
	setupEditor,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import type { AudioElement, SceneTracks, TimelineElement } from "@/timeline";
import { resolveEffectiveAudioGain } from "@/timeline/audio-state";
import * as audio from "../audio";
import {
	detectSoundRanges,
	duckingPoints,
	mergeRanges,
	soundRanges,
	withVolumeKeys,
} from "../ducking";
import { DuckingJobs, duckingJobs } from "../ducking-jobs";
import * as mediabunny from "../mediabunny";

const RATE = 8000;

/** Tone at `amplitude` inside the given ranges, silence elsewhere. */
function signal({
	duration,
	ranges,
	amplitude = 0.3,
}: {
	duration: number;
	ranges: Array<[number, number]>;
	amplitude?: number;
}) {
	const samples = new Float32Array(duration * RATE);
	for (const [from, to] of ranges)
		for (let i = from * RATE; i < to * RATE; i++)
			samples[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / RATE);
	return samples;
}

describe("ducking envelope (T4.5)", () => {
	test("sound ranges, merging and detection", () => {
		expect(
			soundRanges({
				silences: [
					{ start: 0, end: 1 },
					{ start: 3, end: 4 },
				],
				duration: 6,
			}),
		).toEqual([
			{ start: 1, end: 3 },
			{ start: 4, end: 6 },
		]);
		expect(
			mergeRanges({
				ranges: [
					{ start: 4, end: 5 },
					{ start: 1, end: 2 },
					{ start: 2.2, end: 3 },
				],
				gap: 0.5,
			}),
		).toEqual([
			{ start: 1, end: 3 },
			{ start: 4, end: 5 },
		]);
		const ranges = detectSoundRanges({
			samples: signal({
				duration: 8,
				ranges: [
					[1, 2],
					[2.1, 3],
					[5, 6],
				],
			}),
			sampleRate: RATE,
			thresholdDb: -40,
		});
		expect(ranges).toHaveLength(2);
		expect(ranges[0].start).toBeCloseTo(1, 1);
		expect(ranges[0].end).toBeCloseTo(3, 1);
		expect(ranges[1].start).toBeCloseTo(5, 1);
		// A quiet tone under the threshold is not speech.
		expect(
			detectSoundRanges({
				samples: signal({ duration: 2, ranges: [[0, 2]], amplitude: 0.001 }),
				sampleRate: RATE,
				thresholdDb: -40,
			}),
		).toEqual([]);
	});

	test("points ramp down before speech and back up after, relative to the clip", () => {
		const points = duckingPoints({
			speech: [{ start: 3, end: 5 }],
			clipStart: 1,
			clipDuration: 8,
			baseDb: -3,
			duckDb: -12,
			attack: 0.5,
			release: 1,
		});
		expect(points).toEqual([
			{ time: 0, value: -3 },
			{ time: 1.5, value: -3 },
			{ time: 2, value: -15 },
			{ time: 4, value: -15 },
			{ time: 5, value: -3 },
			{ time: 8, value: -3 },
		]);
		// Speech already running at the clip start: starts ducked.
		expect(
			duckingPoints({
				speech: [{ start: 0, end: 2 }],
				clipStart: 1,
				clipDuration: 4,
				baseDb: 0,
				duckDb: -10,
				attack: 0.2,
				release: 0.5,
			})[0],
		).toEqual({ time: 0, value: -10 });
		expect(
			duckingPoints({
				speech: [{ start: 10, end: 12 }],
				clipStart: 0,
				clipDuration: 5,
				baseDb: 0,
				duckDb: -10,
				attack: 0.2,
				release: 0.5,
			}),
		).toEqual([]);
	});

	test("withVolumeKeys replaces only the volume channel", () => {
		let id = 0;
		const makeId = () => `id${++id}`;
		const first = withVolumeKeys({
			animations: undefined,
			points: [
				{ time: 0, value: 0 },
				{ time: 1, value: -6 },
			],
			makeId,
		});
		const withOther = {
			bindings: {
				...first.bindings,
				opacity: {
					path: "opacity",
					kind: "number",
					components: [{ key: "value", channelId: "op" }],
				},
			},
			channels: { ...first.channels, op: { kind: "scalar", keys: [] } },
		} as unknown as typeof first;
		const second = withVolumeKeys({
			animations: withOther,
			points: [{ time: 0, value: -1 }],
			makeId,
		});
		expect(Object.keys(second.channels).sort()).toEqual(["id4", "op"]);
		expect(second.bindings.opacity).toBeDefined();
		const element = {
			...audioClip({ id: "m", start: 0, duration: 2 }),
			volume: 0,
			animations: first,
		} as AudioElement;
		expect(resolveEffectiveAudioGain({ element, localTime: 0.5 })).toBeCloseTo(
			10 ** (-3 / 20),
			3,
		);
	});
});

describe("ducking job (T4.5)", () => {
	function setup() {
		return setupEditor({
			main: [videoClip({ id: "talk", start: 0, duration: 10 })],
			audio: [
				[{ ...audioClip({ id: "music", start: 0, duration: 10 }), volume: 0 }],
			],
		});
	}

	function fakes(speech: Array<[number, number]>) {
		const seen: SceneTracks[] = [];
		const extractAudio = (async ({ tracks }: { tracks: SceneTracks }) => {
			seen.push(tracks);
			return new Blob(["wav"]);
		}) as unknown as typeof mediabunny.extractTimelineAudio;
		const decode = (async () => ({
			samples: signal({ duration: 10, ranges: speech }),
			sampleRate: RATE,
		})) as unknown as typeof audio.decodeAudioToFloat32;
		return { seen, extractAudio, decode };
	}

	const music = (editor: ReturnType<typeof setup>) =>
		tracksOf(editor).audio[0].elements[0] as AudioElement;
	const gainDb = (editor: ReturnType<typeof setup>, time: number) =>
		20 *
		Math.log10(
			resolveEffectiveAudioGain({ element: music(editor), localTime: time }),
		);

	test("writes a volume envelope on the music in one undo step, analysing everything else", async () => {
		const editor = setup();
		const { seen, extractAudio, decode } = fakes([[3, 6]]);
		const jobs = new DuckingJobs({ editor, extractAudio, decode });
		const revision = editor.command.getRevision();
		const started = jobs.start({ clipIds: ["music"] });
		expect(started.status).toBe("running");
		const done = await jobs.wait({ jobId: started.id });
		expect(done).toMatchObject({
			status: "complete",
			changed: true,
			clips: [{ clipId: "music", duckedSeconds: 3 }],
		});
		expect(done.clips[0].keyframes).toBeGreaterThanOrEqual(4);
		expect(done.speech.ranges[0].start).toBeCloseTo(3, 1);
		// The mixdown left the music out.
		expect(seen[0].audio[0].elements).toHaveLength(0);
		expect(seen[0].main.elements).toHaveLength(1);
		expect(editor.command.getRevision()).toBe(revision + 1);
		expect(gainDb(editor, 1)).toBeCloseTo(0, 1);
		expect(gainDb(editor, 4.5)).toBeCloseTo(-12, 1);
		expect(gainDb(editor, 9)).toBeCloseTo(0, 1);
		editor.command.undo();
		expect(music(editor).animations).toBeUndefined();
	});

	test("refuses existing keyframes unless replaceKeyframes, and reports failures", async () => {
		const editor = setup();
		const { extractAudio, decode } = fakes([[3, 6]]);
		const jobs = new DuckingJobs({ editor, extractAudio, decode });
		await jobs.wait({ jobId: jobs.start({ clipIds: ["music"] }).id });
		expect(() => jobs.start({ clipIds: ["music"] })).toThrow(
			expect.objectContaining({ code: "CONFLICT" }),
		);
		const again = await jobs.wait({
			jobId: jobs.start({
				clipIds: ["music"],
				duckDb: -6,
				replaceKeyframes: true,
			}).id,
		});
		expect(again.status).toBe("complete");
		expect(gainDb(editor, 4.5)).toBeCloseTo(-6, 1);

		expect(() => jobs.start({ clipIds: ["talk-missing"] })).toThrow(
			expect.objectContaining({ code: "NOT_FOUND" }),
		);
		expect(() => jobs.start({ clipIds: ["music"], duckDb: 3 })).toThrow(
			expect.objectContaining({ code: "INVALID_INPUT" }),
		);

		const silent = new DuckingJobs({ editor, ...fakes([]) });
		const none = await silent.wait({
			jobId: silent.start({ clipIds: ["music"], replaceKeyframes: true }).id,
		});
		expect(none).toMatchObject({
			status: "failed",
			error: { code: "OUT_OF_RANGE" },
		});
	});

	test("a timeline edit during analysis or a cancel changes nothing", async () => {
		const editor = setup();
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { decode } = fakes([[3, 6]]);
		const extractAudio = (async () => {
			await gate;
			return new Blob(["wav"]);
		}) as unknown as typeof mediabunny.extractTimelineAudio;
		const jobs = new DuckingJobs({ editor, extractAudio, decode });
		const id = jobs.start({ clipIds: ["music"] }).id;
		editor.command.execute({
			command: new UpdateElementsCommand({
				updates: [
					{
						trackId: "main",
						elementId: "talk",
						patch: { volume: -3 } as Partial<TimelineElement>,
					},
				],
			}),
		});
		release();
		expect(await jobs.wait({ jobId: id })).toMatchObject({
			status: "failed",
			error: { code: "STALE_REVISION" },
		});
		expect(music(editor).animations).toBeUndefined();

		const hanging = new DuckingJobs({
			editor,
			extractAudio: (() =>
				new Promise(
					() => {},
				)) as unknown as typeof mediabunny.extractTimelineAudio,
			decode,
		});
		const pending = hanging.start({ clipIds: ["music"] });
		hanging.cancel({ jobId: pending.id });
		expect(await hanging.wait({ jobId: pending.id })).toMatchObject({
			status: "cancelled",
		});
		// The slot is free again.
		expect(() => hanging.start({ clipIds: ["music"] })).not.toThrow();
		hanging.cancelAll();
	});

	test("agent tools start and read the job; a music clip outside speech is left alone", async () => {
		const editor = setupEditor({
			main: [videoClip({ id: "talk", start: 0, duration: 4 })],
			audio: [
				[
					{ ...audioClip({ id: "early", start: 0, duration: 4 }), volume: 0 },
					{ ...audioClip({ id: "late", start: 20, duration: 4 }), volume: 0 },
				],
			],
		});
		const { extractAudio, decode } = fakes([[1, 3]]);
		const extractSpy = spyOn(
			mediabunny,
			"extractTimelineAudio",
		).mockImplementation(extractAudio);
		const decodeSpy = spyOn(audio, "decodeAudioToFloat32").mockImplementation(
			decode,
		);
		try {
			const registry = createDefaultAgentToolRegistry();
			const started = registry.execute({
				editor,
				call: { name: "duck_music", input: { clipIds: ["early", "late"] } },
			});
			expect(started).toMatchObject({
				ok: true,
				output: { status: "running" },
			});
			const jobId = (started as { output: { id: string } }).output.id;
			await duckingJobs({ editor }).wait({ jobId });
			const read = registry.execute({
				editor,
				call: { name: "get_ducking_job", input: { jobId } },
			});
			expect(read).toMatchObject({
				ok: true,
				output: {
					status: "complete",
					clips: [
						{ clipId: "early", duckedSeconds: 2 },
						{ clipId: "late", keyframes: 0, duckedSeconds: 0 },
					],
				},
			});
			const late = tracksOf(editor).audio[0].elements.find(
				(element) => element.id === "late",
			);
			expect(late?.animations).toBeUndefined();
			expect(
				registry.execute({
					editor,
					call: {
						name: "duck_music",
						input: { clipIds: ["early"], duckDb: 5 },
					},
				}),
			).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
			expect(
				registry.execute({
					editor,
					call: { name: "get_ducking_job", input: { jobId: "nope" } },
				}),
			).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
		} finally {
			extractSpy.mockRestore();
			decodeSpy.mockRestore();
		}
	});
});
