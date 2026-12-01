import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	buildClaudeArgs,
	cliEnvironment,
	opencutMcpConfig,
	parseClaudeStreamLine,
	runClaudeCliTurn,
} from "../claude-cli";
import type { CliChatEvent } from "../protocol";

const FAKE = join(import.meta.dir, "../../../../test/fake-claude.ts");

async function collect(
	events: AsyncGenerator<CliChatEvent>,
): Promise<CliChatEvent[]> {
	const out: CliChatEvent[] = [];
	for await (const event of events) out.push(event);
	return out;
}

function run({
	mode,
	message = "안녕",
	args = [],
	signal,
	timeoutMs,
}: {
	mode: string;
	message?: string;
	args?: string[];
	signal?: AbortSignal;
	timeoutMs?: number;
}) {
	return runClaudeCliTurn({
		claudePath: FAKE,
		args,
		message,
		signal,
		timeoutMs,
		env: { ...process.env, FAKE_CLAUDE_MODE: mode },
	});
}

describe("claude CLI arguments", () => {
	test("only the OpenCut MCP server, no built-in tools, message via stdin", () => {
		const config = opencutMcpConfig({
			bunPath: "/b/bun",
			scriptPath: "/r/scripts/opencut-mcp.ts",
			editorUrl: "http://localhost:3000",
		});
		const args = buildClaudeArgs({ mcpConfig: config, resumeSessionId: "s-1" });
		const after = (flag: string) => args[args.indexOf(flag) + 1];
		expect(args[0]).toBe("-p");
		expect(after("--output-format")).toBe("stream-json");
		expect(after("--tools")).toBe("");
		expect(args).toContain("--strict-mcp-config");
		expect(after("--allowedTools")).toBe("mcp__opencut");
		expect(after("--setting-sources")).toBe("");
		expect(after("--resume")).toBe("s-1");
		expect(JSON.parse(after("--mcp-config"))).toEqual({
			mcpServers: {
				opencut: {
					command: "/b/bun",
					args: ["/r/scripts/opencut-mcp.ts"],
					env: { OPENCUT_URL: "http://localhost:3000" },
				},
			},
		});
		expect(buildClaudeArgs({ mcpConfig: config })).not.toContain("--resume");
	});

	test("the CLI never receives API keys, so it uses the subscription login", () => {
		const env = cliEnvironment({
			env: {
				PATH: "/bin",
				HOME: "/home/u",
				ANTHROPIC_API_KEY: "sk-ant-secret",
				ANTHROPIC_AUTH_TOKEN: "t",
				OPENAI_API_KEY: "sk-secret",
			} as unknown as NodeJS.ProcessEnv,
		});
		expect({ ...env }).toEqual({ PATH: "/bin", HOME: "/home/u" } as never);
	});
});

describe("parseClaudeStreamLine", () => {
	test("maps init, text, tool use/result and result lines", () => {
		const parse = (event: unknown) =>
			parseClaudeStreamLine({ line: JSON.stringify(event) });
		expect(
			parse({ type: "system", subtype: "init", session_id: "s", model: "m" }),
		).toEqual([{ type: "session", sessionId: "s", model: "m" }]);
		expect(
			parse({
				type: "assistant",
				message: {
					content: [
						{ type: "thinking", thinking: "x" },
						{ type: "text", text: "hi" },
						{ type: "tool_use", id: "t1", name: "mcp__opencut__get_timeline" },
					],
				},
			}),
		).toEqual([
			{ type: "text", text: "hi" },
			{ type: "tool_use", id: "t1", name: "mcp__opencut__get_timeline" },
		]);
		expect(
			parse({
				type: "user",
				message: {
					content: [{ type: "tool_result", tool_use_id: "t1", is_error: true }],
				},
			}),
		).toEqual([{ type: "tool_result", toolUseId: "t1", isError: true }]);
		expect(
			parse({
				type: "result",
				subtype: "error_max_turns",
				is_error: true,
				session_id: "s",
			}),
		).toEqual([
			{
				type: "done",
				sessionId: "s",
				isError: true,
				subtype: "error_max_turns",
			},
		]);
		expect(parse({ type: "rate_limit_event" })).toEqual([]);
		expect(parseClaudeStreamLine({ line: "not json" })).toEqual([]);
	});
});

describe("runClaudeCliTurn", () => {
	test("streams the CLI's events and passes the message on stdin", async () => {
		const events = await collect(run({ mode: "ok", message: "자막 넣어줘" }));
		expect(events.map((event) => event.type)).toEqual([
			"session",
			"text",
			"done",
		]);
		expect(events[1]).toEqual({
			type: "text",
			text: "받음: 자막 넣어줘 (resume=false)",
		});
	});

	test("a CLI that fails without a result reports its stderr", async () => {
		const events = await collect(run({ mode: "fail" }));
		expect(events).toEqual([
			{
				type: "error",
				code: "CLI_FAILED",
				message: "Not logged in. Run claude to log in.",
			},
		]);
	});

	test("abort stops the CLI; one run at a time", async () => {
		const controller = new AbortController();
		const events = run({ mode: "hang", signal: controller.signal });
		expect((await events.next()).value).toMatchObject({ type: "session" });
		expect((await collect(run({ mode: "ok" })))[0]).toMatchObject({
			type: "error",
			code: "BUSY",
		});
		controller.abort();
		const rest = await collect(events);
		expect(rest.every((event) => event.type !== "error")).toBe(true);
		// The slot is free again.
		expect((await collect(run({ mode: "ok" }))).at(-1)?.type).toBe("done");
	});

	test("times out a CLI that never finishes", async () => {
		const events = await collect(run({ mode: "hang", timeoutMs: 1500 }));
		expect(events.at(-1)).toMatchObject({ type: "error", code: "TIMEOUT" });
	});
});
