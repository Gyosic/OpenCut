import { NextResponse } from "next/server";
import {
	publicProviderStatus,
	resolveProvider,
} from "@/agent/llm/server/config";
import type { AgentConfigResponse } from "@/agent/llm/types";
import { resolveCliSetup } from "@/agent/cli/server";

export const dynamic = "force-dynamic";

/** Reports which providers are configured (and whether the Claude CLI is usable). Never returns keys, paths or base URLs. */
export function GET() {
	const providers = publicProviderStatus();
	const body: AgentConfigResponse = {
		available: providers.length > 0,
		defaultProvider: resolveProvider({})?.id ?? null,
		providers,
		cli: { available: resolveCliSetup() !== null },
	};
	return NextResponse.json(body);
}
