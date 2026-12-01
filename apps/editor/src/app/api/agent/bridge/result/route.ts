import { NextResponse } from "next/server";
import { z } from "zod";
import { getBridgeHub } from "@/agent/bridge/hub";
import {
	isJsonRequest,
	isLoopbackSameOriginRequest,
} from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
	connectionId: z.string().min(1).max(128),
	callId: z.string().min(1).max(128),
	result: z.looseObject({ ok: z.boolean() }),
});

/** The editor tab posts the outcome of a relayed call here. */
export async function POST(request: Request) {
	if (
		!isJsonRequest({ request }) ||
		!isLoopbackSameOriginRequest({ request })
	) {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return NextResponse.json({ error: "Invalid body" }, { status: 400 });
	}
	const accepted = getBridgeHub().resolveCall(parsed.data);
	return NextResponse.json({ accepted }, { status: accepted ? 200 : 409 });
}
