import { NextResponse } from "next/server";
import {
	publicProviderStatus,
	resolveProvider,
} from "@/agent/llm/server/config";
import type { AgentConfigResponse } from "@/agent/llm/types";
import { cliStatus } from "@/agent/cli/server";

import { isLoopbackSameOriginRequest } from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";

/** Reports which providers are configured (and whether the Claude CLI is usable). Never returns keys, paths or base URLs. */
export async function GET(request: Request) {
	if (!isLoopbackSameOriginRequest({ request }))
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const [cli, codex] = await Promise.all([
		cliStatus({ provider: "claude" }),
		cliStatus({ provider: "codex" }),
	]);
	const providers = publicProviderStatus();
	const body: AgentConfigResponse = {
		available: providers.length > 0,
		defaultProvider: resolveProvider({})?.id ?? null,
		providers,
		cli,
		codex,
	};
	return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
