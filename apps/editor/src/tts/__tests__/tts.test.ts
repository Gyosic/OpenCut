import {
	afterEach,
	beforeAll,
	afterAll,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createDefaultAgentToolRegistry } from "@/agent";
import { setupEditor, tracksOf, videoClip } from "@/agent/__tests__/fixtures";
import { GET, POST } from "@/app/api/tts/route";
import { storageService } from "@/services/storage/service";
import { encodeWav } from "@/sounds/local/synth";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import * as client from "../client";
import { wavDuration } from "../client";
import { NarrationJobs, narrationJobs } from "../narration-jobs";
import {
	customCommand,
	fillArgs,
	type RunCommand,
	splitCommand,
	synthesize,
	systemCommand,
	TtsError,
	ttsStatus,
} from "../server/providers";

const FAKE_TTS = join(import.meta.dir, "../../../test/fake-tts.ts");
const wav = (seconds: number, rate = 8000) =>
	encodeWav({
		samples: new Float32Array(Math.round(seconds * rate)).fill(0.1),
		sampleRate: rate,
	});

const spies: Array<{ mockRestore: () => void }> = [];
beforeAll(() => {
	spies.push(
		spyOn(storageService, "saveMediaAsset").mockResolvedValue(undefined),
		spyOn(storageService, "deleteMediaAsset").mockResolvedValue(undefined),
	);
});
afterAll(() => {
	for (const spy of spies) spy.mockRestore();
});

describe("TTS providers (T4.7)", () => {
	test("command lines split without a shell and placeholders fill", () => {
		expect(
			splitCommand(`piper --model "/a b/ko.onnx" --output_file {out} ''`),
		).toEqual([
			"piper",
			"--model",
			"/a b/ko.onnx",
			"--output_file",
			"{out}",
			"",
		]);
		expect(() => splitCommand(`say "oops`)).toThrow(TtsError);
		expect(
			fillArgs({ args: ["-w", "{out}", "{voice:-v}"], out: "/t/x.wav" }),
		).toEqual(["-w", "/t/x.wav"]);
		expect(
			fillArgs({ args: ["{voice:-v}", "--x={voice}"], out: "o", voice: "ko" }),
		).toEqual(["-v", "ko", "--x=ko"]);
		expect(
			customCommand({ env: { TTS_COMMAND: "piper -m k.onnx" } }),
		).toMatchObject({
			file: "piper",
			output: "stdout",
			engine: "piper",
		});
	});

	test("system engines are found per platform; status never exposes keys", () => {
		const exists = (path: string) =>
			path === "/usr/bin/espeak-ng" || path === "/usr/bin/say";
		expect(
			systemCommand({ env: { PATH: "/usr/bin" }, platform: "linux", exists }),
		).toMatchObject({
			engine: "espeak-ng",
			args: ["--stdin", "-w", "{out}", "{voice:-v}"],
		});
		expect(
			systemCommand({ env: { PATH: "/usr/bin" }, platform: "darwin", exists })
				?.engine,
		).toBe("say");
		expect(
			systemCommand({ env: { PATH: "/nowhere" }, platform: "linux", exists }),
		).toBeNull();
		const status = ttsStatus({
			env: {
				PATH: "/nowhere",
				OPENAI_API_KEY: "sk-secret",
				TTS_OPENAI_MODEL: "tts-1",
			},
		});
		expect(status).toEqual([
			expect.objectContaining({ id: "openai", engine: "tts-1", local: false }),
		]);
		expect(JSON.stringify(status)).not.toContain("sk-secret");
		// An OpenAI chat key alone does not turn on the paid speech API.
		expect(
			ttsStatus({ env: { PATH: "/nowhere", OPENAI_API_KEY: "sk-secret" } }),
		).toEqual([]);
	});

	test("a command engine gets text on stdin and its WAV comes back; failures are coded", async () => {
		const calls: Array<{ file: string; args: string[]; input: string }> = [];
		const run: RunCommand = async ({ file, args, input }) => {
			calls.push({ file, args, input });
			await writeFile(args[args.indexOf("-w") + 1], wav(0.5));
			return Buffer.alloc(0);
		};
		const env = { PATH: "/usr/bin" };
		const exists = (path: string) => path === "/usr/bin/espeak-ng";
		const result = await synthesize({
			request: { text: "  안녕하세요  ", voice: "ko" },
			env,
			run,
			platform: "linux",
			exists,
		});
		expect(result.provider).toBe("system");
		expect(wavDuration({ bytes: result.bytes })).toBeCloseTo(0.5, 3);
		expect(calls[0]).toMatchObject({
			file: "/usr/bin/espeak-ng",
			input: "안녕하세요",
		});
		expect(calls[0].args.slice(-2)).toEqual(["-v", "ko"]);

		const code = async (promise: Promise<unknown>) => {
			try {
				await promise;
				return "ok";
			} catch (error) {
				return (error as TtsError).code;
			}
		};
		expect(
			await code(
				synthesize({
					request: { text: " " },
					env,
					run,
					platform: "linux",
					exists,
				}),
			),
		).toBe("INVALID_INPUT");
		expect(
			await code(
				synthesize({
					request: { text: "hi", voice: "ko; rm -rf /" },
					env,
					run,
					platform: "linux",
					exists,
				}),
			),
		).toBe("INVALID_INPUT");
		expect(
			await code(
				synthesize({ request: { text: "hi" }, env: { PATH: "/nowhere" }, run }),
			),
		).toBe("NO_PROVIDER");
		expect(
			await code(
				synthesize({
					request: { text: "hi" },
					env,
					platform: "linux",
					exists,
					run: async () => Buffer.from("not audio"),
				}),
			),
		).toBe("PROVIDER_FAILED");
	});

	test("the optional API gets the server key and errors never echo it", async () => {
		const seen: Array<{ url: string; init: RequestInit }> = [];
		const env = {
			PATH: "/nowhere",
			OPENAI_API_KEY: "sk-secret",
			TTS_OPENAI_MODEL: "gpt-4o-mini-tts",
			OPENAI_BASE_URL: "http://tts.local/v1/",
		};
		const ok = (async (url: string, init: RequestInit) => {
			seen.push({ url, init });
			return new Response(wav(1));
		}) as unknown as typeof fetch;
		const result = await synthesize({
			request: { text: "Hello", speed: 1.2 },
			env,
			fetchImpl: ok,
		});
		expect(result.provider).toBe("openai");
		expect(seen[0].url).toBe("http://tts.local/v1/audio/speech");
		expect((seen[0].init.headers as Record<string, string>).authorization).toBe(
			"Bearer sk-secret",
		);
		expect(JSON.parse(String(seen[0].init.body))).toEqual({
			model: "gpt-4o-mini-tts",
			voice: "alloy",
			input: "Hello",
			response_format: "wav",
			speed: 1.2,
		});
		const failing = (async () =>
			new Response("invalid key sk-secret", {
				status: 401,
			})) as unknown as typeof fetch;
		try {
			await synthesize({ request: { text: "Hello" }, env, fetchImpl: failing });
			throw new Error("should fail");
		} catch (error) {
			expect((error as TtsError).code).toBe("PROVIDER_FAILED");
			expect((error as Error).message).not.toContain("sk-secret");
		}
	});

	test("WAV duration reads the fmt and data chunks, including unknown sizes", () => {
		expect(wavDuration({ bytes: wav(1.25) })).toBeCloseTo(1.25, 4);
		const streamed = wav(0.5);
		new DataView(streamed.buffer).setUint32(40, 0xffffffff, true);
		expect(wavDuration({ bytes: streamed })).toBeCloseTo(0.5, 4);
		expect(wavDuration({ bytes: new Uint8Array(10) })).toBeNull();
	});
});

