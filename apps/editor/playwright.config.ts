import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

/**
 * E2E_GPU=1: run on the machine's real GPU (K-057). Chrome on Linux only
 * offers WebGPU with Vulkan, and headless Chrome reads a hardware WebGPU
 * canvas back as black, so this opens visible Chrome windows (needs a
 * display).
 */
const GPU = process.env.E2E_GPU
	? {
			headless: false,
			launchOptions: {
				args: [
					"--enable-unsafe-webgpu",
					"--enable-features=Vulkan",
					"--use-angle=vulkan",
					"--ignore-gpu-blocklist",
				],
			},
		}
	: {};

/**
 * Browser E2E (T1.2). Runs the production build in the system Chrome; the
 * MCP bridge is a single-tab relay, so tests run serially in one worker.
 * Run: bun run test:e2e
 */
export default defineConfig({
	testDir: "./e2e",
	testMatch: "**/*.e2e.ts",
	workers: 1,
	fullyParallel: false,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: [["list"]],
	outputDir: "test-results/e2e",
	use: {
		baseURL: `http://localhost:${PORT}`,
		channel: "chrome",
		headless: true,
		viewport: { width: 1440, height: 900 },
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		...GPU,
	},
	webServer: {
		command: `bun run build && bunx next start -p ${PORT}`,
		url: `http://localhost:${PORT}/api/health`,
		reuseExistingServer: !process.env.CI,
		timeout: 300_000,
		stdout: "ignore",
		stderr: "pipe",
		// The chat's Claude CLI mode runs this stand-in instead of the real,
		// subscription-billed CLI (D-018). It edits through the MCP bridge.
		env: {
			CLAUDE_CLI_PATH: join(__dirname, "test/fake-claude.ts"),
			FAKE_CLAUDE_MODE: "edit",
			FAKE_AUTH_HANG: "true",
			CODEX_CLI_PATH: join(__dirname, "test/fake-codex.ts"),
			// Stand-in speech engine for narration (T4.7): writes a tone WAV.
			TTS_COMMAND: `bun ${join(__dirname, "test/fake-tts.ts")} {out}`,
		},
	},
});
