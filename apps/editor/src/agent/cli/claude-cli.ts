import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { CliChatEvent } from "./protocol";

/**
 * Server-side runner for the built-in chat's "Claude CLI" mode (D-018).
 * Runs the user's own logged-in Claude Code CLI (`claude -p`) with only the
 * OpenCut MCP server, so chat in the editor uses the user's subscription and
 * edits through the same MCP bridge as an external Claude session.
 */

export const CLI_CHAT_PROMPT = `You are the chat panel inside the OpenCut video editor. The user types in a narrow side panel next to the timeline and sees your replies there.
Use only the opencut tools to read and edit the open project. You have no other tools and no file access.
Keep replies short and in the user's language. For destructive or larger edits, create an edit plan, summarize its preview, and apply it only after the user agrees. The plan also appears under the chat input with Apply and Discard buttons, so tell the user they can press Apply there or reply to have you apply it.`;

export function isExecutable(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** Finds an executable on PATH (plus common install dirs), like `which`. */
export function findExecutable({
	name,
	extraDirs = [],
	env = process.env,
}: {
	name: string;
	extraDirs?: string[];
	env?: NodeJS.ProcessEnv;
}): string | null {
	const dirs = [...(env.PATH ?? "").split(delimiter), ...extraDirs].filter(
		Boolean,
	);
	for (const dir of dirs) {
		const candidate = join(dir, name);
		if (isExecutable(candidate)) return candidate;
	}
	return null;
}

export function findClaudeCli({
	env = process.env,
}: {
	env?: NodeJS.ProcessEnv;
} = {}): string | null {
	if (env.CLAUDE_CLI_PATH) {
		return isExecutable(env.CLAUDE_CLI_PATH) ? env.CLAUDE_CLI_PATH : null;
	}
	return findExecutable({
		name: "claude",
		extraDirs: [
			join(homedir(), ".local/bin"),
			join(homedir(), ".claude/local"),
		],
		env,
	});
}

export function findBun({
	env = process.env,
}: {
	env?: NodeJS.ProcessEnv;
} = {}): string | null {
	if (process.versions.bun) return process.execPath;
	return findExecutable({
		name: "bun",
		extraDirs: [join(homedir(), ".bun/bin")],
		env,
	});
}

/** Arguments for one non-interactive CLI turn. The message goes on stdin. */
export function buildClaudeArgs({
	mcpConfig,
	resumeSessionId,
	model,
}: {
	mcpConfig: string;
	resumeSessionId?: string;
	model?: string;
}): string[] {
	return [
		"-p",
		"--output-format",
		"stream-json",
		"--verbose",
		// No built-in tools (no shell, no file access): only the editor.
		"--tools",
		"",
		"--strict-mcp-config",
		"--mcp-config",
		mcpConfig,
		"--allowedTools",
		"mcp__opencut",
		// Skip the user's hooks/plugins settings: faster and side-effect free.
		"--setting-sources",
		"",
		"--append-system-prompt",
		CLI_CHAT_PROMPT,
		...(model ? ["--model", model] : []),
		...(resumeSessionId ? ["--resume", resumeSessionId] : []),
	];
}

export function opencutMcpConfig({
	bunPath,
	scriptPath,
	editorUrl,
}: {
	bunPath: string;
	scriptPath: string;
	editorUrl: string;
}): string {
	return JSON.stringify({
		mcpServers: {
			opencut: {
				command: bunPath,
				args: [scriptPath],
				env: { OPENCUT_URL: editorUrl },
			},
		},
	});
}

/**
 * Child environment: never pass an API key, so the CLI uses the user's
 * logged-in subscription rather than billing the key from .env.local.
 */
export function cliEnvironment({
	env = process.env,
}: {
	env?: NodeJS.ProcessEnv;
} = {}): NodeJS.ProcessEnv {
	const child: NodeJS.ProcessEnv = { ...env };
	for (const key of [
		"ANTHROPIC_API_KEY",
		"ANTHROPIC_AUTH_TOKEN",
		"ANTHROPIC_BASE_URL",
		"OPENAI_API_KEY",
		"CLAUDE_CLI_PATH",
		"CODEX_API_KEY",
		"OPENAI_BASE_URL",
		"CODEX_CLI_PATH",
	]) {
		delete child[key];
	}
	return child;
}

/** Maps one stream-json line of the CLI to chat events (unknown lines → none). */
export function parseClaudeStreamLine({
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
	const message = event.message as { content?: unknown } | undefined;
	const content = Array.isArray(message?.content)
		? (message.content as Array<Record<string, unknown>>)
		: [];

	switch (event.type) {
		case "system":
			return event.subtype === "init" && typeof event.session_id === "string"
				? [
						{
							type: "session",
							sessionId: event.session_id,
							...(typeof event.model === "string"
								? { model: event.model }
								: {}),
						},
					]
				: [];
		case "assistant":
			return content.flatMap((block): CliChatEvent[] => {
				if (
					block.type === "text" &&
					typeof block.text === "string" &&
					block.text
				) {
					return [{ type: "text", text: block.text }];
				}
				if (block.type === "tool_use" && typeof block.name === "string") {
					return [
						{ type: "tool_use", id: String(block.id ?? ""), name: block.name },
					];
				}
				return [];
			});
		case "user":
			return content.flatMap((block): CliChatEvent[] =>
				block.type === "tool_result"
					? [
							{
								type: "tool_result",
								toolUseId: String(block.tool_use_id ?? ""),
								isError: block.is_error === true,
							},
						]
					: [],
			);
		case "result":
			return [
				{
					type: "done",
					...(typeof event.session_id === "string"
						? { sessionId: event.session_id }
						: {}),
					isError: event.is_error === true,
					...(typeof event.subtype === "string"
						? { subtype: event.subtype }
						: {}),
					...(typeof event.result === "string" ? { result: event.result } : {}),
				},
			];
		default:
			return [];
	}
}

/** Working directory with nothing in it, so the CLI reads no project files. */
export function chatWorkingDirectory(): string {
	const dir = join(tmpdir(), "opencut-claude-chat");
	if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
	return dir;
}

const CLI_SLOT_KEY = Symbol.for("opencut.agent.cliSlot");
/** Shared process slot for chat and account changes, including across tabs. */
export function acquireCliSlot(): (() => void) | null {
	// Next bundles routes independently; auth and chat must share this lock.
	const store = globalThis as typeof globalThis & { [CLI_SLOT_KEY]?: boolean };
	if (store[CLI_SLOT_KEY]) return null;
	store[CLI_SLOT_KEY] = true;
	return () => {
		store[CLI_SLOT_KEY] = false;
	};
}

/**
 * Runs one message through the CLI and yields chat events. Aborting `signal`
 * kills the CLI. Only one run at a time (the editor has one chat).
 */
export async function* runClaudeCliTurn({
	claudePath,
	args,
	message,
	signal,
	env,
	cwd,
	timeoutMs = 10 * 60_000,
	parseLine = parseClaudeStreamLine,
}: {
	claudePath: string;
	args: string[];
	message: string;
	signal?: AbortSignal;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	timeoutMs?: number;
	parseLine?: (input: { line: string }) => CliChatEvent[];
}): AsyncGenerator<CliChatEvent> {
	const release = acquireCliSlot();
	if (!release) {
		yield {
			type: "error",
			code: "BUSY",
			message: "Another chat message is still running",
		};
		return;
	}
	const child = spawn(claudePath, args, {
		cwd,
		env: env ?? cliEnvironment(),
		stdio: ["pipe", "pipe", "pipe"],
	});
	let timedOut = false;
	const kill = () => {
		if (child.exitCode === null && child.signalCode === null)
			child.kill("SIGTERM");
	};
	const timer = setTimeout(() => {
		timedOut = true;
		kill();
	}, timeoutMs);
	signal?.addEventListener("abort", kill, { once: true });

	let stderr = "";
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (chunk: string) => {
		stderr = (stderr + chunk).slice(-4000);
	});
	const exited = new Promise<number | null>((resolve) => {
		child.on("close", (code) => resolve(code));
		child.on("error", () => resolve(-1));
	});
	child.stdin.on("error", () => {});
	child.stdin.end(message);

	let sawDone = false;
	try {
		let buffer = "";
		child.stdout.setEncoding("utf8");
		for await (const chunk of child.stdout as AsyncIterable<string>) {
			buffer += chunk;
			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const line = buffer.slice(0, newline).trim();
				buffer = buffer.slice(newline + 1);
				if (line) {
					for (const event of parseLine({ line })) {
						if (event.type === "done") sawDone = true;
						yield event;
					}
				}
				newline = buffer.indexOf("\n");
			}
		}
		if (buffer.trim()) {
			for (const event of parseLine({ line: buffer.trim() })) {
				if (event.type === "done") sawDone = true;
				yield event;
			}
		}
		const code = await exited;
		if (signal?.aborted) return;
		if (timedOut) {
			yield {
				type: "error",
				code: "TIMEOUT",
				message: "The AI CLI took too long",
			};
		} else if (!sawDone) {
			yield {
				type: "error",
				code: "CLI_FAILED",
				message:
					stderr.trim().split("\n").slice(-3).join(" ") ||
					`The AI CLI exited with code ${code}`,
			};
		}
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", kill);
		kill();
		release();
	}
}
