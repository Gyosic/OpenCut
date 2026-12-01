import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/auth/server";

function notConfigured() {
	return Response.json(
		{ error: "Accounts are not configured on this server" },
		{ status: 503 },
	);
}

export async function GET(request: Request) {
	const auth = getAuth();
	if (!auth) return notConfigured();
	return toNextJsHandler(auth).GET(request);
}

export async function POST(request: Request) {
	const auth = getAuth();
	if (!auth) return notConfigured();
	return toNextJsHandler(auth).POST(request);
}
