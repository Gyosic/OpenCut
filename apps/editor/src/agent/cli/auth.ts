import { stripVTControlCharacters } from "node:util";
import { spawn } from "node:child_process";
import {
	acquireCliSlot,
	chatWorkingDirectory,
	cliEnvironment,
} from "./claude-cli";
import type { CliProvider } from "./models";

export type CliAuthEvent =
	| { type: "link"; url: string }
	| { type: "code"; code: string }
	| { type: "done" }
	| { type: "error"; code: "BUSY" | "AUTH_FAILED" | "TIMEOUT" };

/** Only official HTTPS authorization hosts can become clickable links. */
export function authLinks({ text }: { text: string }): CliAuthEvent[] {
	const events: CliAuthEvent[] = [];
	text = stripVTControlCharacters(text);
	for (const match of text.matchAll(/https:\/\/[^\s<>"]+/g)) {
		try {
			const url = new URL(match[0]);
			if (
				[
					"auth.openai.com",
					"chatgpt.com",
					"claude.ai",
					"platform.claude.com",
					"console.anthropic.com",
				].includes(url.hostname) &&
				!url.username &&
				!url.password
			)
				events.push({ type: "link", url: url.href });
		} catch {
			/* Not a complete URL yet. */
		}
	}
	const code = text.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
	if (code) events.push({ type: "code", code: code[0] });
	return events;
}

/** Delegates credential storage to the official CLI; never exposes raw logs. */
export async function* runCliAuth({
	path,
	provider,
	action,
	signal,
	env = process.env,
	timeoutMs = 5 * 60_000,
}: {
	path: string;
	provider: CliProvider;
	action: "login" | "logout";
	signal?: AbortSignal;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
}): AsyncGenerator<CliAuthEvent> {
	const release = acquireCliSlot();
	if (!release) {
		yield { type: "error", code: "BUSY" };
		return;
	}
	const args =
		provider === "claude"
			? ["auth", action, ...(action === "login" ? ["--claudeai"] : [])]
			: [action, ...(action === "login" ? ["--device-auth"] : [])];
	const child = spawn(path, args, {
		cwd: chatWorkingDirectory(),
		env: cliEnvironment({ env }),
		stdio: ["pipe", "pipe", "pipe"],
	});
	let output = "";
	let timedOut = false;
	let exited = false;
	let exitCode: number | null = null;
	let wake: (() => void) | undefined;
	let forceKill: ReturnType<typeof setTimeout> | undefined;
	const kill = () => {
		if (exited) return;
		child.kill("SIGTERM");
		forceKill ??= setTimeout(() => child.kill("SIGKILL"), 1000);
	};
	const timer = setTimeout(() => {
		timedOut = true;
		kill();
	}, timeoutMs);
	const receive = (chunk: string) => {
		output = (output + chunk).slice(-32_000);
		wake?.();
	};
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");
	child.stdout.on("data", receive);
	child.stderr.on("data", receive);
	const end = (code: number | null) => {
		exited = true;
		exitCode = code;
		wake?.();
	};
	child.on("close", end);
	child.on("error", () => end(-1));
	child.stdin.on("error", () => {});
	child.stdin.end();
	signal?.addEventListener("abort", kill, { once: true });
	if (signal?.aborted) kill();
	const seen = new Set<string>();
	try {
		while (true) {
			for (const event of authLinks({ text: output })) {
				const key = JSON.stringify(event);
				if (!seen.has(key)) {
					seen.add(key);
					yield event;
				}
			}
			if (exited || signal?.aborted) break;
			await new Promise<void>((resolve) => {
				wake = resolve;
			});
		}
		if (!signal?.aborted)
			yield timedOut
				? { type: "error", code: "TIMEOUT" }
				: exitCode === 0
					? { type: "done" }
					: { type: "error", code: "AUTH_FAILED" };
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", kill);
		kill();
		if (!exited)
			await new Promise<void>((resolve) =>
				child.once("close", () => resolve()),
			);
		clearTimeout(forceKill);
		release();
	}
}
