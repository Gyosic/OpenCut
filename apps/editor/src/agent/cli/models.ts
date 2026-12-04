import { z } from "zod";

/** Model identifiers only; never accept flags, paths or shell fragments. */
export const modelIdSchema = z
	.string()
	.regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/);
export type CliProvider = "claude" | "codex";
export type CliStatus = {
	available: boolean;
	auth: "authenticated" | "signed_out" | "unknown";
	model: string | null;
	models: string[];
	account?: { email: string | null; plan: string | null };
};
