export type AgentErrorCode =
	/** Input failed schema validation. */
	| "INVALID_INPUT"
	/** The user has not granted access to media images. */
	| "PERMISSION_DENIED"
	/** A referenced clip, track or media asset does not exist. */
	| "NOT_FOUND"
	/** A time or value lies outside the allowed range. */
	| "OUT_OF_RANGE"
	/** The edit would overlap another clip or break a track rule. */
	| "CONFLICT"
	/** The timeline changed since the caller read it (revision mismatch). */
	| "STALE_REVISION"
	/** No project/scene is open. */
	| "NO_PROJECT"
	/** The operation is not valid for this element/track type. */
	| "UNSUPPORTED"
	| "UNKNOWN_TOOL"
	/** The user cancelled the agent run before this call ran. */
	| "CANCELLED"
	| "INTERNAL";

export class AgentToolError extends Error {
	readonly code: AgentErrorCode;
	readonly details?: Record<string, unknown>;

	constructor({
		code,
		message,
		details,
	}: {
		code: AgentErrorCode;
		message: string;
		details?: Record<string, unknown>;
	}) {
		super(message);
		this.name = "AgentToolError";
		this.code = code;
		this.details = details;
	}
}

/**
 * Thrown by a transaction body that legitimately changed nothing. The
 * transaction is discarded (no history entry) and the call reports
 * `changed: false` instead of failing.
 */
export class AgentNoChange extends Error {
	constructor(message = "Nothing to change") {
		super(message);
		this.name = "AgentNoChange";
	}
}
