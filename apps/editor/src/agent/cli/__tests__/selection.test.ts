import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { buildCodexArgs, parseCodexStreamLine } from "../codex-cli";
import { cliStatus } from "../server";
import { modelIdSchema } from "../models";
import { runClaudeCliTurn } from "../claude-cli";
import { POST } from "@/app/api/agent/cli/turn/route";
import { GET } from "@/app/api/agent/config/route";

const cwd = join(import.meta.dir, "../../../..");
const fake = join(cwd, "test/fake-codex.ts");

describe("CLI connection and model selection", () => {
	test("Codex excludes user config, shell, images, web and extra MCP servers", () => {
		const args = buildCodexArgs({
			bunPath: "/b/bun",
			scriptPath: "/r/mcp.ts",
			editorUrl: "http://localhost:3000",
			model: "chosen-model",
		});
		expect(args).toContain("--ignore-user-config");
		expect(args).toContain("--ignore-rules");
		expect(args).toContain('approval_policy="never"');
		expect(args).toContain('sandbox_mode="read-only"');
		expect(args).toContain("features.shell_tool=false");
		expect(args).toContain("features.view_image=false");
		expect(args).toContain('web_search="disabled"');
		expect(args).toContain("--model");
		expect(args).toContain("chosen-model");
		expect(args.at(-1)).toBe("-");
		const resumed = buildCodexArgs({
			bunPath: "/b",
			scriptPath: "/m",
			editorUrl: "http://localhost:3000",
			resumeSessionId: "session",
		});
		expect(resumed.slice(0, 2)).toEqual(["exec", "resume"]);
		expect(resumed.slice(-2)).toEqual(["session", "-"]);
	});

	test("Codex JSONL maps text, MCP calls, tool failure and failed turns", () => {
		const parse = (event: unknown) =>
			parseCodexStreamLine({ line: JSON.stringify(event) });
		expect(parse({ type: "thread.started", thread_id: "id" })).toEqual([
			{ type: "session", sessionId: "id" },
		]);
		expect(
			parse({
				type: "item.completed",
				item: { type: "agent_message", text: "안녕" },
			}),
		).toEqual([{ type: "text", text: "안녕" }]);
		const item = {
			id: "t",
			type: "mcp_tool_call",
			server: "opencut",
			tool: "add_text",
		};
		expect(parse({ type: "item.started", item })).toEqual([
			{ type: "tool_use", id: "t", name: "mcp__opencut__add_text" },
		]);
		expect(
			parse({
				type: "item.completed",
				item: { ...item, status: "completed", result: { isError: true } },
			}),
		).toEqual([{ type: "tool_result", toolUseId: "t", isError: true }]);
		expect(
			parse({ type: "turn.failed", error: { message: "bad model" } }),
		).toEqual([{ type: "error", code: "CLI_FAILED", message: "bad model" }]);
		expect(parse({ type: "turn.completed" })).toEqual([
			{ type: "done", isError: false },
		]);
		expect(parse(null)).toEqual([]);
		expect(parseCodexStreamLine({ line: "invalid" })).toEqual([]);
	});

	test("probes local login and returns only public status/model information", async () => {
		const env = {
			...process.env,
			CODEX_CLI_PATH: fake,
			CODEX_CLI_MODEL: "chosen-model",
			CODEX_CLI_MODELS: "another-model,bad model,chosen-model",
			OPENAI_API_KEY: "secret",
		};
		expect(await cliStatus({ provider: "codex", env, cwd })).toEqual({
			available: true,
			auth: "authenticated",
			account: { email: "codex@example.test", plan: "plus" },
			model: "chosen-model",
			models: ["chosen-model", "another-model"],
		});
		expect(
			await cliStatus({
				provider: "codex",
				env: { ...env, CODEX_CLI_PATH: "/missing" },
				cwd,
			}),
		).toMatchObject({ available: false, auth: "unknown" });
		expect(
			await cliStatus({
				provider: "claude",
				env: { ...env, CLAUDE_CLI_PATH: join(cwd, "test/fake-claude.ts") },
				cwd,
			}),
		).toMatchObject({ available: true, auth: "authenticated" });
	});

	test("API-key-only CLI login is not presented or run as a subscription", async () => {
		const env = {
			...process.env,
			CODEX_CLI_PATH: fake,
			FAKE_CODEX_AUTH: "api_key",
		};
		expect((await cliStatus({ provider: "codex", env, cwd })).auth).toBe(
			"signed_out",
		);
		const savedPath = process.env.CODEX_CLI_PATH;
		const savedAuth = process.env.FAKE_CODEX_AUTH;
		try {
			process.env.CODEX_CLI_PATH = fake;
			process.env.FAKE_CODEX_AUTH = "signed_out";
			const response = await POST(
				new Request("http://localhost:3000/api/agent/cli/turn", {
					method: "POST",
					headers: {
						host: "localhost:3000",
						"content-type": "application/json",
					},
					body: JSON.stringify({ message: "hi", provider: "codex" }),
				}),
			);
			expect(response.status).toBe(401);
			expect(await response.json()).toMatchObject({
				code: "CLI_NOT_AUTHENTICATED",
			});
		} finally {
			if (savedPath === undefined) delete process.env.CODEX_CLI_PATH;
			else process.env.CODEX_CLI_PATH = savedPath;
			if (savedAuth === undefined) delete process.env.FAKE_CODEX_AUTH;
			else process.env.FAKE_CODEX_AUTH = savedAuth;
		}
	});

	test("runs Codex JSONL through the shared cancellation/process boundary", async () => {
		const events = [];
		for await (const event of runClaudeCliTurn({
			claudePath: fake,
			args: ["exec", "--model", "selected"],
			message: "안녕",
			parseLine: parseCodexStreamLine,
		}))
			events.push(event);
		expect(events.map((event) => event.type)).toEqual([
			"session",
			"text",
			"done",
		]);
		expect(events[1]).toMatchObject({
			text: "Codex: 안녕 (resume=false, model=selected)",
		});
	});

	test("rejects invalid model/provider and remote config requests before spawning", async () => {
		for (const body of [
			{ message: "hi", model: "--bad flag" },
			{ message: "hi", provider: "other" },
		]) {
			const response = await POST(
				new Request("http://localhost:3000/api/agent/cli/turn", {
					method: "POST",
					headers: {
						host: "localhost:3000",
						"content-type": "application/json",
					},
					body: JSON.stringify(body),
				}),
			);
			expect(response.status).toBe(400);
		}
		expect(
			(
				await GET(
					new Request("http://evil.test/api/agent/config", {
						headers: { host: "evil.test" },
					}),
				)
			).status,
		).toBe(403);
		for (const value of ["--model", "a b", "a\nb", "", "a".repeat(129)])
			expect(modelIdSchema.safeParse(value).success).toBe(false);
	});
});
