#!/usr/bin/env bun
/** Test-only Codex exec stand-in. No model request or credential access. */
const args = process.argv.slice(2);
if (args[0] === "app-server") {
	const { createInterface } = await import("node:readline");
	for await (const line of createInterface({ input: process.stdin })) {
		const request = JSON.parse(line);
		if (request.method === "initialize")
			console.log(JSON.stringify({ id: request.id, result: {} }));
		if (request.method === "account/read")
			console.log(
				JSON.stringify({
					id: request.id,
					result: {
						account:
							process.env.FAKE_CODEX_AUTH === "signed_out"
								? null
								: process.env.FAKE_CODEX_AUTH === "api_key"
									? { type: "apiKey" }
									: {
											type: "chatgpt",
											email: "codex@example.test",
											planType: "plus",
										},
					},
				}),
			);
	}
	process.exit(0);
}
if (args[0] === "logout") process.exit(0);
if (args[0] === "login") {
	if (args.includes("--device-auth")) {
		console.log("https://auth.openai.com/codex/device\nABCD-1234");
		await Bun.sleep(process.env.FAKE_AUTH_HANG === "true" ? 60_000 : 100);
	} else console.error("Logged in using ChatGPT");
	process.exit(0);
}
const emit = (value: unknown) => console.log(JSON.stringify(value));
const message = (await new Response(Bun.stdin.stream()).text()).trim();
const resumed = args[1] === "resume";
const sessionId = "33333333-3333-4333-8333-333333333333";
emit({ type: "thread.started", thread_id: sessionId });
emit({ type: "turn.started" });
if (message.startsWith("[hang]")) {
	emit({
		type: "item.completed",
		item: { type: "agent_message", text: "Thinking" },
	});
	await new Promise(() => {});
}
const urlConfig = args.find((arg) =>
	arg.startsWith("mcp_servers.opencut.env="),
);
const url = urlConfig?.match(/OPENCUT_URL = "([^"]+)"/)?.[1];
if (url) {
	const item = {
		id: "c1",
		type: "mcp_tool_call",
		server: "opencut",
		tool: "add_text",
	};
	emit({ type: "item.started", item });
	const response = await fetch(`${url}/api/agent/bridge/call`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			type: "tool",
			name: "add_text",
			input: { text: message, start: 0, duration: 3 },
		}),
	});
	const body = await response.json();
	emit({
		type: "item.completed",
		item: {
			...item,
			status: body.delivered && body.result.ok ? "completed" : "failed",
		},
	});
}
const model = args.includes("--model")
	? args[args.indexOf("--model") + 1]
	: "default";
emit({
	type: "item.completed",
	item: {
		type: "agent_message",
		text: `Codex: ${message} (resume=${resumed}, model=${model})`,
	},
});
emit({ type: "turn.completed", usage: {} });
export {};
