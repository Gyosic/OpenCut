import { NextResponse } from "next/server";
import { ProviderError } from "@/agent/llm/server/errors";
import { isSameOriginJsonRequest } from "@/agent/llm/server/guard";
import {
	modelTurnRequestSchema,
	runModelTurn,
} from "@/agent/llm/server/provider";
import type { ModelTurnErrorBody } from "@/agent/llm/types";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

function errorResponse({
	code,
	message,
	status,
}: ModelTurnErrorBody["error"] & { status: number }) {
	const body: ModelTurnErrorBody = { error: { code, message } };
	return NextResponse.json(body, { status });
}

/** One model turn: conversation + tool specs in, assistant text + tool calls out. */
export async function POST(request: Request) {
	if (!isSameOriginJsonRequest({ request })) {
		return errorResponse({
			code: "FORBIDDEN",
			message: "Only same-origin JSON requests are accepted",
			status: 403,
		});
	}

	let json: unknown;
	try {
		json = await request.json();
	} catch {
		return errorResponse({
			code: "BAD_REQUEST",
			message: "Body must be JSON",
			status: 400,
		});
	}
	const parsed = modelTurnRequestSchema.safeParse(json);
	if (!parsed.success) {
		return errorResponse({
			code: "BAD_REQUEST",
			message: parsed.error.issues
				.slice(0, 5)
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; "),
			status: 400,
		});
	}

	try {
		const turn = await runModelTurn({
			request: parsed.data,
			signal: request.signal,
		});
		return NextResponse.json(turn);
	} catch (error) {
		if (error instanceof ProviderError) {
			return errorResponse({
				code: error.code,
				message: error.message,
				status: error.status,
			});
		}
		console.error(
			"agent turn failed:",
			error instanceof Error ? error.name : "unknown",
		);
		return errorResponse({
			code: "PROVIDER_ERROR",
			message: "Unexpected server error",
			status: 500,
		});
	}
}
