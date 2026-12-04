import { describe, expect, test } from "bun:test";
import {
	type PresenceChannel,
	ProjectPresence,
} from "@/project/project-presence";

/** In-memory BroadcastChannel: delivers to every other member. */
function bus() {
	const members: Array<(event: { data: never }) => void> = [];
	return (): PresenceChannel => {
		let own: ((event: { data: never }) => void) | null = null;
		return {
			postMessage: (data) => {
				for (const listener of [...members])
					if (listener !== own) listener({ data: data as never });
			},
			addEventListener: (_type, listener) => {
				own = listener as (event: { data: never }) => void;
				members.push(own);
			},
			removeEventListener: () => {
				const index = own ? members.indexOf(own) : -1;
				if (index >= 0) members.splice(index, 1);
			},
			close: () => {},
		};
	};
}

describe("ProjectPresence (T6.4)", () => {
	test("both tabs learn that the same project is open twice", () => {
		const channel = bus();
		const a = new ProjectPresence({ channel: channel(), tabId: "a" });
		const b = new ProjectPresence({ channel: channel(), tabId: "b" });
		a.open({ projectId: "p1" });
		expect(a.getOtherTabs()).toBe(0);
		b.open({ projectId: "p1" });
		expect(b.getOtherTabs()).toBe(1);
		expect(a.getOtherTabs()).toBe(1);
		b.close();
		expect(a.getOtherTabs()).toBe(0);
	});

	test("different projects do not warn, switching updates", () => {
		const channel = bus();
		const a = new ProjectPresence({ channel: channel(), tabId: "a" });
		const b = new ProjectPresence({ channel: channel(), tabId: "b" });
		let notified = 0;
		a.subscribe(() => notified++);
		a.open({ projectId: "p1" });
		b.open({ projectId: "p2" });
		expect(a.getOtherTabs()).toBe(0);
		expect(b.getOtherTabs()).toBe(0);
		b.open({ projectId: "p1" });
		expect(a.getOtherTabs()).toBe(1);
		expect(notified).toBeGreaterThan(0);
		b.dispose();
		expect(a.getOtherTabs()).toBe(0);
	});

	test("works without BroadcastChannel", () => {
		const solo = new ProjectPresence({ channel: null });
		solo.open({ projectId: "p1" });
		expect(solo.getOtherTabs()).toBe(0);
	});
});
