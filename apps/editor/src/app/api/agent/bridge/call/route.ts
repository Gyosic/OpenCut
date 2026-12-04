import { NextResponse } from "next/server";
import { z } from "zod";
import { getBridgeHub } from "@/agent/bridge/hub";
import type { BridgeCallResponse } from "@/agent/bridge/protocol";
import {
	isJsonRequest,
	isLoopbackSameOriginRequest,
} from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";

const toolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

const revision = z.number().int().nonnegative().optional();

const requestSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("tool"),
		name: toolName,
		input: z.unknown(),
		expectedRevision: revision,
		clientName: z.string().min(1).max(128).optional(),
	}),
	z.object({
		type: z.literal("batch"),
		label: z.string().min(1).max(200),
		calls: z
			.array(z.object({ name: toolName, input: z.unknown() }))
			.min(1)
			.max(100),
		expectedRevision: revision,
		clientName: z.string().min(1).max(128).optional(),
	}),
]);

/** The local MCP process forwards each tool call here (D-012). */
export async function POST(request: Request) {
	if (
		!isJsonRequest({ request }) ||
		!isLoopbackSameOriginRequest({ request })
	) {
		const body: BridgeCallResponse = {
			delivered: false,
			error: {
				code: "FORBIDDEN",
				message: "Only local JSON requests are accepted",
			},
		};
		return NextResponse.json(body, { status: 403 });
	}
	const parsed = requestSchema.safeParse(
		await request.json().catch(() => null),
	);
	if (!parsed.success) {
		const body: BridgeCallResponse = {
			delivered: false,
			error: { code: "BAD_REQUEST", message: z.prettifyError(parsed.error) },
		};
		return NextResponse.json(body, { status: 400 });
	}
	const response = await getBridgeHub().dispatch({ request: parsed.data });
	return NextResponse.json(response);
}
