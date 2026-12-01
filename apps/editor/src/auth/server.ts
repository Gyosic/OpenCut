import { betterAuth, type RateLimit } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { Redis } from "@upstash/redis";
import { getDb } from "@/db";
import { isAuthConfigured, isRedisConfigured, webEnv } from "@/env/web";

function createAuth() {
	const redis = isRedisConfigured()
		? new Redis({
				url: webEnv.UPSTASH_REDIS_REST_URL as string,
				token: webEnv.UPSTASH_REDIS_REST_TOKEN as string,
			})
		: null;

	return betterAuth({
		database: drizzleAdapter(getDb(), {
			provider: "pg",
			usePlural: true,
		}),
		secret: webEnv.BETTER_AUTH_SECRET,
		user: {
			deleteUser: {
				enabled: true,
			},
		},
		emailAndPassword: {
			enabled: true,
		},
		rateLimit: redis
			? {
					storage: "secondary-storage",
					customStorage: {
						get: async (key) => {
							const value = await redis.get(key);
							return value as RateLimit | undefined;
						},
						set: async (key, value) => {
							await redis.set(key, value);
						},
					},
				}
			: { storage: "memory" },
		baseURL: webEnv.NEXT_PUBLIC_SITE_URL,
		appName: "OpenCut",
		trustedOrigins: [webEnv.NEXT_PUBLIC_SITE_URL],
	});
}

export type Auth = ReturnType<typeof createAuth>;

let _auth: Auth | null = null;

/** Returns null when accounts are not configured (local-only use). */
export function getAuth(): Auth | null {
	if (!isAuthConfigured()) return null;
	if (!_auth) _auth = createAuth();
	return _auth;
}
