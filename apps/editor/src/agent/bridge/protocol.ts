/**
 * Wire format of the MCP bridge (D-012). An external MCP client (Claude
 * Desktop, Claude Code, Codex...) calls the local `opencut-mcp` process, which
 * forwards each call to the local Next server, which relays it to the open
 * editor tab. The tab runs it through AgentToolRegistry, so MCP edits use the
 * same validation, Command path and undo history as every other edit.
 */

export type BridgeRequest = (
	| { type: "tool"; name: string; input: unknown; expectedRevision?: number }
	| {
			type: "batch";
			label: string;
			calls: Array<{ name: string; input: unknown }>;
			expectedRevision?: number;
	  }
) & { clientName?: string };

/** Server → editor tab (SSE `call` event). */
export interface BridgeCallEvent {
	callId: string;
	request: BridgeRequest;
}

/** Server → editor tab (SSE `hello` event). */
export interface BridgeHelloEvent {
	connectionId: string;
}

/** Editor tab → server (POST /api/agent/bridge/result). */
export interface BridgeResultBody {
	connectionId: string;
	callId: string;
	/** AgentToolResult or AgentEditBatchResult, JSON-serializable. */
	result: { ok: boolean } & Record<string, unknown>;
}

export type BridgeFailureCode =
	| "NO_EDITOR"
	| "EDITOR_DISCONNECTED"
	| "TIMEOUT"
	| "BAD_REQUEST"
	| "FORBIDDEN";

/** Server → MCP process (response of POST /api/agent/bridge/call). */
export type BridgeCallResponse =
	| { delivered: true; result: BridgeResultBody["result"] }
	| { delivered: false; error: { code: BridgeFailureCode; message: string } };

export interface BridgeStatus {
	editorConnected: boolean;
	pendingCalls: number;
}
