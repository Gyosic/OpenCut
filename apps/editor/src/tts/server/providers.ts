import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
	MAX_TTS_TEXT,
	type TtsErrorCode,
	type TtsProviderId,
	type TtsProviderStatus,
	type TtsRequest,
} from "../types";

/**
 * TTS providers (T4.7, D-034), resolved from server-side env only:
 * - command: TTS_COMMAND, any local engine (e.g. Piper). Text on stdin,
 *   `{out}` in the arguments is replaced by a WAV path to write; without
 *   `{out}` the audio is read from stdout. `{voice}` is replaced by the
 *   requested voice. Runs without a shell.
 * - system: the OS engine when present (macOS `say`, `espeak-ng`/`espeak`,
 *   Windows System.Speech). Separate processes, nothing is linked.
 * - openai: optional paid API; only when TTS_OPENAI_MODEL and
 *   OPENAI_API_KEY are set. The key never leaves the server.
 */

export class TtsError extends Error {
	constructor(
		readonly code: TtsErrorCode,
		message: string,
	) {
		super(message);
	}
}

export interface CommandSpec {
	file: string;
	args: string[];
	/** Where the engine writes the WAV; null = read stdout. */
	output: "file" | "stdout";
	engine: string;
}

export type RunCommand = (args: {
	file: string;
	args: string[];
	input: string;
	timeoutMs: number;
}) => Promise<Buffer>;

type Env = Record<string, string | undefined>;

const TIMEOUT_MS = 120_000;
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;

const read = (env: Env, name: string) => {
	const value = env[name]?.trim();
	return value ? value : undefined;
};

/** Split a command line on spaces, honouring "double" and 'single' quotes. */
export function splitCommand(line: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quote: string | null = null;
	let started = false;
	for (const char of line) {
		if (quote) {
			if (char === quote) quote = null;
			else current += char;
		} else if (char === '"' || char === "'") {
			quote = char;
			started = true;
		} else if (/\s/.test(char)) {
			if (started || current) parts.push(current);
			current = "";
			started = false;
		} else {
			current += char;
			started = true;
		}
	}
	if (quote)
		throw new TtsError("INVALID_INPUT", "TTS_COMMAND has an unclosed quote");
	if (started || current) parts.push(current);
	return parts;
}

export function findExecutable({
	name,
	env,
	exists = existsSync,
}: {
	name: string;
	env: Env;
	exists?: (path: string) => boolean;
}): string | null {
	for (const dir of (env.PATH ?? "").split(delimiter)) {
		if (!dir) continue;
		for (const suffix of process.platform === "win32" ? [".exe", ""] : [""]) {
			const path = join(dir, name + suffix);
			if (exists(path)) return path;
		}
	}
	return null;
}

export function systemCommand({
	env,
	platform = process.platform,
	exists = existsSync,
}: {
	env: Env;
	platform?: NodeJS.Platform;
	exists?: (path: string) => boolean;
}): CommandSpec | null {
	if (platform === "darwin") {
		const say = findExecutable({ name: "say", env, exists });
		if (say)
			return {
				file: say,
				args: [
					"-f",
					"-",
					"-o",
					"{out}",
					"--data-format=LEI16@22050",
					"{voice:-v}",
				],
				output: "file",
				engine: "say",
			};
	}
	if (platform === "win32") {
		const powershell = findExecutable({ name: "powershell", env, exists });
		if (powershell)
			return {
				file: powershell,
				args: [
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; if ($args[1]) { $s.SelectVoice($args[1]) }; $s.SetOutputToWaveFile($args[0]); $s.Speak([Console]::In.ReadToEnd()); $s.Dispose()",
					"{out}",
					"{voice}",
				],
				output: "file",
				engine: "System.Speech",
			};
	}
	for (const name of ["espeak-ng", "espeak"]) {
		const path = findExecutable({ name, env, exists });
		if (path)
			return {
				file: path,
				args: ["--stdin", "-w", "{out}", "{voice:-v}"],
				output: "file",
				engine: name,
			};
	}
	return null;
}

export function customCommand({ env }: { env: Env }): CommandSpec | null {
	const line = read(env, "TTS_COMMAND");
	if (!line) return null;
	const [file, ...args] = splitCommand(line);
	if (!file) return null;
	return {
		file,
		args,
		output: args.some((arg) => arg.includes("{out}")) ? "file" : "stdout",
		engine: file.split(/[\\/]/).pop() ?? file,
	};
}

interface OpenAISettings {
	apiKey: string;
	baseURL: string;
	model: string;
	voice: string;
}

function openAISettings({ env }: { env: Env }): OpenAISettings | null {
	const apiKey = read(env, "OPENAI_API_KEY");
	const model = read(env, "TTS_OPENAI_MODEL");
	if (!apiKey || !model) return null;
	return {
		apiKey,
		model,
		voice: read(env, "TTS_OPENAI_VOICE") ?? "alloy",
		baseURL: (
			read(env, "OPENAI_BASE_URL") ?? "https://api.openai.com/v1"
		).replace(/\/+$/, ""),
	};
}

const OPENAI_VOICES = [
	"alloy",
	"ash",
	"coral",
	"echo",
	"fable",
	"nova",
	"onyx",
	"sage",
	"shimmer",
];

export function ttsStatus({
	env = process.env,
}: {
	env?: Env;
} = {}): TtsProviderStatus[] {
	const providers: TtsProviderStatus[] = [];
	const custom = customCommand({ env });
	if (custom)
		providers.push({
			id: "command",
			engine: custom.engine,
			local: true,
			voices: [],
		});
	const system = systemCommand({ env });
	if (system)
		providers.push({
			id: "system",
			engine: system.engine,
			local: true,
			voices: [],
		});
	const openai = openAISettings({ env });
	if (openai)
		providers.push({
			id: "openai",
			engine: openai.model,
			local: false,
			voices: OPENAI_VOICES,
		});
	return providers;
}

