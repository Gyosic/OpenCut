import { NextResponse } from "next/server";
import { getBridgeHub } from "@/agent/bridge/hub";
import { isLoopbackSameOriginRequest } from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
	if (!isLoopbackSameOriginRequest({ request })) {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}
	return NextResponse.json(getBridgeHub().status());
}
