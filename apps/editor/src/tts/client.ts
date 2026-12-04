import { MAX_TTS_TEXT, type TtsRequest, type TtsStatusResponse } from "./types";

export class TtsClientError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

export async function fetchTtsStatus(): Promise<TtsStatusResponse> {
	const response = await fetch("/api/tts", { cache: "no-store" });
	if (!response.ok) return { providers: [], defaultProvider: null };
	return (await response.json()) as TtsStatusResponse;
}

/** Ask the local server to speak `text`; resolves with WAV bytes. */
export async function requestSpeech({
	request,
	signal,
}: {
	request: TtsRequest;
	signal?: AbortSignal;
}): Promise<{ bytes: Uint8Array; provider: string }> {
	if (!request.text.trim() || request.text.length > MAX_TTS_TEXT)
		throw new TtsClientError(
			"INVALID_INPUT",
			`Text must be 1–${MAX_TTS_TEXT} characters`,
		);
	const response = await fetch("/api/tts", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(request),
		signal,
	});
	if (!response.ok) {
		const body = (await response.json().catch(() => null)) as {
			error?: { code?: string; message?: string };
		} | null;
		throw new TtsClientError(
			body?.error?.code ?? "PROVIDER_FAILED",
			body?.error?.message ?? `Speech request failed (${response.status})`,
		);
	}
	return {
		bytes: new Uint8Array(await response.arrayBuffer()),
		provider: response.headers.get("x-tts-provider") ?? "unknown",
	};
}

/** Seconds of PCM audio in a WAV file, from its fmt and data chunks. */
export function wavDuration({ bytes }: { bytes: Uint8Array }): number | null {
	if (bytes.length < 12) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (offset: number) =>
		String.fromCharCode(...bytes.slice(offset, offset + 4));
	if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
	let byteRate = 0;
	let offset = 12;
	while (offset + 8 <= bytes.length) {
		const id = tag(offset);
		let size = view.getUint32(offset + 4, true);
		if (id === "fmt " && offset + 16 <= bytes.length)
			byteRate = view.getUint32(offset + 16, true);
		if (id === "data") {
			// Streaming engines write 0 or 0xffffffff when the size is unknown.
			if (size === 0 || size === 0xffffffff || offset + 8 + size > bytes.length)
				size = bytes.length - offset - 8;
			return byteRate > 0 ? size / byteRate : null;
		}
		offset += 8 + size + (size % 2);
	}
	return null;
}
