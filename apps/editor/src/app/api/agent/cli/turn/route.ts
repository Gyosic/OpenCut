import { buildCodexArgs, parseCodexStreamLine } from "@/agent/cli/codex-cli";
import { modelIdSchema } from "@/agent/cli/models";
import { z } from "zod";
import {
	buildClaudeArgs,
	chatWorkingDirectory,
	opencutMcpConfig,
	runClaudeCliTurn,
} from "@/agent/cli/claude-cli";
import type { CliChatEvent, CliErrorCode } from "@/agent/cli/protocol";
import { cliStatus, resolveCliSetup } from "@/agent/cli/server";
import {
	isJsonRequest,
	isLoopbackSameOriginRequest,
} from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

const bodySchema = z
	.object({
		provider: z.enum(["claude", "codex"]).default("claude"),
		model: modelIdSchema.optional(),
		message: z.string().trim().min(1).max(20_000),
		sessionId: z.string().uuid().optional(),
	})
	.strict();

function errorResponse(code: CliErrorCode, message: string, status: number) {
	return Response.json(
		{ type: "error", code, message } satisfies CliChatEvent,
		{
			status,
		},
	);
}

/**
 * Chat with the user's logged-in Claude Code CLI (D-018). Starts a local
 * process, so it only serves loopback same-origin requests. Streams NDJSON
 * CliChatEvents; closing the request stops the CLI.
 */
export async function POST(request: Request) {
	if (
		!isJsonRequest({ request }) ||
		!isLoopbackSameOriginRequest({ request })
	) {
		return errorResponse("FORBIDDEN", "Only local same-origin requests", 403);
	}
	let body: z.infer<typeof bodySchema>;
	try {
		body = bodySchema.parse(await request.json());
	} catch {
		return errorResponse(
			"BAD_REQUEST",
			"Expected { message, sessionId? }",
			400,
		);
	}
	const setup = resolveCliSetup({ provider: body.provider });
	if (!setup) {
		return errorResponse(
			"CLI_NOT_FOUND",
			`The ${body.provider} CLI (and bun) were not found on this computer`,
			503,
		);
	}

	const status = await cliStatus({ provider: body.provider });
	if (status.auth === "signed_out")
		return errorResponse(
			"CLI_NOT_AUTHENTICATED",
			"Subscription login required. Run claude auth login or codex login.",
			401,
		);
	const host = request.headers.get("host") ?? "localhost:3000";
	const model =
		body.model ??
		(body.provider === "claude"
			? process.env.CLAUDE_CLI_MODEL
			: process.env.CODEX_CLI_MODEL) ??
		undefined;
	const args =
		body.provider === "codex"
			? buildCodexArgs({
					bunPath: setup.bunPath,
					scriptPath: setup.scriptPath,
					editorUrl: `http://${host}`,
					model,
					resumeSessionId: body.sessionId,
				})
			: buildClaudeArgs({
					mcpConfig: opencutMcpConfig({
						bunPath: setup.bunPath,
						scriptPath: setup.scriptPath,
						editorUrl: `http://${host}`,
					}),
					resumeSessionId: body.sessionId,
					model,
				});
	const events = runClaudeCliTurn({
		claudePath: setup.claudePath,
		args,
		message: body.message,
		signal: request.signal,
		cwd: chatWorkingDirectory(),
		...(body.provider === "codex" ? { parseLine: parseCodexStreamLine } : {}),
	});

	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const next = await events.next();
			if (next.done) {
				controller.close();
				return;
			}
			controller.enqueue(encoder.encode(`${JSON.stringify(next.value)}\n`));
		},
		async cancel() {
			await events.return(undefined);
		},
	});
	return new Response(stream, {
		headers: {
			"content-type": "application/x-ndjson; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}
