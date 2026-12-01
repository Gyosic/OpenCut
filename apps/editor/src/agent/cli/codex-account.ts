import { spawn } from "node:child_process";
import { cliEnvironment, chatWorkingDirectory } from "./claude-cli";
import type { CliStatus } from "./models";

/** Official metadata RPC only: no threads, model turns or credential-file reads. */
export function readCodexAccount({
	path,
	env = process.env,
}: {
	path: string;
	env?: NodeJS.ProcessEnv;
}): Promise<Pick<CliStatus, "auth" | "account">> {
	return new Promise((resolve) => {
		const child = spawn(path, ["app-server", "--listen", "stdio://"], {
			env: cliEnvironment({ env }),
			cwd: chatWorkingDirectory(),
			stdio: ["pipe", "pipe", "ignore"],
		});
		let settled = false;
		const finish = (result: Pick<CliStatus, "auth" | "account">) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			child.kill("SIGTERM");
			resolve(result);
		};
		const timer = setTimeout(() => finish({ auth: "unknown" }), 3000);
		const send = (value: unknown) =>
			child.stdin.write(`${JSON.stringify(value)}\n`);
		child.stdin.on("error", () => finish({ auth: "unknown" }));
		child.on("error", () => finish({ auth: "unknown" }));
		child.on("close", () => finish({ auth: "unknown" }));
		let buffer = "";
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			buffer += chunk;
			if (buffer.length > 64_000) {
				finish({ auth: "unknown" });
				return;
			}
			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const line = buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				try {
					const message = JSON.parse(line);
					if (message.id === 0) {
						if (message.error) {
							finish({ auth: "unknown" });
							return;
						}
						send({ method: "initialized", params: {} });
						send({
							id: 1,
							method: "account/read",
							params: { refreshToken: false },
						});
					} else if (message.id === 1) {
						if (message.error) {
							finish({ auth: "unknown" });
							return;
						}
						const account = message.result?.account;
						finish(
							account?.type === "chatgpt"
								? {
										auth: "authenticated",
										account: {
											email:
												typeof account.email === "string"
													? account.email.slice(0, 320)
													: null,
											plan:
												typeof account.planType === "string"
													? account.planType.slice(0, 80)
													: null,
										},
									}
								: { auth: "signed_out" },
						);
					}
				} catch {
					/* Ignore non-protocol lines. */
				}
				newline = buffer.indexOf("\n");
			}
		});
		send({
			id: 0,
			method: "initialize",
			params: { clientInfo: { name: "opencut", version: "0.1.0" } },
		});
	});
}
