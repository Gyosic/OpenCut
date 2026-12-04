import { splitFrameResult } from "../frame-content";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
	CallToolRequestSchema,
	type CallToolResult,
	ListToolsRequestSchema,
	type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { BridgeCallResponse, BridgeRequest } from "../bridge/protocol";
import { AGENT_SYSTEM_PROMPT } from "../llm/server/system-prompt";
import type { AgentToolDefinition } from "../types";
import generatedDefinitions from "./tool-definitions.generated.json";

/** Forwards one request to the editor tab (over HTTP in production). */
export type CallEditor = (
	request: BridgeRequest,
) => Promise<BridgeCallResponse>;

export const BATCH_TOOL_NAME = "apply_edit_batch";

const MCP_INSTRUCTIONS = `${AGENT_SYSTEM_PROMPT}

MCP specifics:
- These tools edit the project open in the OpenCut editor browser tab. If a call reports NO_EDITOR, ask the user to open a project in the editor.
- Pass the revision from get_project_state or a previous edit result as expectedRevision on edit calls. A STALE_REVISION error means the user changed the timeline meanwhile: read it again before editing.
- Use ${BATCH_TOOL_NAME} for a multi-step change the user has already approved that should succeed or fail as a whole and undo in one step. When the user should review the change first, use create_edit_plan instead.`;

const REVISION_PROPERTY = {
	type: "integer",
	minimum: 0,
	description:
		"Optional. The project revision your edit is based on (from get_project_state or the last result). The call is rejected with STALE_REVISION if the timeline changed since.",
};

const definitions = generatedDefinitions as AgentToolDefinition[];
const editToolNames = definitions
	.filter((definition) => definition.kind === "edit")
	.map((definition) => definition.name);

function withRevision({
	schema,
}: {
	schema: Record<string, unknown>;
}): Tool["inputSchema"] {
	const properties = (schema.properties ?? {}) as Record<string, unknown>;
	return {
		...schema,
		type: "object",
		properties: { ...properties, expectedRevision: REVISION_PROPERTY },
	};
}

export function listMcpTools(): Tool[] {
	const tools: Tool[] = definitions.map((definition) => ({
		name: definition.name,
		description: definition.description,
		inputSchema:
			definition.kind === "read"
				? ({ ...definition.inputSchema, type: "object" } as Tool["inputSchema"])
				: withRevision({ schema: definition.inputSchema }),
		annotations: {
			readOnlyHint: definition.kind === "read",
			destructiveHint: definition.kind !== "read",
			openWorldHint: false,
		},
	}));

	tools.push({
		name: BATCH_TOOL_NAME,
		description:
			"Apply several edit tool calls as ONE transaction: either all succeed and form a single undo step, or the first failure rolls everything back and nothing changes. Only edit tools can be batched; calls run in order against the timeline as left by the previous call.",
		inputSchema: {
			type: "object",
			properties: {
				label: {
					type: "string",
					description:
						"Short description of the change, shown in undo history.",
				},
				calls: {
					type: "array",
					minItems: 1,
					maxItems: 100,
					items: {
						type: "object",
						properties: {
							name: { type: "string", enum: editToolNames },
							input: { type: "object" },
						},
						required: ["name", "input"],
					},
				},
				expectedRevision: REVISION_PROPERTY,
			},
			required: ["label", "calls"],
		},
		annotations: { destructiveHint: true, openWorldHint: false },
	});
	return tools;
}

function splitRevision({ args }: { args: Record<string, unknown> }): {
	input: Record<string, unknown>;
	expectedRevision?: number;
} {
	const { expectedRevision, ...input } = args;
	return {
		input,
		expectedRevision:
			typeof expectedRevision === "number" ? expectedRevision : undefined,
	};
}

export function toBridgeRequest({
	name,
	args,
}: {
	name: string;
	args: Record<string, unknown>;
}): BridgeRequest {
	const { input, expectedRevision } = splitRevision({ args });
	if (name === BATCH_TOOL_NAME) {
		return {
			type: "batch",
			label: typeof input.label === "string" ? input.label : "AI edit",
			calls: Array.isArray(input.calls)
				? (input.calls as Array<{ name: string; input: unknown }>)
				: [],
			expectedRevision,
		};
	}
	return { type: "tool", name, input, expectedRevision };
}

function toCallToolResult({
	response,
}: {
	response: BridgeCallResponse;
}): CallToolResult {
	if (!response.delivered) {
		return {
			isError: true,
			content: [
				{
					type: "text",
					text: JSON.stringify({ ok: false, error: response.error }),
				},
			],
		};
	}
	const { result, images } = splitFrameResult({ result: response.result });
	return {
		isError: !result.ok,
		content: [
			{ type: "text", text: JSON.stringify(result) },
			...images.map((image) => ({ type: "image" as const, ...image })),
		],
	};
}

export function createEditorMcpServer({
	callEditor,
	version = "0.1.0",
}: {
	callEditor: CallEditor;
	version?: string;
}): Server {
	const server = new Server(
		{ name: "opencut-editor", version },
		{ capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS },
	);

	server.setRequestHandler(ListToolsRequestSchema, () => ({
		tools: listMcpTools(),
	}));

	server.setRequestHandler(CallToolRequestSchema, async (request) => {
		const bridgeRequest = toBridgeRequest({
			name: request.params.name,
			args: (request.params.arguments ?? {}) as Record<string, unknown>,
		});
		const clientName = server.getClientVersion()?.name?.slice(0, 128);
		try {
			return toCallToolResult({
				response: await callEditor({
					...bridgeRequest,
					...(clientName ? { clientName } : {}),
				}),
			});
		} catch (error) {
			return toCallToolResult({
				response: {
					delivered: false,
					error: {
						code: "EDITOR_DISCONNECTED",
						message: `Could not reach the OpenCut server: ${
							error instanceof Error ? error.message : String(error)
						}. Is "bun run dev" (or "bun run start") running?`,
					},
				},
			});
		}
	});

	return server;
}

/** HTTP forwarder used by the stdio entry point. */
export function createHttpCallEditor({
	baseUrl,
	fetchImpl = fetch,
	timeoutMs = 35_000,
}: {
	baseUrl: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}): CallEditor {
	return async (request) => {
		const response = await fetchImpl(`${baseUrl}/api/agent/bridge/call`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(request),
			signal: AbortSignal.timeout(timeoutMs),
		});
		return (await response.json()) as BridgeCallResponse;
	};
}
