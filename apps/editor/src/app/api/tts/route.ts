import { NextResponse } from "next/server";
import {
	isLoopbackSameOriginRequest,
	isSameOriginJsonRequest,
} from "@/agent/llm/server/guard";
import { synthesize, TtsError, ttsStatus } from "@/tts/server/providers";
import type { TtsRequest, TtsStatusResponse } from "@/tts/types";

export const dynamic = "force-dynamic";

/** Which speech engines are usable. Never returns keys, paths or URLs. */
export async function GET(request: Request) {
	if (!isLoopbackSameOriginRequest({ request }))
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const providers = ttsStatus();
	const body: TtsStatusResponse = {
		providers,
		defaultProvider: providers[0]?.id ?? null,
	};
	return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}

/** Text in, WAV out. Loopback + same-origin JSON only (it may spend a key). */
export async function POST(request: Request) {
	if (
		!isLoopbackSameOriginRequest({ request }) ||
		!isSameOriginJsonRequest({ request })
	)
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	let input: TtsRequest;
	try {
		input = (await request.json()) as TtsRequest;
	} catch {
		return NextResponse.json(
			{ error: { code: "INVALID_INPUT", message: "Body must be JSON" } },
			{ status: 400 },
		);
	}
	try {
		const { bytes, provider } = await synthesize({
			request: {
				text: String(input?.text ?? ""),
				provider: input?.provider,
				voice: input?.voice ? String(input.voice) : undefined,
				speed: typeof input?.speed === "number" ? input.speed : undefined,
			},
		});
		return new NextResponse(
			new Blob([bytes as BlobPart], { type: "audio/wav" }),
			{
				headers: {
					"content-type": "audio/wav",
					"cache-control": "no-store",
					"x-tts-provider": provider,
				},
			},
		);
	} catch (error) {
		const known = error instanceof TtsError;
		const code = known ? error.code : "PROVIDER_FAILED";
		return NextResponse.json(
			{
				error: {
					code,
					message: known ? error.message : "Speech synthesis failed",
				},
			},
			{
				status:
					code === "INVALID_INPUT" ? 400 : code === "NO_PROVIDER" ? 503 : 502,
			},
		);
	}
}
