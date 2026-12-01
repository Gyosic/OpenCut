import type { z } from "zod";
import type { EditorCore } from "@/core";
import type { AgentErrorCode } from "./errors";
import type { AgentTransactionScope } from "./transaction";

/**
 * - `read`: inspects state, never mutates.
 * - `edit`: mutates the timeline through Commands inside a transaction.
 * - `history`: drives undo/redo directly.
 */
export type AgentToolKind = "read" | "edit" | "history" | "job";

interface AgentToolBase<TSchema extends z.ZodType> {
	name: string;
	/** Model-facing description: what it does, units, side effects. */
	description: string;
	input: TSchema;
}

export interface ReadTool<TSchema extends z.ZodType, TOutput>
	extends AgentToolBase<TSchema> {
	kind: "read";
	run(args: { editor: EditorCore; input: z.output<TSchema> }): TOutput;
}

export interface EditTool<TSchema extends z.ZodType, TOutput>
	extends AgentToolBase<TSchema> {
	kind: "edit";
	run(args: {
		editor: EditorCore;
		input: z.output<TSchema>;
		tx: AgentTransactionScope;
	}): TOutput;
}

export interface HistoryTool<TSchema extends z.ZodType, TOutput>
	extends AgentToolBase<TSchema> {
	kind: "history";
	run(args: { editor: EditorCore; input: z.output<TSchema> }): TOutput;
}

/** Starts/cancels tracked async work; a caption job applies a guarded Command later. */
export interface JobTool<TSchema extends z.ZodType, TOutput>
	extends AgentToolBase<TSchema> {
	kind: "job";
	run(args: { editor: EditorCore; input: z.output<TSchema> }): TOutput;
}

export type AgentTool<
	TSchema extends z.ZodType = z.ZodType,
	TOutput = unknown,
> =
	| ReadTool<TSchema, TOutput>
	| EditTool<TSchema, TOutput>
	| JobTool<TSchema, TOutput>
	| HistoryTool<TSchema, TOutput>;

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous tool lists need an erased type
export type AnyAgentTool = AgentTool<any, any>;

export interface AgentToolCall {
	name: string;
	input: unknown;
}

export interface AgentToolDefinition {
	name: string;
	description: string;
	kind: AgentToolKind;
	/** JSON Schema of the input object, for LLM tool calling. */
	inputSchema: Record<string, unknown>;
}

export interface AgentToolError {
	code: AgentErrorCode;
	message: string;
	details?: Record<string, unknown>;
}

export type AgentToolResult =
	| {
			ok: true;
			tool: string;
			output: unknown;
			/** False when the call was valid but nothing needed to change. */
			changed: boolean;
			revision: number;
	  }
	| {
			ok: false;
			tool: string;
			error: AgentToolError;
			revision: number;
	  };

export function defineReadTool<TSchema extends z.ZodType, TOutput>(
	tool: Omit<ReadTool<TSchema, TOutput>, "kind">,
): ReadTool<TSchema, TOutput> {
	return { ...tool, kind: "read" };
}

export function defineJobTool<TSchema extends z.ZodType, TOutput>(
	tool: Omit<JobTool<TSchema, TOutput>, "kind">,
): JobTool<TSchema, TOutput> {
	return { ...tool, kind: "job" };
}

export function defineEditTool<TSchema extends z.ZodType, TOutput>(
	tool: Omit<EditTool<TSchema, TOutput>, "kind">,
): EditTool<TSchema, TOutput> {
	return { ...tool, kind: "edit" };
}

export function defineHistoryTool<TSchema extends z.ZodType, TOutput>(
	tool: Omit<HistoryTool<TSchema, TOutput>, "kind">,
): HistoryTool<TSchema, TOutput> {
	return { ...tool, kind: "history" };
}
