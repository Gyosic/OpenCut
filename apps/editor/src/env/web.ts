import { z } from "zod";

/**
 * Hosted-service settings (accounts, feedback DB, rate limiting, blog CMS,
 * Freesound search) are optional. The editor is local-first: it must build and
 * run with none of them set, and each server feature reports itself as
 * unavailable instead of failing at import time.
 */
const optionalString = z
	.string()
	.optional()
	.transform((value) => (value && value.trim() !== "" ? value : undefined));

const webEnvSchema = z.object({
	// Node
	NODE_ENV: z.enum(["development", "production", "test"]),
	ANALYZE: z.string().optional(),
	NEXT_RUNTIME: z.enum(["nodejs", "edge"]).optional(),

	// Public
	NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
	NEXT_PUBLIC_MARBLE_API_URL: z.url().optional(),

	// Server (all optional)
	DATABASE_URL: optionalString.refine(
		(url) =>
			url === undefined ||
			url.startsWith("postgres://") ||
			url.startsWith("postgresql://"),
		"DATABASE_URL must be a postgres:// or postgresql:// URL",
	),
	BETTER_AUTH_SECRET: optionalString,
	UPSTASH_REDIS_REST_URL: optionalString.pipe(z.url().optional()),
	UPSTASH_REDIS_REST_TOKEN: optionalString,
	MARBLE_WORKSPACE_KEY: optionalString,
	FREESOUND_CLIENT_ID: optionalString,
	FREESOUND_API_KEY: optionalString,
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export const webEnv = webEnvSchema.parse(process.env);

export function isRedisConfigured(): boolean {
	return Boolean(
		webEnv.UPSTASH_REDIS_REST_URL && webEnv.UPSTASH_REDIS_REST_TOKEN,
	);
}

export function isDatabaseConfigured(): boolean {
	return Boolean(webEnv.DATABASE_URL);
}

export function isAuthConfigured(): boolean {
	return isDatabaseConfigured() && Boolean(webEnv.BETTER_AUTH_SECRET);
}
