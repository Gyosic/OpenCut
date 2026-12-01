import { z } from "zod";
import type { EditorCore } from "@/core";
import { AgentNoChange, AgentToolError } from "./errors";
import { AgentTransactionCommand } from "./transaction";
import type {
	AgentToolCall,
	AgentToolDefinition,
	AgentToolResult,
	AnyAgentTool,
	EditTool,
} from "./types";

export interface AgentEditBatchResult {
	ok: boolean;
	label: string;
	/** Per-call outputs, in order. Present only when every call succeeded. */
	outputs?: unknown[];
	changed: boolean;
	/** Set on failure: which call failed and why. Nothing was applied. */
	failedIndex?: number;
	error?: { code: string; message: string; details?: Record<string, unknown> };
	revision: number;
}

/**
 * Validated, transactional entry point for every agent edit. The model never
 * touches EditorCore directly: input is schema-checked, edits run inside an
 * `AgentTransactionCommand`, and failures come back as structured errors.
 */
export class AgentToolRegistry {
	private readonly tools = new Map<string, AnyAgentTool>();

	constructor(tools: AnyAgentTool[]) {
		this.register(tools);
	}

	get(name: string): AnyAgentTool | undefined {
		return this.tools.get(name);
	}

	list(): AnyAgentTool[] {
		return [...this.tools.values()];
	}

	definitions(): AgentToolDefinition[] {
		return this.list().map((tool) => ({
			name: tool.name,
			description: tool.description,
			kind: tool.kind,
			inputSchema: z.toJSONSchema(tool.input, {
				io: "input",
				unrepresentable: "any",
			}) as Record<string, unknown>,
		}));
	}

	/**
	 * Run one tool call. Edit tools become one undo-history entry.
	 * `expectedRevision`, when given, rejects edits planned against a timeline
	 * that has changed since (e.g. the user edited while the model was thinking).
	 */
	execute({
		editor,
		call,
		expectedRevision,
	}: {
		editor: EditorCore;
		call: AgentToolCall;
		expectedRevision?: number;
	}): AgentToolResult {
		const tool = this.tools.get(call.name);
		if (!tool) {
			return this.failure({
				editor,
				tool: call.name,
				error: new AgentToolError({
					code: "UNKNOWN_TOOL",
					message: `Unknown tool "${call.name}"`,
					details: { available: [...this.tools.keys()] },
				}),
			});
		}

		try {
			const input = parseInput({ tool, input: call.input });
			if (tool.kind === "read" || tool.kind === "job") {
				if (tool.kind === "job") assertRevision({ editor, expectedRevision });
				const output = tool.run({ editor, input });
				return this.success({
					editor,
					tool: tool.name,
					output,
					changed: false,
				});
			}

			assertRevision({ editor, expectedRevision });

			if (tool.kind === "history") {
				const output = tool.run({ editor, input });
				return this.success({ editor, tool: tool.name, output, changed: true });
			}

			let output: unknown;
			const command = new AgentTransactionCommand({
				label: tool.name,
				body: (tx) => {
					output = tool.run({ editor, input, tx });
				},
			});
			try {
				editor.command.execute({ command });
			} catch (error) {
				if (error instanceof AgentNoChange) {
					return this.success({
						editor,
						tool: tool.name,
						output: output ?? { message: error.message },
						changed: false,
					});
				}
				throw error;
			}
			return this.success({ editor, tool: tool.name, output, changed: true });
		} catch (error) {
			return this.failure({ editor, tool: tool.name, error });
		}
	}

	/**
	 * Run several edit calls as ONE transaction: all succeed and form a single
	 * undo step, or the first failure rolls everything back. Used to apply an
	 * edit plan or a multi-step instruction atomically.
	 */
	executeEditBatch({
		editor,
		label,
		calls,
		expectedRevision,
		onCommand,
	}: {
		editor: EditorCore;
		label: string;
		calls: AgentToolCall[];
		expectedRevision?: number;
		/** Receives the history entry's command (used by edit plans for rollback). */
		onCommand?: (command: AgentTransactionCommand) => void;
	}): AgentEditBatchResult {
		const prepared = this.prepareBatch({ calls });
		if (!prepared.ok) {
			return this.batchFailure({
				editor,
				label,
				index: prepared.index,
				error: prepared.error,
			});
		}

		try {
			assertRevision({ editor, expectedRevision });
		} catch (error) {
			return this.batchFailure({ editor, label, index: -1, error });
		}

		const batch = this.createBatchCommand({
			editor,
			label,
			steps: prepared.steps,
		});
		try {
			editor.command.execute({ command: batch.command });
		} catch (error) {
			if (error instanceof AgentNoChange) {
				return {
					ok: true,
					label,
					outputs: batch.outputs,
					changed: false,
					revision: editor.command.getRevision(),
				};
			}
			return this.batchFailure({
				editor,
				label,
				index: batch.currentIndex(),
				error,
			});
		}
		onCommand?.(batch.command);

		return {
			ok: true,
			label,
			outputs: batch.outputs,
			changed: true,
			revision: editor.command.getRevision(),
		};
	}

