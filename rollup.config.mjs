import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import url from "node:url";
import { thirdPartyNotices } from "./scripts/third-party-notices.ts";

// Based on the template of @elgato/cli 1.10.5 (`streamdeck create`).

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "io.github.kosako.herdr-streamdeck.sdPlugin";

/**
 * @type {import('rollup').RollupOptions}
 */
const config = {
	input: "src/plugin.ts",
	output: {
		file: `${sdPlugin}/bin/plugin.js`,
		sourcemap: isWatching,
		sourcemapPathTransform: (relativeSourcePath, sourcemapPath) => {
			return url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href;
		}
	},
	plugins: [
		{
			name: "watch-externals",
			buildStart: function () {
				this.addWatchFile(`${sdPlugin}/manifest.json`);
			},
		},
		typescript({
			mapRoot: isWatching ? "./" : undefined
		}),
		nodeResolve({
			browser: false,
			exportConditions: ["node"],
			preferBuiltins: true
		}),
		commonjs(),
		!isWatching && terser(),
		{
			name: "emit-module-package-file",
			generateBundle() {
				this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
			}
		},
		{
			// The bundle is minified, so the license texts go to files next to it: this repository's
			// LICENSE, and the licenses of the bundled packages (the build fails when one is missing).
			name: "emit-license-files",
			generateBundle(_options, bundle) {
				const moduleIds = Object.values(bundle).flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []));
				const fs = { readText: (file) => readFileSync(file, "utf8"), listDir: (dir) => readdirSync(dir) };
				let notices;
				try {
					notices = thirdPartyNotices(moduleIds, fs);
				} catch (error) {
					this.error(error instanceof Error ? error.message : String(error));
				}
				this.emitFile({ fileName: "THIRD_PARTY_NOTICES.txt", source: notices, type: "asset" });
				this.emitFile({ fileName: "LICENSE", source: readFileSync("LICENSE", "utf8"), type: "asset" });
			}
		}
	]
};

export default config;
