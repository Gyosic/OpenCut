/**
 * Events streamed (NDJSON) from POST /api/agent/cli/turn to the chat panel
 * while the local Claude Code CLI works on one message (D-018).
 */
export type CliChatEvent =
	| { type: "session"; sessionId: string; model?: string }
	| { type: "text"; text: string }
	| { type: "tool_use"; id: string; name: string }
	| { type: "tool_result"; toolUseId: string; isError: boolean }
	| {
			type: "done";
			sessionId?: string;
			isError: boolean;
			/** CLI result subtype, e.g. success, error_max_turns. */
			subtype?: string;
			result?: string;
	  }
	| { type: "error"; code: CliErrorCode; message: string };

export type CliErrorCode =
	| "CLI_NOT_FOUND"
	| "CLI_NOT_AUTHENTICATED"
	| "CLI_FAILED"
	| "BUSY"
	| "BAD_REQUEST"
	| "FORBIDDEN"
	| "TIMEOUT";

/** Tool names arrive as mcp__opencut__<tool>; the panel shows <tool>. */
export const OPENCUT_TOOL_PREFIX = "mcp__opencut__";
