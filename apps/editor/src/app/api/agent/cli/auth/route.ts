import { z } from "zod";
import { runCliAuth } from "@/agent/cli/auth";
import { resolveCliSetup } from "@/agent/cli/server";
import {
	isJsonRequest,
	isLoopbackSameOriginRequest,
} from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 360;
const schema = z
	.object({
		provider: z.enum(["claude", "codex"]),
		action: z.enum(["login", "logout"]),
	})
	.strict();

export async function POST(request: Request) {
	if (!isJsonRequest({ request }) || !isLoopbackSameOriginRequest({ request }))
		return Response.json({ error: "Forbidden" }, { status: 403 });
	const parsed = schema.safeParse(await request.json().catch(() => null));
	if (!parsed.success)
		return Response.json({ error: "Invalid request" }, { status: 400 });
	const setup = resolveCliSetup({ provider: parsed.data.provider });
	if (!setup) return Response.json({ error: "CLI_NOT_FOUND" }, { status: 503 });
	const abort = new AbortController();
	const cancel = () => abort.abort();
	request.signal.addEventListener("abort", cancel, { once: true });
	if (request.signal.aborted) cancel();
	const events = runCliAuth({
		path: setup.claudePath,
		...parsed.data,
		signal: abort.signal,
	});
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			async pull(controller) {
				const result = await events.next();
				if (result.done) {
					request.signal.removeEventListener("abort", cancel);
					controller.close();
				} else
					controller.enqueue(
						encoder.encode(`${JSON.stringify(result.value)}\n`),
					);
			},
			async cancel() {
				cancel();
				await events.return(undefined);
				request.signal.removeEventListener("abort", cancel);
			},
		}),
		{
			headers: {
				"content-type": "application/x-ndjson",
				"cache-control": "no-store",
			},
		},
	);
}
