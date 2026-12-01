import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { authLinks, runCliAuth } from "../auth";
import { runClaudeCliTurn } from "../claude-cli";
import { POST } from "@/app/api/agent/cli/auth/route";

const path = join(import.meta.dir, "../../../../test/fake-codex.ts");

describe("subscription account actions", () => {
	test("only exposes official sign-in URLs and device codes, never raw output", () => {
		expect(
			authLinks({
				text: "token=secret https://evil.test/login https://auth.openai.com.evil.test/ ABCD-1234",
			}),
		).toEqual([{ type: "code", code: "ABCD-1234" }]);
		expect(
			authLinks({ text: "https://auth.openai.com/codex/device\nABCD-1234" }),
		).toEqual([
			{ type: "link", url: "https://auth.openai.com/codex/device" },
			{ type: "code", code: "ABCD-1234" },
		]);
		expect(authLinks({ text: "https://user:secret@claude.ai/" })).toEqual([]);
	});

	test("login streams safe prompts and completes; logout completes", async () => {
		const events = [];
		for await (const event of runCliAuth({
			path,
			provider: "codex",
			action: "login",
		}))
			events.push(event);
		expect(events).toEqual([
			{ type: "link", url: "https://auth.openai.com/codex/device" },
			{ type: "code", code: "ABCD-1234" },
			{ type: "done" },
		]);
		const logout = [];
		for await (const event of runCliAuth({
			path,
			provider: "codex",
			action: "logout",
		}))
			logout.push(event);
		expect(logout).toEqual([{ type: "done" }]);
	});

	test("cancel and timeout release the shared chat/account process slot", async () => {
		const abort = new AbortController();
		const login = runCliAuth({
			path,
			provider: "codex",
			action: "login",
			signal: abort.signal,
			env: { ...process.env, FAKE_AUTH_HANG: "true" },
		});
		expect((await login.next()).value).toMatchObject({ type: "link" });
		const chat = runClaudeCliTurn({
			claudePath: path,
			args: [],
			message: "hi",
		});
		expect((await chat.next()).value).toMatchObject({
			type: "error",
			code: "BUSY",
		});
		await chat.return(undefined);
		abort.abort();
		for await (const _event of login) {
			/* Drain cancellation. */
		}
		const timed = [];
		for await (const event of runCliAuth({
			path,
			provider: "codex",
			action: "login",
			timeoutMs: 100,
			env: { ...process.env, FAKE_AUTH_HANG: "true" },
		}))
			timed.push(event);
		expect(timed.at(-1)).toEqual({ type: "error", code: "TIMEOUT" });
		const logout = [];
		for await (const event of runCliAuth({
			path,
			provider: "codex",
			action: "logout",
		}))
			logout.push(event);
		expect(logout.at(-1)).toEqual({ type: "done" });
	});

	test("authentication route rejects remote origins and malformed actions", async () => {
		const make = (host: string, body: unknown) =>
			new Request(`http://${host}/api/agent/cli/auth`, {
				method: "POST",
				headers: { host, "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		expect(
			(await POST(make("evil.test", { provider: "codex", action: "logout" })))
				.status,
		).toBe(403);
		expect(
			(
				await POST(
					make("localhost:3000", { provider: "codex", action: "shell" }),
				)
			).status,
		).toBe(400);
	});
});
