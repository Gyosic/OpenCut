import type { LLMProviderId, ProviderStatus } from "../types";

/**
 * Provider settings come from server-side env only (apps/editor/.env.local,
 * git-ignored). Keys never reach the browser, responses or logs (D-005).
 */
export interface AnthropicSettings {
	id: "anthropic";
	apiKey: string;
	model: string;
	effort: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface OpenAICompatibleSettings {
	id: "openai-compatible";
	apiKey: string;
	baseURL: string;
	model: string;
}

export type ProviderSettings = AnthropicSettings | OpenAICompatibleSettings;

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

function env(name: string): string | undefined {
	const value = process.env[name]?.trim();
	return value ? value : undefined;
}

export function getProviderSettings(): ProviderSettings[] {
	const providers: ProviderSettings[] = [];

	const anthropicKey = env("ANTHROPIC_API_KEY");
	if (anthropicKey) {
		const effort = env("ANTHROPIC_EFFORT");
		providers.push({
			id: "anthropic",
			apiKey: anthropicKey,
			model: env("ANTHROPIC_MODEL") ?? "claude-opus-5-5",
			effort: EFFORTS.includes(effort as (typeof EFFORTS)[number])
				? (effort as AnthropicSettings["effort"])
				: "high",
		});
	}

	const openaiKey = env("OPENAI_API_KEY");
	const openaiModel = env("OPENAI_MODEL");
	if (openaiKey && openaiModel) {
		providers.push({
			id: "openai-compatible",
			apiKey: openaiKey,
			baseURL: (env("OPENAI_BASE_URL") ?? "https://api.openai.com/v1").replace(
				/\/+$/,
				"",
			),
			model: openaiModel,
		});
	}

	return providers;
}

export function resolveProvider({
	requested,
}: {
	requested?: LLMProviderId;
}): ProviderSettings | null {
	const providers = getProviderSettings();
	if (requested) {
		return providers.find((provider) => provider.id === requested) ?? null;
	}
	const preferred = env("AGENT_PROVIDER");
	return (
		providers.find((provider) => provider.id === preferred) ??
		providers[0] ??
		null
	);
}

export function publicProviderStatus(): ProviderStatus[] {
	return getProviderSettings().map(({ id, model }) => ({ id, model }));
}
