import type { BridgeRequest, BridgeResultBody } from "./protocol";

export interface AgentActivityEntry {
	id: number;
	at: number;
	label: string;
	ok: boolean;
	/** True when the call changed the project (one undo step). */
	changed: boolean;
	errorCode?: string;
}

export const MAX_ACTIVITY = 30;

/** One line of AI activity for the status popover. */
export function describeActivity({
	request,
	result,
}: {
	request: BridgeRequest;
	result: BridgeResultBody["result"];
}): Omit<AgentActivityEntry, "id" | "at"> {
	const label =
		request.type === "batch"
			? `${request.label} (${request.calls.length} edits)`
			: request.name;
	const error = result.error as { code?: unknown } | undefined;
	return {
		label,
		ok: result.ok,
		changed: result.ok && result.changed === true,
		errorCode: result.ok
			? undefined
			: typeof error?.code === "string"
				? error.code
				: "ERROR",
	};
}
