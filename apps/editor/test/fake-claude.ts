#!/usr/bin/env bun
/**
 * Stand-in for the `claude` CLI in tests (D-018): prints stream-json like
 * `claude -p --output-format stream-json`. FAKE_CLAUDE_MODE selects:
 *   ok    reply with text (default)
 *   edit  call the editor through the MCP bridge (add_text) like a real tool
 *   hang  start, then never finish (for stop/cancel tests)
 *   fail  print to stderr and exit 2 without a result
 * A message starting with "[mode]" overrides FAKE_CLAUDE_MODE.
 */
const args = process.argv.slice(2);
if (args[0] === "auth") {
	if (args[1] === "login") {
		console.log("https://claude.ai/oauth/authorize?state=test-state");
		await Bun.sleep(100);
	} else if (args[1] === "status")
		console.log(
			JSON.stringify({
				loggedIn: true,
				authMethod: "claude.ai",
				email: "claude@example.test",
				subscriptionType: "max",
			}),
		);
	process.exit(0);
}
const message = (await new Response(Bun.stdin.stream()).text()).trim();
// A "[mode]" prefix in the message overrides the env (used by E2E).
const mode =
	message.match(/^\[(\w+)\]/)?.[1] ?? process.env.FAKE_CLAUDE_MODE ?? "ok";
const resumeIndex = args.indexOf("--resume");
const sessionId =
	resumeIndex >= 0
		? args[resumeIndex + 1]
		: "11111111-1111-4111-8111-111111111111";
const emit = (event: unknown) => console.log(JSON.stringify(event));

if (mode === "fail") {
	console.error("Not logged in. Run claude to log in.");
	process.exit(2);
}

emit({ type: "system", subtype: "init", session_id: sessionId, model: "fake" });
emit({ type: "rate_limit_event", rate_limit_info: {} });

if (mode === "hang") {
	emit({
		type: "assistant",
		message: { content: [{ type: "text", text: "생각 중" }] },
	});
	await new Promise(() => {});
}

if (mode === "edit") {
	const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
	const url = config.mcpServers.opencut.env.OPENCUT_URL;
	emit({
		type: "assistant",
		message: {
			content: [
				{
					type: "tool_use",
					id: "toolu_1",
					name: "mcp__opencut__add_text",
					input: {},
				},
			],
		},
	});
	const response = await fetch(`${url}/api/agent/bridge/call`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			type: "tool",
			name: "add_text",
			input: { text: message.slice(0, 40), start: 0, duration: 3 },
		}),
	});
	const body = (await response.json()) as {
		delivered: boolean;
		result?: { ok: boolean };
	};
	emit({
		type: "user",
		message: {
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					is_error: !(body.delivered && body.result?.ok),
				},
			],
		},
	});
}

const reply = `받음: ${message} (resume=${resumeIndex >= 0})`;
emit({
	type: "assistant",
	message: { content: [{ type: "text", text: reply }] },
});
emit({
	type: "result",
	subtype: "success",
	is_error: false,
	result: reply,
	session_id: sessionId,
});

export {};