	/**
	 * Dry-run a batch: apply it, call `inspect` on the resulting state, then
	 * roll it back. Runs outside the CommandManager, so it leaves no history
	 * entry and does not change the revision. Synchronous, so the UI never
	 * renders the intermediate state.
	 */
	previewEditBatch<T>({
		editor,
		label,
		calls,
		inspect,
	}: {
		editor: EditorCore;
		label: string;
		calls: AgentToolCall[];
		inspect: () => T;
	}):
		| { ok: true; changed: boolean; result?: T; outputs: unknown[] }
		| (AgentEditBatchResult & { ok: false }) {
		const prepared = this.prepareBatch({ calls });
		if (!prepared.ok) {
			return this.batchFailure({
				editor,
				label,
				index: prepared.index,
				error: prepared.error,
			}) as AgentEditBatchResult & { ok: false };
		}
		let result: T | undefined;
		const batch = this.createBatchCommand({
			editor,
			label,
			steps: prepared.steps,
			afterSteps: () => {
				result = inspect();
			},
		});
		try {
			batch.command.execute();
		} catch (error) {
			if (error instanceof AgentNoChange) {
				return { ok: true, changed: false, outputs: batch.outputs };
			}
			return this.batchFailure({
				editor,
				label,
				index: batch.currentIndex(),
				error,
			}) as AgentEditBatchResult & { ok: false };
		}
		batch.command.undo();
		return { ok: true, changed: true, result, outputs: batch.outputs };
	}

	/** Adds tools after construction (e.g. tools that need the registry itself). */
	register(tools: AnyAgentTool[]): void {
		for (const tool of tools) {
			if (this.tools.has(tool.name)) {
				throw new Error(`Duplicate agent tool name: ${tool.name}`);
			}
			this.tools.set(tool.name, tool);
		}
	}

	private prepareBatch({ calls }: { calls: AgentToolCall[] }):
		| {
				ok: true;
				steps: Array<{ tool: EditTool<z.ZodType, unknown>; input: unknown }>;
		  }
		| { ok: false; index: number; error: unknown } {
		const steps: Array<{ tool: EditTool<z.ZodType, unknown>; input: unknown }> =
			[];
		for (const [index, call] of calls.entries()) {
			try {
				const tool = this.tools.get(call.name);
				if (!tool) {
					throw new AgentToolError({
						code: "UNKNOWN_TOOL",
						message: `Unknown tool "${call.name}"`,
					});
				}
				if (tool.kind !== "edit") {
					throw new AgentToolError({
						code: "UNSUPPORTED",
						message: `Tool "${call.name}" is not an edit tool and cannot be batched`,
					});
				}
				steps.push({ tool, input: parseInput({ tool, input: call.input }) });
			} catch (error) {
				return { ok: false, index, error };
			}
		}
		return { ok: true, steps };
	}

	private createBatchCommand({
		editor,
		label,
		steps,
		afterSteps,
	}: {
		editor: EditorCore;
		label: string;
		steps: Array<{ tool: EditTool<z.ZodType, unknown>; input: unknown }>;
		afterSteps?: () => void;
	}) {
		const outputs: unknown[] = [];
		let currentIndex = 0;
		const command = new AgentTransactionCommand({
			label,
			body: (tx) => {
				outputs.length = 0;
				for (const [index, entry] of steps.entries()) {
					currentIndex = index;
					try {
						outputs.push(entry.tool.run({ editor, input: entry.input, tx }));
					} catch (error) {
						// A step that legitimately changes nothing must not abort the batch.
						if (error instanceof AgentNoChange) {
							outputs.push({ message: error.message, changed: false });
							continue;
						}
						throw error;
					}
				}
				afterSteps?.();
			},
		});
		return { command, outputs, currentIndex: () => currentIndex };
	}

	private success({
		editor,
		tool,
		output,
		changed,
	}: {
		editor: EditorCore;
		tool: string;
		output: unknown;
		changed: boolean;
	}): AgentToolResult {
		return {
			ok: true,
			tool,
			output,
			changed,
			revision: editor.command.getRevision(),
		};
	}

	private failure({
		editor,
		tool,
		error,
	}: {
		editor: EditorCore;
		tool: string;
		error: unknown;
	}): AgentToolResult {
		return {
			ok: false,
			tool,
			error: toErrorPayload(error),
			revision: editor.command.getRevision(),
		};
	}

	private batchFailure({
		editor,
		label,
		index,
		error,
	}: {
		editor: EditorCore;
		label: string;
		index: number;
		error: unknown;
	}): AgentEditBatchResult {
		return {
			ok: false,
			label,
			changed: false,
			failedIndex: index,
			error: toErrorPayload(error),
			revision: editor.command.getRevision(),
		};
	}
}

function parseInput({
	tool,
	input,
}: {
	tool: AnyAgentTool;
	input: unknown;
}): unknown {
	const parsed = tool.input.safeParse(input ?? {});
	if (!parsed.success) {
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: `Invalid input for "${tool.name}": ${z.prettifyError(parsed.error)}`,
			details: { issues: parsed.error.issues },
		});
	}
	return parsed.data;
}

function assertRevision({
	editor,
	expectedRevision,
}: {
	editor: EditorCore;
	expectedRevision?: number;
}): void {
	if (expectedRevision === undefined) return;
	const current = editor.command.getRevision();
	if (current !== expectedRevision) {
		throw new AgentToolError({
			code: "STALE_REVISION",
			message:
				"The timeline changed since it was read. Re-read the timeline and plan again.",
			details: { expectedRevision, currentRevision: current },
		});
	}
}

function toErrorPayload(error: unknown): {
	code: AgentToolError["code"];
	message: string;
	details?: Record<string, unknown>;
} {
	if (error instanceof AgentToolError) {
		return { code: error.code, message: error.message, details: error.details };
	}
	if (error instanceof Error && error.message === "No active scene.") {
		return { code: "NO_PROJECT", message: "No project is open" };
	}
	return {
		code: "INTERNAL",
		message: error instanceof Error ? error.message : String(error),
	};
}
