import { afterEach, expect, test } from "bun:test";
import { useAgentConnectionStore } from "../connection-store";

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
});

test("header and chat share refreshed account metadata without persisting it", async () => {
	globalThis.fetch = (async () =>
		Response.json({
			available: false,
			providers: [],
			defaultProvider: null,
			codex: {
				available: true,
				auth: "authenticated",
				account: { email: "test@example.test", plan: "plus" },
			},
		})) as unknown as typeof fetch;
	await useAgentConnectionStore.getState().refresh();
	expect(useAgentConnectionStore.getState().config).toMatchObject({
		codex: { auth: "authenticated", account: { email: "test@example.test" } },
	});
});

test("auth completion queues a fresh query after an older in-flight status query", async () => {
	const replies: Array<(response: Response) => void> = [];
	globalThis.fetch = (() =>
		new Promise<Response>((resolve) =>
			replies.push(resolve),
		)) as unknown as typeof fetch;
	const first = useAgentConnectionStore.getState().refresh();
	const afterLogin = useAgentConnectionStore
		.getState()
		.refresh({ force: true });
	expect(replies).toHaveLength(1);
	replies[0](
		Response.json({
			available: false,
			providers: [],
			defaultProvider: null,
			codex: { available: true, auth: "signed_out" },
		}),
	);
	await first;
	await Promise.resolve();
	expect(replies).toHaveLength(2);
	replies[1](
		Response.json({
			available: false,
			providers: [],
			defaultProvider: null,
			codex: { available: true, auth: "authenticated" },
		}),
	);
	await afterLogin;
	expect(useAgentConnectionStore.getState().config).toMatchObject({
		codex: { auth: "authenticated" },
	});
});
