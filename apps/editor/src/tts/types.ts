/** Text-to-speech narration (T4.7, D-034). Shared by server and client. */

export type TtsProviderId = "command" | "system" | "openai";

export interface TtsProviderStatus {
	id: TtsProviderId;
	/** Engine name for display, e.g. "espeak-ng", "say", a model id. */
	engine: string;
	/** True when it runs on this computer (no upload, no cost). */
	local: boolean;
	/** Suggested voice ids; free text is also accepted. */
	voices: string[];
}

export interface TtsStatusResponse {
	providers: TtsProviderStatus[];
	defaultProvider: TtsProviderId | null;
}

export interface TtsRequest {
	text: string;
	provider?: TtsProviderId;
	voice?: string;
	/** 0.5–2, 1 = normal. */
	speed?: number;
}

export const MAX_TTS_TEXT = 4000;

export type TtsErrorCode =
	| "NO_PROVIDER"
	| "INVALID_INPUT"
	| "PROVIDER_FAILED"
	| "TIMEOUT";
