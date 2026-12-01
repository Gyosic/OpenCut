import { expect, test } from "bun:test";
import { IndexedDBAdapter } from "../indexeddb-adapter";

// A successful put request can still be followed by a transaction abort
// (for example at disk commit). Publication must wait for the commit event.
for (const operation of ["set", "remove", "clear"] as const) {
	for (const abort of [false, true]) {
		test(`IndexedDB ${operation} waits for transaction ${abort ? "abort" : "completion"}`, async () => {
			const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
			const failure = new Error("disk commit failed");
			let requestSucceeded = false;
			let settled = false;
			const transaction = {
				error: failure,
				oncomplete: null as (() => void) | null,
				onabort: null as (() => void) | null,
				onerror: null as (() => void) | null,
				objectStore: () => ({
					put: makeRequest,
					delete: makeRequest,
					clear: makeRequest,
				}),
			};
			function makeRequest() {
				const request = {
					onsuccess: null as (() => void) | null,
					onerror: null as (() => void) | null,
				};
				queueMicrotask(() => {
					requestSucceeded = true;
					request.onsuccess?.();
				});
				return request;
			}
			Object.defineProperty(globalThis, "indexedDB", {
				configurable: true,
				value: {
					open: () => {
						const request = {
							result: { transaction: () => transaction, close: () => {} },
							onsuccess: null as (() => void) | null,
							onerror: null,
						};
						queueMicrotask(() => request.onsuccess?.());
						return request;
					},
				},
			});
			try {
				const adapter = new IndexedDBAdapter<{ name: string }>(
					"test",
					"projects",
				);
				const pending =
					operation === "set"
						? adapter.set("id", { name: "backup" })
						: operation === "remove"
							? adapter.remove("id")
							: adapter.clear();
				const result = pending.then(
					() => {
						settled = true;
						return null;
					},
					(error: unknown) => {
						settled = true;
						return error;
					},
				);
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(requestSucceeded).toBe(true);
				expect(settled).toBe(false);
				if (abort) transaction.onabort?.();
				else transaction.oncomplete?.();
				expect(await result).toBe(abort ? failure : null);
			} finally {
				if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
				else Reflect.deleteProperty(globalThis, "indexedDB");
			}
		});
	}
}
