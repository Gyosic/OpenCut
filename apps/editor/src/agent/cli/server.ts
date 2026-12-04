import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { readCodexAccount } from "./codex-account";
import { execFile } from "node:child_process";
import {
	findBun,
	findClaudeCli,
	findExecutable,
	isExecutable,
	cliEnvironment,
} from "./claude-cli";
import { modelIdSchema, type CliProvider, type CliStatus } from "./models";

/** Everything the CLI chat needs on this machine, or null if unavailable. */
export function resolveCliSetup({
	env = process.env,
	cwd = process.cwd(),
	provider = "claude",
}: {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	provider?: CliProvider;
} = {}): { claudePath: string; bunPath: string; scriptPath: string } | null {
	const claudePath =
		provider === "claude"
			? findClaudeCli({ env })
			: env.CODEX_CLI_PATH
				? isExecutable(env.CODEX_CLI_PATH)
					? env.CODEX_CLI_PATH
					: null
				: findExecutable({
						name: "codex",
						env,
						extraDirs: [join(homedir(), ".local/bin")],
					});
	const bunPath = findBun({ env });
	const scriptPath = join(cwd, "scripts", "opencut-mcp.ts");
	if (!claudePath || !bunPath || !existsSync(scriptPath)) return null;
	return { claudePath, bunPath, scriptPath };
}

/** No model request and no credential file access. Never return raw CLI output. */
export async function cliStatus({
	provider,
	env = process.env,
	cwd = process.cwd(),
}: {
	provider: CliProvider;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
}): Promise<CliStatus> {
	const setup = resolveCliSetup({ provider, env, cwd });
	const prefix = provider === "claude" ? "CLAUDE_CLI" : "CODEX_CLI";
	const configured = env[`${prefix}_MODEL`]?.trim();
	const parsedModel = modelIdSchema.safeParse(configured);
	const model = parsedModel.success ? parsedModel.data : null;
	const models = [
		...new Set([
			...(model ? [model] : []),
			...(provider === "claude" ? ["sonnet", "opus", "haiku"] : []),
			...(env[`${prefix}_MODELS`] ?? "")
				.split(",")
				.map((id) => id.trim())
				.filter((id) => modelIdSchema.safeParse(id).success),
		]),
	];
	if (!setup) return { available: false, auth: "unknown", model, models };
	if (provider === "codex")
		return {
			available: true,
			model,
			models,
			...(await readCodexAccount({ path: setup.claudePath, env })),
		};
	let account: CliStatus["account"];
	const auth = await new Promise<CliStatus["auth"]>((resolve) => {
		execFile(
			setup.claudePath,
			["auth", "status", "--json"],
			{ env: cliEnvironment({ env }), timeout: 3000, maxBuffer: 16_384 },
			(_error, stdout) => {
				try {
					const status = JSON.parse(stdout);
					if (status.loggedIn === true && status.authMethod === "claude.ai") {
						account = {
							email:
								typeof status.email === "string"
									? status.email.slice(0, 320)
									: null,
							plan:
								typeof status.subscriptionType === "string"
									? status.subscriptionType.slice(0, 80)
									: null,
						};
						resolve("authenticated");
					} else
						resolve(
							status.loggedIn === false ||
								["api_key", "api_key_helper", "third_party"].includes(
									status.authMethod,
								)
								? "signed_out"
								: "unknown",
						);
				} catch {
					resolve("unknown");
				}
			},
		);
	});
	return {
		available: true,
		auth,
		model,
		models,
		...(account ? { account } : {}),
	};
}