/** Fill `{out}`, `{voice}` and `{voice:-flag}` (flag + voice, or nothing). */
export function fillArgs({
	args,
	out,
	voice,
}: {
	args: string[];
	out: string;
	voice?: string;
}): string[] {
	return args.flatMap((arg) => {
		const flag = arg.match(/^\{voice:(.+)\}$/);
		if (flag) return voice ? [flag[1], voice] : [];
		if (arg === "{voice}") return [voice ?? ""];
		return [arg.replaceAll("{out}", out).replaceAll("{voice}", voice ?? "")];
	});
}

export const runCommand: RunCommand = ({ file, args, input, timeoutMs }) =>
	new Promise((resolve, reject) => {
		const child = execFile(
			file,
			args,
			{
				timeout: timeoutMs,
				maxBuffer: MAX_AUDIO_BYTES,
				encoding: "buffer",
				windowsHide: true,
				shell: false,
			},
			(error, stdout, stderr) => {
				if (error) {
					const killed = (error as { killed?: boolean }).killed;
					reject(
						new TtsError(
							killed ? "TIMEOUT" : "PROVIDER_FAILED",
							killed
								? "The speech engine took too long"
								: `The speech engine failed: ${String(stderr ?? "").slice(0, 300) || error.message}`,
						),
					);
				} else resolve(stdout as Buffer);
			},
		);
		child.stdin?.end(input, "utf8");
	});

const isWav = (bytes: Uint8Array) =>
	bytes.length > 44 &&
	String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
	String.fromCharCode(...bytes.slice(8, 12)) === "WAVE";

async function viaCommand({
	spec,
	request,
	run,
}: {
	spec: CommandSpec;
	request: TtsRequest;
	run: RunCommand;
}): Promise<Uint8Array> {
	const dir = await mkdtemp(join(tmpdir(), "opencut-tts-"));
	const out = join(dir, "speech.wav");
	try {
		const stdout = await run({
			file: spec.file,
			args: fillArgs({ args: spec.args, out, voice: request.voice }),
			input: request.text,
			timeoutMs: TIMEOUT_MS,
		});
		const bytes =
			spec.output === "file"
				? new Uint8Array(await readFile(out).catch(() => Buffer.alloc(0)))
				: new Uint8Array(stdout);
		if (!isWav(bytes))
			throw new TtsError(
				"PROVIDER_FAILED",
				"The speech engine did not produce a WAV file",
			);
		return bytes;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function viaOpenAI({
	settings,
	request,
	fetchImpl,
}: {
	settings: OpenAISettings;
	request: TtsRequest;
	fetchImpl: typeof fetch;
}): Promise<Uint8Array> {
	let response: Response;
	try {
		response = await fetchImpl(`${settings.baseURL}/audio/speech`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${settings.apiKey}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				model: settings.model,
				voice: request.voice || settings.voice,
				input: request.text,
				response_format: "wav",
				...(request.speed ? { speed: request.speed } : {}),
			}),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch {
		throw new TtsError("PROVIDER_FAILED", "Could not reach the speech API");
	}
	if (!response.ok)
		// Status only: provider error bodies can echo request details.
		throw new TtsError(
			"PROVIDER_FAILED",
			`The speech API answered ${response.status}`,
		);
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (!isWav(bytes))
		throw new TtsError(
			"PROVIDER_FAILED",
			"The speech API did not return WAV audio",
		);
	return bytes;
}

export async function synthesize({
	request,
	env = process.env,
	run = runCommand,
	fetchImpl = fetch,
	platform,
	exists,
}: {
	request: TtsRequest;
	env?: Env;
	run?: RunCommand;
	fetchImpl?: typeof fetch;
	platform?: NodeJS.Platform;
	exists?: (path: string) => boolean;
}): Promise<{ bytes: Uint8Array; provider: TtsProviderId }> {
	const text = request.text?.trim() ?? "";
	if (!text || text.length > MAX_TTS_TEXT)
		throw new TtsError(
			"INVALID_INPUT",
			`Text must be 1–${MAX_TTS_TEXT} characters`,
		);
	if (request.voice && !/^[\w .+:@()-]{1,80}$/u.test(request.voice))
		throw new TtsError("INVALID_INPUT", "Voice id has unsupported characters");
	if (
		request.speed !== undefined &&
		!(request.speed >= 0.5 && request.speed <= 2)
	)
		throw new TtsError("INVALID_INPUT", "speed must be 0.5–2");
	const clean = { ...request, text };
	const order: TtsProviderId[] = request.provider
		? [request.provider]
		: ["command", "system", "openai"];
	for (const id of order) {
		if (id === "command") {
			const spec = customCommand({ env });
			if (spec)
				return {
					bytes: await viaCommand({ spec, request: clean, run }),
					provider: id,
				};
		} else if (id === "system") {
			const spec = systemCommand({ env, platform, exists });
			if (spec)
				return {
					bytes: await viaCommand({ spec, request: clean, run }),
					provider: id,
				};
		} else if (id === "openai") {
			const settings = openAISettings({ env });
			if (settings)
				return {
					bytes: await viaOpenAI({ settings, request: clean, fetchImpl }),
					provider: id,
				};
		}
	}
	throw new TtsError(
		"NO_PROVIDER",
		request.provider
			? `The ${request.provider} speech provider is not configured`
			: "No speech engine is configured. Install espeak-ng, set TTS_COMMAND (e.g. Piper) or TTS_OPENAI_MODEL.",
	);
}
