/**
 * Long media for the performance suite (T6.1), generated on demand and
 * cached under node_modules/.cache/opencut-perf-media (Playwright empties
 * test-results on every run; nothing here is committed).
 *
 * - long-<minutes>m.webm: 640x360, 15 fps VP8. Every frame differs (hue,
 *   moving bar, frame number) so seeks and playback change the preview.
 * - long-<minutes>m.wav: mono 22.05 kHz PCM, a tone that steps every second.
 */
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

export const PERF_MEDIA_DIR = join(
	__dirname,
	"..",
	"..",
	"node_modules",
	".cache",
	"opencut-perf-media",
);

function ffmpegPath(): string {
	const root = join(homedir(), ".cache", "ms-playwright");
	const dir = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
	if (!dir)
		throw new Error(
			"Playwright ffmpeg not found (bunx playwright install ffmpeg)",
		);
	return join(root, dir, "ffmpeg-linux");
}

async function makeVideo({ path, seconds }: { path: string; seconds: number }) {
	const fps = 15;
	const width = 640;
	const height = 360;
	const temp = `${path}.part.webm`;
	const ffmpeg = spawn(
		ffmpegPath(),
		[
			"-y",
			"-loglevel",
			"error",
			"-f",
			"image2pipe",
			"-framerate",
			String(fps),
			"-c:v",
			"mjpeg",
			"-i",
			"pipe:0",
			"-c:v",
			"libvpx",
			"-deadline",
			"realtime",
			"-cpu-used",
			"8",
			"-b:v",
			"400k",
			"-g",
			String(fps * 2),
			"-pix_fmt",
			"yuv420p",
			temp,
		],
		{ stdio: ["pipe", "ignore", "pipe"] },
	);
	let stderr = "";
	ffmpeg.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	const done = new Promise<void>((resolve, reject) => {
		ffmpeg.on("error", reject);
		ffmpeg.on("close", (code) =>
			code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr}`)),
		);
	});
	const canvas = createCanvas(width, height);
	const ctx = canvas.getContext("2d");
	const total = fps * seconds;
	for (let frame = 0; frame < total; frame++) {
		ctx.fillStyle = `hsl(${(frame * 2) % 360}, 55%, 40%)`;
		ctx.fillRect(0, 0, width, height);
		ctx.fillStyle = "#fff";
		ctx.fillRect(((frame % fps) / fps) * width, height - 24, 16, 24);
		ctx.font = "bold 40px sans-serif";
		ctx.fillText(`${(frame / fps).toFixed(1)}s  #${frame}`, 24, 64);
		const jpeg = canvas.toBuffer("image/jpeg", 70);
		if (!ffmpeg.stdin.write(jpeg))
			await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
	}
	ffmpeg.stdin.end();
	await done;
	renameSync(temp, path);
}

function makeWav({ path, seconds }: { path: string; seconds: number }) {
	const rate = 22_050;
	const samples = rate * seconds;
	const data = Buffer.alloc(samples * 2);
	for (let i = 0; i < samples; i++) {
		const step = Math.floor(i / rate) % 8;
		const frequency = 220 + step * 55;
		data.writeInt16LE(
			Math.round(Math.sin((2 * Math.PI * frequency * i) / rate) * 6000),
			i * 2,
		);
	}
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + data.length, 4);
	header.write("WAVE", 8);
	header.write("fmt ", 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(rate, 24);
	header.writeUInt32LE(rate * 2, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36);
	header.writeUInt32LE(data.length, 40);
	writeFileSync(path, Buffer.concat([header, data]));
}

/** Paths of the long video and audio, generating them once. */
export async function longMedia({ minutes }: { minutes: number }) {
	mkdirSync(PERF_MEDIA_DIR, { recursive: true });
	const video = join(PERF_MEDIA_DIR, `long-${minutes}m.webm`);
	const audio = join(PERF_MEDIA_DIR, `long-${minutes}m.wav`);
	if (!existsSync(video))
		await makeVideo({ path: video, seconds: minutes * 60 });
	if (!existsSync(audio)) makeWav({ path: audio, seconds: minutes * 60 });
	return { video, audio };
}

// Bun: `bun e2e/perf/long-media.ts [minutes]` pre-generates the media.
if (typeof Bun !== "undefined" && Bun.main === __filename) {
	const minutes = Number(process.argv[2] ?? 10);
	const started = performance.now();
	void longMedia({ minutes }).then((paths) =>
		console.log(paths, `${((performance.now() - started) / 1000).toFixed(1)}s`),
	);
}