describe("TTS route (T4.7)", () => {
	const previous = process.env.TTS_COMMAND;
	afterEach(() => {
		if (previous === undefined) delete process.env.TTS_COMMAND;
		else process.env.TTS_COMMAND = previous;
	});
	const post = (body: unknown, headers: Record<string, string> = {}) =>
		POST(
			new Request("http://localhost:3000/api/tts", {
				method: "POST",
				headers: {
					host: "localhost:3000",
					"content-type": "application/json",
					...headers,
				},
				body: JSON.stringify(body),
			}),
		);

	test("runs a real engine process (TTS_COMMAND) and guards the origin", async () => {
		process.env.TTS_COMMAND = `bun ${FAKE_TTS} {out}`;
		const status = await (
			await GET(
				new Request("http://localhost:3000/api/tts", {
					headers: { host: "localhost:3000" },
				}),
			)
		).json();
		expect(status.providers[0]).toMatchObject({
			id: "command",
			engine: "bun",
			local: true,
		});
		const response = await post({ text: "hello there" });
		expect(response.status).toBe(200);
		expect(response.headers.get("x-tts-provider")).toBe("command");
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(wavDuration({ bytes })).toBeCloseTo(0.3 + 0.06 * 11, 2);

		const failed = await post({ text: "boom [fail]" });
		expect(failed.status).toBe(502);
		expect((await failed.json()).error.code).toBe("PROVIDER_FAILED");
		expect((await post({ text: "" })).status).toBe(400);
		expect(
			(await post({ text: "hi" }, { origin: "http://evil.example" })).status,
		).toBe(403);
		expect(
			(
				await POST(
					new Request("http://localhost:3000/api/tts", {
						method: "POST",
						headers: { host: "localhost:3000", "content-type": "text/plain" },
						body: "{}",
					}),
				)
			).status,
		).toBe(403);
	});
});

