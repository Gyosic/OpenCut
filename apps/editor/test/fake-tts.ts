#!/usr/bin/env bun
/**
 * Stand-in speech engine for tests (T4.7): reads text on stdin and writes a
 * 16-bit mono WAV, a 440 Hz tone 0.3 s + 0.06 s per character long (max
 * 10 s), to the path in argv[2] or to stdout. Text containing "[fail]"
 * exits with an error, like a broken engine.
 */
const text = await new Response(Bun.stdin.stream()).text();
if (text.includes("[fail]")) {
	process.stderr.write("fake-tts: engine crashed\n");
	process.exit(2);
}
const rate = 22050;
const seconds = Math.min(10, 0.3 + 0.06 * text.trim().length);
const count = Math.round(seconds * rate);
const bytes = new Uint8Array(44 + count * 2);
const view = new DataView(bytes.buffer);
const tag = (offset: number, value: string) => {
	for (let i = 0; i < 4; i++) view.setUint8(offset + i, value.charCodeAt(i));
};
tag(0, "RIFF");
view.setUint32(4, 36 + count * 2, true);
tag(8, "WAVE");
tag(12, "fmt ");
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 1, true);
view.setUint32(24, rate, true);
view.setUint32(28, rate * 2, true);
view.setUint16(32, 2, true);
view.setUint16(34, 16, true);
tag(36, "data");
view.setUint32(40, count * 2, true);
for (let i = 0; i < count; i++)
	view.setInt16(
		44 + i * 2,
		Math.round(0.3 * 32767 * Math.sin((2 * Math.PI * 440 * i) / rate)),
		true,
	);
const out = process.argv[2];
if (out) await Bun.write(out, bytes);
else process.stdout.write(bytes);
export {};
