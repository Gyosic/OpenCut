/**
 * Bun test preload: support ESM-integration `.wasm` imports.
 *
 * `opencut-wasm` is built by wasm-bindgen with the `bundler` target, which does
 * `import * as wasm from "./opencut_wasm_bg.wasm"`. Next.js/Turbopack resolve
 * that in the app, but Bun's runtime does not, so tests touching wasm-backed
 * helpers failed with `wasm.__wbindgen_start is not a function`. This plugin
 * instantiates the module synchronously with its declared imports and
 * re-exports the instance exports, matching the bundler semantics.
 */
import { readFileSync } from "node:fs";
import { plugin } from "bun";

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

plugin({
	name: "wasm-esm-integration",
	setup(build) {
		build.onLoad({ filter: /\.wasm$/ }, ({ path }) => {
			const module = new WebAssembly.Module(readFileSync(path));
			const importModules = [
				...new Set(WebAssembly.Module.imports(module).map((i) => i.module)),
			];
			const exportNames = WebAssembly.Module.exports(module).map(
				(e) => e.name,
			);
			const invalid = exportNames.filter((name) => !IDENTIFIER.test(name));
			if (invalid.length > 0) {
				throw new Error(
					`wasm-esm-integration: unsupported export names in ${path}: ${invalid.join(", ")}`,
				);
			}

			const lines = [
				'import { readFileSync } from "node:fs";',
				...importModules.map(
					(specifier, index) =>
						`import * as __import${index} from ${JSON.stringify(specifier)};`,
				),
				`const __module = new WebAssembly.Module(readFileSync(${JSON.stringify(path)}));`,
				`const __instance = new WebAssembly.Instance(__module, {${importModules
					.map(
						(specifier, index) => `${JSON.stringify(specifier)}: __import${index}`,
					)
					.join(", ")}});`,
				...exportNames.map(
					(name) => `export const ${name} = __instance.exports.${name};`,
				),
			];
			return { contents: lines.join("\n"), loader: "js" };
		});
	},
});
