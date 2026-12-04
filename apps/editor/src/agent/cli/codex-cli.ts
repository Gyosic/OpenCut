import { CLI_CHAT_PROMPT } from "./claude-cli";
import type { CliChatEvent } from "./protocol";

/** Isolated Codex exec: user auth is retained, user config/tools are excluded. */
export function buildCodexArgs({
	bunPath,
	scriptPath,
	editorUrl,
	model,
	resumeSessionId,
}: {
	bunPath: string;
	scriptPath: string;
	editorUrl: string;
	model?: string;
	resumeSessionId?: string;
}): string[] {
	const config: Record<string, unknown> = {
		approval_policy: "never",
		forced_login_method: "chatgpt",
		sandbox_mode: "read-only",
		"features.shell_tool": false,
		"features.view_image": false,
		"features.apps": false,
		"features.multi_agent": false,
		web_search: "disabled",
		developer_instructions: CLI_CHAT_PROMPT,
		project_doc_max_bytes: 0,
		"mcp_servers.opencut.command": bunPath,
		"mcp_servers.opencut.args": [scriptPath],
		"mcp_servers.opencut.env": { OPENCUT_URL: editorUrl },
		"mcp_servers.opencut.required": true,
	};
	// JSON string/array literals are valid TOML values. Maps need inline TOML.
	return [
		"exec",
		...(resumeSessionId ? ["resume"] : []),
		"--ignore-user-config",
		"--ignore-rules",
		"--skip-git-repo-check",
		"--json",
		...Object.entries(config).flatMap(([key, value]) => [
			"-c",
			`${key}=${
				typeof value === "object" && !Array.isArray(value)
					? `{ OPENCUT_URL = ${JSON.stringify(editorUrl)} }`
					: JSON.stringify(value)
			}`,
		]),
		...(model ? ["--model", model] : []),
		...(resumeSessionId ? [resumeSessionId] : []),
		"-",
	];
}

export function parseCodexStreamLine({
	line,
}: {
	line: string;
}): CliChatEvent[] {
	let event: Record<string, unknown>;
	try {
		event = JSON.parse(line);
	} catch {
		return [];
	}
	if (!event || typeof event !== "object") return [];
	if (event.type === "thread.started" && typeof event.thread_id === "string")
		return [{ type: "session", sessionId: event.thread_id }];
	if (event.type === "turn.completed")
		return [{ type: "done", isError: false }];
	if (event.type === "turn.failed" || event.type === "error")
		return [
			{
				type: "error",
				code: "CLI_FAILED",
				message:
					typeof (event.error as { message?: unknown } | undefined)?.message ===
					"string"
						? (event.error as { message: string }).message
						: typeof event.message === "string"
							? event.message
							: "Codex turn failed",
			},
		];
	const item = event.item as
		| {
				id?: string;
				type?: string;
				text?: string;
				server?: string;
				tool?: string;
				status?: string;
				error?: unknown;
				result?: { isError?: boolean };
		  }
		| undefined;
	if (!item || typeof item !== "object") return [];
	if (
		event.type === "item.completed" &&
		item.type === "agent_message" &&
		typeof item.text === "string"
	)
		return [{ type: "text", text: item.text }];
	if (item.type === "mcp_tool_call" && typeof item.id === "string") {
		if (event.type === "item.started")
			return [
				{
					type: "tool_use",
					id: item.id,
					name: `mcp__${item.server}__${item.tool}`,
				},
			];
		if (event.type === "item.completed")
			return [
				{
					type: "tool_result",
					toolUseId: item.id,
					isError:
						item.status === "failed" ||
						Boolean(item.error) ||
						item.result?.isError === true,
				},
			];
	}
	return [];
}
