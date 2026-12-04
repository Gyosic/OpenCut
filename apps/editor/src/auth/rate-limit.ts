import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { isRedisConfigured, webEnv } from "@/env/web";

let rateLimiter: Ratelimit | null | undefined;

function getRateLimiter(): Ratelimit | null {
	if (rateLimiter !== undefined) return rateLimiter;
	if (!isRedisConfigured()) {
		rateLimiter = null;
		return rateLimiter;
	}
	const redis = new Redis({
		url: webEnv.UPSTASH_REDIS_REST_URL as string,
		token: webEnv.UPSTASH_REDIS_REST_TOKEN as string,
	});
	rateLimiter = new Ratelimit({
		redis,
		limiter: Ratelimit.slidingWindow(100, "1 m"), // 100 requests per minute
		analytics: true,
		prefix: "rate-limit",
	});
	return rateLimiter;
}

/** Without Upstash configured (local use) requests are never rate limited. */
export async function checkRateLimit({ request }: { request: Request }) {
	const limiter = getRateLimiter();
	if (!limiter) return { success: true, limited: false };
	const ip = request.headers.get("x-forwarded-for") ?? "anonymous";
	const { success } = await limiter.limit(ip);
	return { success, limited: !success };
}
