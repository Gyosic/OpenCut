import type { ModelTurnErrorBody } from "../types";

type ProviderErrorCode = ModelTurnErrorBody["error"]["code"];

/** Provider failure with a client-safe message (never contains credentials). */
export class ProviderError extends Error {
	readonly code: ProviderErrorCode;
	readonly status: number;

	constructor({
		code,
		message,
		status,
	}: {
		code: ProviderErrorCode;
		message: string;
		status: number;
	}) {
		super(message);
		this.name = "ProviderError";
		this.code = code;
		this.status = status;
	}
}
