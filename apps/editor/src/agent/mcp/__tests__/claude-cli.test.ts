import { describe, expect, test } from "bun:test";
import { claudeMcpAddArgs, claudeMcpRemoveArgs } from "../claude-cli";

describe("claude mcp registration", () => {
	test("registers with absolute paths and the requested scope", () => {
		expect(
			claudeMcpAddArgs({
				bunPath: "/home/u/.bun/bin/bun",
				scriptPath: "/repo/apps/editor/scripts/opencut-mcp.ts",
				scope: "user",
			}),
		).toEqual([
			"mcp",
			"add",
			"--scope",
			"user",
			"opencut",
			"--",
			"/home/u/.bun/bin/bun",
			"/repo/apps/editor/scripts/opencut-mcp.ts",
		]);
	});

	test("passes OPENCUT_URL before the server name", () => {
		const args = claudeMcpAddArgs({
			bunPath: "bun",
			scriptPath: "s.ts",
			scope: "local",
			url: "http://localhost:3001",
		});
		expect(args.slice(0, 7)).toEqual([
			"mcp",
			"add",
			"--scope",
			"local",
			"-e",
			"OPENCUT_URL=http://localhost:3001",
			"opencut",
		]);
		expect(claudeMcpRemoveArgs({ scope: "local" })).toEqual([
			"mcp",
			"remove",
			"opencut",
			"--scope",
			"local",
		]);
	});
});
