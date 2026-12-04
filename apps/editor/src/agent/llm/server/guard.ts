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

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The MCP bridge can edit the open project, so it only answers requests
 * addressed to a loopback host (blocks DNS-rebinding pages that resolve their
 * own domain to 127.0.0.1) and, when an Origin is present, the same origin.
 */
export function isLoopbackSameOriginRequest({
	request,
}: {
	request: Request;
}): boolean {
	const host = request.headers.get("host");
	if (!host) return false;
	let hostname: string;
	try {
		hostname = new URL(`http://${host}`).hostname;
	} catch {
		return false;
	}
	if (!LOOPBACK_HOSTNAMES.has(hostname)) return false;

	const origin = request.headers.get("origin");
	if (!origin) return true;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

export function isJsonRequest({ request }: { request: Request }): boolean {
	return (request.headers.get("content-type") ?? "")
		.toLowerCase()
		.startsWith("application/json");
}
