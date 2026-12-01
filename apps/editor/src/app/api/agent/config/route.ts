import { NextResponse } from "next/server";
import {
	publicProviderStatus,
	resolveProvider,
} from "@/agent/llm/server/config";
import type { AgentConfigResponse } from "@/agent/llm/types";

export const dynamic = "force-dynamic";

/** Reports which providers are configured. Never returns keys or base URLs. */
export function GET() {
	const providers = publicProviderStatus();
	const body: AgentConfigResponse = {
		available: providers.length > 0,
		defaultProvider: resolveProvider({})?.id ?? null,
		providers,
	};
	return NextResponse.json(body);
}
