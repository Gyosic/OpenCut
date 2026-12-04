import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import { openNewProject } from "./helpers";

type ToolResult = {
	isError?: boolean;
	content: Array<{ type: string; text: string }>;
};
const parse = (result: unknown) =>
	JSON.parse((result as ToolResult).content[0].text);

/**
 * The subscription-app path (D-012): a real MCP client spawns the stdio MCP
 * server, whose calls reach the editor tab and show up in the UI.
 */
test("MCP client edits the open editor tab", async ({
	page,
	request,
	baseURL,
}) => {
	const client = new Client({ name: "e2e", version: "0" });
	await client.connect(
		new StdioClientTransport({
			command: "bun",
			args: [join(__dirname, "..", "scripts", "opencut-mcp.ts")],
			env: { ...process.env, OPENCUT_URL: baseURL ?? "" } as Record<
				string,
				string
			>,
			stderr: "ignore",
		}),
	);

	try {
		const { tools } = await client.listTools();
		expect(tools.map((tool) => tool.name)).toContain("apply_edit_batch");

		await openNewProject({ page, request });

		const state = parse(
			await client.callTool({ name: "get_project_state", arguments: {} }),
		);
		expect(state.ok).toBe(true);

		const added = parse(
			await client.callTool({
				name: "add_text",
				arguments: {
					text: "안녕하세요",
					start: 0,
					duration: 5,
					expectedRevision: state.revision,
				},
			}),
		);
		expect(added.ok).toBe(true);
		const textId = added.output.id as string;
		// The AI edit is visible in the timeline UI.
		await expect(page.locator(`[data-element-id="${textId}"]`)).toBeVisible();

		const stale = (await client.callTool({
			name: "split_clip",
			arguments: { clipId: textId, time: 2, expectedRevision: state.revision },
		})) as ToolResult;
		expect(stale.isError).toBe(true);
		expect(parse(stale).error.code).toBe("STALE_REVISION");

		const split = parse(
			await client.callTool({
				name: "split_clip",
				arguments: {
					clipId: textId,
					time: 2,
					expectedRevision: added.revision,
				},
			}),
		);
		expect(split.ok).toBe(true);
		await expect(
			page.locator(`[data-element-id="${split.output.rightClipId}"]`),
		).toBeVisible();

		const batch = (await client.callTool({
			name: "apply_edit_batch",
			arguments: {
				label: "must roll back",
				calls: [
					{ name: "add_text", input: { text: "B", start: 6, duration: 1 } },
					{ name: "split_clip", input: { clipId: "missing", time: 1 } },
				],
			},
		})) as ToolResult;
		expect(batch.isError).toBe(true);
		expect(parse(batch).failedIndex).toBe(1);
		expect(parse(batch).revision).toBe(split.revision);

		// Ctrl+Z in the editor undoes the AI split (one undo step).
		await page.keyboard.press("Control+z");
		await expect(
			page.locator(`[data-element-id="${split.output.rightClipId}"]`),
		).toHaveCount(0);

		await page.locator("[data-agent-connection]").click();
		await expect(page.getByTestId("agent-last-client")).toHaveText(
			"Last MCP caller: e2e",
		);
		await page.keyboard.press("Escape");
		await page.close();
		await expect
			.poll(async () => {
				const result = (await client.callTool({
					name: "get_timeline",
					arguments: {},
				})) as ToolResult;
				return result.isError ? parse(result).error.code : "connected";
			})
			.toBe("NO_EDITOR");
	} finally {
		await client.close();
	}
});
