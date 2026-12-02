import { sceneJobs } from "@/vision/scene-jobs";
import { MAX_REQUEST_IMAGES, splitFrameResult } from "../frame-content";
import type { EditorCore } from "@/core";
import type { AgentToolRegistry } from "../registry";
import type { AgentToolResult } from "../types";
import type {
	AgentMessage,
	AgentToolCallRequest,
	AgentToolResultMessage,
	AgentToolSpec,
	ModelTurn,
	ModelTurnErrorBody,
} from "../llm/types";

/** One model turn, injected so tests (and future transports) need no server. */
export type CallModel = (args: {
	messages: AgentMessage[];
	tools: AgentToolSpec[];
	signal?: AbortSignal;
}) => Promise<ModelTurn>;

export type AgentRunStatus =
	/** The model answered without asking for more tools. */
	| "completed"
	/** The user cancelled. Tool calls already applied stay applied (undoable). */
	| "cancelled"
	/** The model kept calling tools past `maxIterations`. */
	| "iteration_limit"
	/** The reply was cut off; its tool calls were NOT run (they may be truncated). */
	| "max_tokens"
	/** The model refused; its tool calls were NOT run. */
	| "refusal"
	/** The model request failed (not configured, auth, rate limit, network…). */
	| "error";

export type AgentRunErrorCode =
	| ModelTurnErrorBody["error"]["code"]
	| "NETWORK"
	| "BAD_RESPONSE";

export class AgentRunError extends Error {
	readonly code: AgentRunErrorCode;
	constructor({ code, message }: { code: AgentRunErrorCode; message: string }) {
		super(message);
		this.name = "AgentRunError";
		this.code = code;
	}
}

export type AgentRunEvent =
	| { type: "model_request"; iteration: number }
	| {
			type: "assistant";
			iteration: number;
			text: string;
			toolCalls: AgentToolCallRequest[];
	  }
	| {
			type: "tool_result";
			iteration: number;
			call: AgentToolCallRequest;
			result: AgentToolResult;
	  };

export interface AgentRunResult {
	status: AgentRunStatus;
	/**
	 * The whole conversation after this run, valid to send back on the next
	 * run: every assistant tool call has a matching tool result.
	 */
	messages: AgentMessage[];
	/** Model turns made in this run. */
	iterations: number;
	/** Final assistant text of this run (may be empty). */
	text: string;
	/** Edits that changed the project in this run, in order. */
	appliedEdits: number;
	error?: { code: AgentRunErrorCode; message: string };
}

export const DEFAULT_MAX_ITERATIONS = 12;
/** Tool output beyond this is cut so one large read cannot exhaust the context. */
export const MAX_TOOL_RESULT_CHARS = 30_000;

export function toolSpecs({
	registry,
}: {
	registry: AgentToolRegistry;
}): AgentToolSpec[] {
	return registry.definitions().map((definition) => ({
		name: definition.name,
		description: definition.description,
		inputSchema: definition.inputSchema,
	}));
}

function serializeResult({ result }: { result: AgentToolResult }): string {
	const json = JSON.stringify(result);
	if (json.length <= MAX_TOOL_RESULT_CHARS) return json;
	return `${json.slice(0, MAX_TOOL_RESULT_CHARS)}… [truncated ${json.length - MAX_TOOL_RESULT_CHARS} characters]`;
}

function cancelledResult({
	call,
	revision,
}: {
	call: AgentToolCallRequest;
	revision: number;
}): AgentToolResult {
	return {
		ok: false,
		tool: call.name,
		error: {
			code: "CANCELLED",
			message: "The user cancelled before this call ran. Nothing was changed.",
		},
		revision,
	};
}

function isAbortError(error: unknown): boolean {
	return (
		(error instanceof DOMException && error.name === "AbortError") ||
		(error instanceof Error && error.name === "AbortError")
	);
}

/**
 * Run one user request to completion in the browser: call the model, run the
 * tools it asks for through the registry (validated, one undo step each),
 * feed results back, repeat. The model never touches the editor directly.
 *
 * Safety rules:
 * - Tool calls of a `max_tokens` or `refusal` turn are never executed.
 * - Each edit carries the revision the model last saw, so an edit planned
 *   before the user changed the timeline fails with STALE_REVISION instead of
 *   overwriting the user's work.
 * - Cancelling stops before the next model request or tool call. Calls the
 *   model asked for but that did not run get a CANCELLED result so the
 *   conversation stays valid for the next request.
 * - Never throws; failures come back as `status: "error"`.
 */
