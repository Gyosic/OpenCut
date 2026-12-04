/**
 * Regenerate the frame-accuracy fixture: bun e2e/fixtures/make-frames.ts
 * frames-15fps-2s.webm: 30 frames at 15 fps, 64x36, frame k is a solid
 * colour whose red channel is k·8 and green 255−k·8. WebM stores
 * millisecond timestamps, so one frame in three starts slightly after k/15 s.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

const root = join(homedir(), ".cache", "ms-playwright");
const directory = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
if (!directory)
	throw new Error("Playwright ffmpeg is required to regenerate fixtures");
const canvas = createCanvas(64, 36);
const ctx = canvas.getContext("2d");
const frames: Buffer[] = [];
for (let frame = 0; frame < 30; frame++) {
	ctx.fillStyle = `rgb(${frame * 8}, ${255 - frame * 8}, 64)`;
	ctx.fillRect(0, 0, 64, 36);
	frames.push(canvas.toBuffer("image/jpeg", 95));
}
const result = spawnSync(
	join(root, directory, "ffmpeg-linux"),
	[
		"-y",
		"-f",
		"image2pipe",
		"-framerate",
		"15",
		"-c:v",
		"mjpeg",
		"-i",
		"pipe:0",
		"-c:v",
		"libvpx",
		"-b:v",
		"200k",
		"-g",
		"1",
		"-pix_fmt",
		"yuv420p",
		join(import.meta.dir, "frames-15fps-2s.webm"),
	],
	{ input: Buffer.concat(frames) },
);
if (result.status !== 0) throw new Error(String(result.stderr));