describe("narration jobs (T4.7)", () => {
	const setup = () =>
		setupEditor({ main: [videoClip({ id: "v1", start: 0, duration: 10 })] });
	const audioClips = (editor: ReturnType<typeof setup>) =>
		tracksOf(editor).audio.flatMap((track) => track.elements);
	const at = (seconds: number) => (seconds * TICKS_PER_SECOND) as MediaTime;

	test("speech becomes a named clip at start; one undo removes clip and media", async () => {
		const editor = setup();
		const requests: unknown[] = [];
		const jobs = new NarrationJobs({
			editor,
			speak: async ({ request }) => {
				requests.push(request);
				return { bytes: wav(2.5), provider: "system" };
			},
		});
		const started = jobs.start({
			text: " Welcome to the channel, everyone here ",
			start: at(3),
			voice: "en",
		});
		expect(started.status).toBe("running");
		const done = await jobs.wait({ jobId: started.id });
		expect(done).toMatchObject({
			status: "complete",
			provider: "system",
			clip: { start: 3, end: 5.5 },
		});
		expect(requests[0]).toMatchObject({
			text: "Welcome to the channel, everyone here",
			voice: "en",
		});
		const [clip] = audioClips(editor);
		expect(clip.name).toBe("Narration: Welcome to the channel, everyone…");
		expect(editor.media.getAssets()[0]).toMatchObject({
			name: "Narration 1.wav",
			duration: 2.5,
		});
		editor.command.undo();
		expect(audioClips(editor)).toHaveLength(0);
		expect(editor.media.getAssets()).toHaveLength(0);
	});

	test("bad input, engine errors, overlaps and cancel leave the timeline alone", async () => {
		const editor = setup();
		const failing = new NarrationJobs({
			editor,
			speak: async () => {
				throw new client.TtsClientError(
					"NO_PROVIDER",
					"No speech engine is configured",
				);
			},
		});
		expect(() => failing.start({ text: "   ", start: at(0) })).toThrow(
			expect.objectContaining({ code: "INVALID_INPUT" }),
		);
		expect(() =>
			failing.start({ text: "hi", start: at(0), trackId: "main" }),
		).toThrow(expect.objectContaining({ code: "CONFLICT" }));
		const failed = await failing.wait({
			jobId: failing.start({ text: "hi", start: at(0) }).id,
		});
		expect(failed).toMatchObject({
			status: "failed",
			error: { code: "NO_PROVIDER" },
		});

		const jobs = new NarrationJobs({
			editor,
			speak: async () => ({ bytes: wav(2), provider: "command" }),
		});
		const first = await jobs.wait({
			jobId: jobs.start({ text: "one", start: at(0) }).id,
		});
		const revision = editor.command.getRevision();
		const overlap = await jobs.wait({
			jobId: jobs.start({
				text: "two",
				start: at(1),
				trackId: first.clip?.trackId,
			}).id,
		});
		expect(overlap).toMatchObject({
			status: "failed",
			error: { code: "CONFLICT" },
		});
		expect(audioClips(editor)).toHaveLength(1);
		expect(editor.media.getAssets()).toHaveLength(1);
		expect(editor.command.getRevision()).toBe(revision);

		const hanging = new NarrationJobs({
			editor,
			speak: ({ signal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () =>
						reject(new DOMException("aborted", "AbortError")),
					),
				),
		});
		const pending = hanging.start({ text: "three", start: at(4) });
		hanging.cancel({ jobId: pending.id });
		expect(await hanging.wait({ jobId: pending.id })).toMatchObject({
			status: "cancelled",
		});
		expect(audioClips(editor)).toHaveLength(1);
	});

	test("agent tools start and read narration", async () => {
		const editor = setup();
		const speak = spyOn(client, "requestSpeech").mockResolvedValue({
			bytes: wav(1),
			provider: "command",
		});
		try {
			const registry = createDefaultAgentToolRegistry();
			const started = registry.execute({
				editor,
				call: { name: "generate_narration", input: { text: "Hi", start: 2 } },
			});
			expect(started).toMatchObject({
				ok: true,
				output: { status: "running", start: 2 },
			});
			const jobId = (started as { output: { id: string } }).output.id;
			await narrationJobs({ editor }).wait({ jobId });
			expect(
				registry.execute({
					editor,
					call: { name: "get_narration_job", input: { jobId } },
				}),
			).toMatchObject({
				ok: true,
				output: { status: "complete", clip: { start: 2, end: 3 } },
			});
			expect(
				registry.execute({
					editor,
					call: {
						name: "generate_narration",
						input: { text: "Hi", start: 0, provider: "cloud" },
					},
				}),
			).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		} finally {
			speak.mockRestore();
		}
	});
});
