import { join } from "node:path";
import { type APIRequestContext, expect, type Page } from "@playwright/test";

export const fixture = (name: string) => join(__dirname, "fixtures", name);

export interface TimelineClip {
	id: string;
	trackId: string;
	type: string;
	name: string;
	start: number;
	end: number;
	duration: number;
	sourceIn: number;
}

export interface TimelineTrack {
	id: string;
	role: "main" | "overlay" | "audio";
	type: string;
	clips: TimelineClip[];
}

/**
 * Calls an agent tool in the open editor tab through the MCP bridge relay.
 * Used to read the real editor state after driving the UI.
 */
export async function bridgeTool<T = unknown>({
	request,
	name,
	input = {},
}: {
	request: APIRequestContext;
	name: string;
	input?: Record<string, unknown>;
}): Promise<{
	ok: boolean;
	output: T;
	revision: number;
	error?: { code: string };
}> {
	const response = await request.post("/api/agent/bridge/call", {
		data: { type: "tool", name, input },
	});
	const body = await response.json();
	if (!body.delivered) throw new Error(`bridge: ${JSON.stringify(body.error)}`);
	return body.result;
}

export async function getTracks({
	request,
}: {
	request: APIRequestContext;
}): Promise<TimelineTrack[]> {
	const result = await bridgeTool<{ tracks: TimelineTrack[] }>({
		request,
		name: "get_timeline",
	});
	return result.output.tracks;
}

export async function mainClips({
	request,
}: {
	request: APIRequestContext;
}): Promise<TimelineClip[]> {
	const tracks = await getTracks({ request });
	return tracks.find((track) => track.role === "main")?.clips ?? [];
}

/** Waits until this page's editor is the tab connected to the bridge. */
export async function waitForBridge({
	request,
	projectId,
}: {
	request: APIRequestContext;
	projectId: string;
}) {
	await expect
		.poll(
			async () => {
				const status = await (
					await request.get("/api/agent/bridge/status")
				).json();
				if (!status.editorConnected) return null;
				const state = await bridgeTool<{ projectId: string }>({
					request,
					name: "get_project_state",
				}).catch(() => null);
				return state?.output.projectId ?? null;
			},
			{ timeout: 60_000, intervals: [250, 500, 1000] },
		)
		.toBe(projectId);
}

export function projectIdFromUrl({ page }: { page: Page }): string {
	const match = new URL(page.url()).pathname.match(/^\/editor\/([^/]+)$/);
	if (!match) throw new Error(`not an editor URL: ${page.url()}`);
	return match[1];
}

/** Opens a fresh project (the editor creates one for an unknown id). */
export async function openNewProject({
	page,
	request,
	locale = "en",
}: {
	page: Page;
	request: APIRequestContext;
	locale?: "ko" | "en";
}): Promise<string> {
	await page.addInitScript((initialLocale) => {
		if (!localStorage.getItem("opencut-locale"))
			localStorage.setItem("opencut-locale", initialLocale);
	}, locale);
	await page.goto(`/editor/e2e-${Date.now()}`);
	await page.waitForURL((url) => !url.pathname.includes("/editor/e2e-"), {
		timeout: 60_000,
	});
	const projectId = projectIdFromUrl({ page });
	await waitForBridge({ request, projectId });
	await dismissDialogs({ page });
	return projectId;
}

export async function dismissDialogs({ page }: { page: Page }) {
	for (let i = 0; i < 3; i++) {
		const dialog = page.getByRole("dialog");
		if (
			!(await dialog
				.first()
				.isVisible()
				.catch(() => false))
		)
			return;
		await page.keyboard.press("Escape");
		await page.waitForTimeout(200);
	}
}