export async function runAgent({
	editor,
	registry,
	callModel,
	history = [],
	userText,
	signal,
	maxIterations = DEFAULT_MAX_ITERATIONS,
	onEvent,
}: {
	editor: EditorCore;
	registry: AgentToolRegistry;
	callModel: CallModel;
	history?: AgentMessage[];
	userText: string;
	signal?: AbortSignal;
	maxIterations?: number;
	onEvent?: (event: AgentRunEvent) => void;
}): Promise<AgentRunResult> {
	const messages: AgentMessage[] = [
		...history,
		{ role: "user", text: userText },
	];
	const tools = toolSpecs({ registry });
	let iterations = 0;
	let appliedEdits = 0;
	let lastText = "";
	const finish = (
		status: AgentRunStatus,
		error?: AgentRunResult["error"],
	): AgentRunResult => ({
		status,
		messages,
		iterations,
		text: lastText,
		appliedEdits,
		...(error ? { error } : {}),
	});

	while (iterations < maxIterations) {
		if (signal?.aborted) return finish("cancelled");
		iterations++;
		// The timeline state the model is about to reason about.
		let seenRevision = editor.command.getRevision();
		onEvent?.({ type: "model_request", iteration: iterations });

		let turn: ModelTurn;
		try {
			turn = await callModel({
				messages: hydrateFrameHistory({ editor, messages }),
				tools,
				signal,
			});
		} catch (error) {
			if (signal?.aborted || isAbortError(error)) return finish("cancelled");
			if (error instanceof AgentRunError) {
				return finish("error", { code: error.code, message: error.message });
			}
			return finish("error", {
				code: "NETWORK",
				message: error instanceof Error ? error.message : String(error),
			});
		}
		lastText = turn.text;

		const unsafe =
			turn.stopReason === "max_tokens" || turn.stopReason === "refusal";
		if (unsafe || turn.toolCalls.length === 0) {
			// Keep the text only: unexecuted tool_use blocks (inside `native` too)
			// would make the next request invalid.
			if (turn.text) {
				messages.push(
					unsafe
						? { role: "assistant", text: turn.text, toolCalls: [] }
						: {
								role: "assistant",
								text: turn.text,
								toolCalls: [],
								...(turn.native ? { native: turn.native } : {}),
							},
				);
			}
			onEvent?.({
				type: "assistant",
				iteration: iterations,
				text: turn.text,
				toolCalls: [],
			});
			if (turn.stopReason === "max_tokens") return finish("max_tokens");
			if (turn.stopReason === "refusal") return finish("refusal");
			return finish("completed");
		}

		messages.push({
			role: "assistant",
			text: turn.text,
			toolCalls: turn.toolCalls,
			...(turn.native ? { native: turn.native } : {}),
		});
		onEvent?.({
			type: "assistant",
			iteration: iterations,
			text: turn.text,
			toolCalls: turn.toolCalls,
		});

		const results: AgentToolResultMessage[] = [];
		let cancelled = false;
		for (const call of turn.toolCalls) {
			cancelled ||= signal?.aborted ?? false;
			const result = cancelled
				? cancelledResult({ call, revision: editor.command.getRevision() })
				: registry.execute({
						editor,
						call: { name: call.name, input: call.input },
						expectedRevision: seenRevision,
					});
			if (result.ok && result.changed) appliedEdits++;
			// Our own edit moves the revision; later calls in this turn build on
			// it. Reads do not: calls in the same turn were planned before the
			// model saw what they returned.
			if (result.ok && result.changed) seenRevision = result.revision;
			const content = splitFrameResult({ result });
			results.push({
				toolCallId: call.id,
				content: serializeResult({ result: content.result }),
				isError: !result.ok,
				...(content.sceneFrames ? { sceneFrames: content.sceneFrames } : {}),
			});
			onEvent?.({
				type: "tool_result",
				iteration: iterations,
				call,
				result: content.result,
			});
		}
		messages.push({ role: "tool_results", results });
		if (cancelled) return finish("cancelled");
	}
	return finish("iteration_limit");
}

/**
 * Keep a long conversation under the server's message limit. Drops the
 * oldest exchanges whole, so the result still starts with a user message and
 * every tool call keeps its result.
 */
export function trimHistory({
	messages,
	maxMessages,
}: {
	messages: AgentMessage[];
	maxMessages: number;
}): AgentMessage[] {
	if (messages.length <= maxMessages) return messages;
	for (
		let start = messages.length - maxMessages;
		start < messages.length;
		start++
	) {
		if (messages[start].role === "user") return messages.slice(start);
	}
	return [];
}

/** Resolve only the newest bounded image references with consent checked on EVERY request. */
export function hydrateFrameHistory({
	editor,
	messages,
}: {
	editor: EditorCore;
	messages: AgentMessage[];
}): AgentMessage[] {
	let remaining = MAX_REQUEST_IMAGES;
	return [...messages]
		.reverse()
		.map((message): AgentMessage => {
			if (message.role !== "tool_results") return message;
			const results = [...message.results]
				.reverse()
				.map((result) => {
					const { images: _images, sceneFrames, ...textOnly } = result;
					if (!sceneFrames || sceneFrames.sceneIndexes.length > remaining)
						return textOnly;
					try {
						const output = sceneJobs({ editor }).getFrames(sceneFrames);
						remaining -= output.frames.length;
						return {
							...textOnly,
							images: output.frames.map(({ mimeType, data }) => ({
								mimeType,
								data,
							})),
						};
					} catch {
						return textOnly;
					}
				})
				.reverse();
			return { ...message, results };
		})
		.reverse();
}
