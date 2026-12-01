/**
 * The proxy spends the user's API key, so it only serves the editor itself.
 * A page on another origin cannot pass these checks: a JSON content type
 * forces a CORS preflight that this server never approves, and a
 * cross-origin Origin header is rejected outright.
 */
export function isSameOriginJsonRequest({
	request,
}: {
	request: Request;
}): boolean {
	const contentType = request.headers.get("content-type") ?? "";
	if (!contentType.toLowerCase().startsWith("application/json")) return false;

	const origin = request.headers.get("origin");
	if (!origin) return true; // Same-origin fetches may omit Origin.
	const host =
		request.headers.get("x-forwarded-host") ?? request.headers.get("host");
	if (!host) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}
