import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { packageDirOf, thirdPartyNotices, type NoticeFs } from "../scripts/third-party-notices.ts";

const root = "/build/repo/node_modules";

/** A file tree held in memory: a path maps to the file's text. */
function fakeFs(files: Record<string, string>): NoticeFs {
	return {
		readText: (path) => {
			const text = files[path];
			assert.ok(text !== undefined, `unexpected read: ${path}`);
			return text;
		},
		listDir: (dir) =>
			Object.keys(files)
				.filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/"))
				.map((path) => path.slice(dir.length + 1)),
	};
}

function pkg(name: string, fields: Record<string, string> = { license: "MIT" }): string {
	return JSON.stringify({ name, version: "1.0.0", ...fields });
}

describe("packageDirOf", () => {
	it("returns the package of a plain and a scoped module", () => {
		assert.equal(packageDirOf(`${root}/ws/lib/websocket.js`), `${root}/ws`);
		assert.equal(packageDirOf(`${root}/@elgato/streamdeck/dist/index.js`), `${root}/@elgato/streamdeck`);
	});

	it("takes the innermost package of a nested node_modules", () => {
		assert.equal(packageDirOf(`${root}/a/node_modules/@s/b/index.js`), `${root}/a/node_modules/@s/b`);
	});

	it("reads the module behind the bundler's virtual prefix and query", () => {
		assert.equal(packageDirOf(`\0${root}/ws/index.js?commonjs-proxy`), `${root}/ws`);
		assert.equal(packageDirOf(`${root}/ws/index.js?commonjs-es-import`), `${root}/ws`);
	});

	it("skips modules that are not under node_modules", () => {
		assert.equal(packageDirOf("/build/repo/src/plugin.ts"), null);
		assert.equal(packageDirOf("\0commonjsHelpers.js"), null);
	});

	it("refuses a node_modules path that names no package", () => {
		assert.throws(() => packageDirOf(`${root}/ws`), /cannot tell the package/);
		assert.throws(() => packageDirOf(`${root}/@elgato/index.js`), /cannot tell the package/);
		assert.throws(() => packageDirOf(`${root}//index.js`), /cannot tell the package/);
	});
});

describe("thirdPartyNotices", () => {
	it("lists each bundled package once, by name, with its license files", () => {
		const fs = fakeFs({
			[`${root}/ws/package.json`]: pkg("ws"),
			[`${root}/ws/LICENSE`]: "ws license\n",
			[`${root}/ws/index.js`]: "",
			[`${root}/@elgato/utils/package.json`]: pkg("@elgato/utils"),
			[`${root}/@elgato/utils/LICENSE.md`]: "utils license",
			[`${root}/tslib/package.json`]: pkg("tslib", { license: "0BSD" }),
			[`${root}/tslib/LICENSE.txt`]: "tslib license",
			[`${root}/tslib/CopyrightNotice.txt`]: "tslib notice",
			[`${root}/tslib/license.js`]: "not a license",
		});

		const text = thirdPartyNotices(
			[
				"/build/repo/src/plugin.ts",
				`${root}/ws/lib/a.js`,
				`\0${root}/ws/index.js?commonjs-proxy`,
				`${root}/tslib/tslib.es6.mjs`,
				`${root}/@elgato/utils/dist/index.js`,
			],
			fs,
		);

		const headings = text.split("\n").filter((line) => /^\S+ 1\.0\.0 \(/.test(line));
		assert.deepEqual(headings, ["@elgato/utils 1.0.0 (MIT)", "tslib 1.0.0 (0BSD)", "ws 1.0.0 (MIT)"]);
		assert.match(text, /ws license/);
		assert.match(text, /utils license/);
		assert.match(text, /CopyrightNotice\.txt\n\ntslib notice/);
		assert.match(text, /LICENSE\.txt\n\ntslib license/);
		assert.doesNotMatch(text, /not a license/);
	});

	it("writes only the header when nothing comes from node_modules", () => {
		const text = thirdPartyNotices(["/build/repo/src/plugin.ts"], fakeFs({}));
		assert.match(text, /^Third-party notices for herdr-streamdeck\n/);
		assert.doesNotMatch(text, /={72}/);
	});

	it("fails when a bundled package ships no license file", () => {
		const fs = fakeFs({ [`${root}/ws/package.json`]: pkg("ws"), [`${root}/ws/README.md`]: "" });
		assert.throws(() => thirdPartyNotices([`${root}/ws/index.js`], fs), /ships no license file: ws/);
	});

	it("does not take a notice file for the license text", () => {
		const fs = fakeFs({ [`${root}/ws/package.json`]: pkg("ws"), [`${root}/ws/NOTICE`]: "notice only" });
		assert.throws(() => thirdPartyNotices([`${root}/ws/index.js`], fs), /ships no license file: ws/);
	});

	it("fails when a bundled package lacks its license field", () => {
		const fs = fakeFs({ [`${root}/ws/package.json`]: JSON.stringify({ name: "ws", version: "1.0.0" }), [`${root}/ws/LICENSE`]: "x" });
		assert.throws(() => thirdPartyNotices([`${root}/ws/index.js`], fs), /lacks its name, version or license field/);
	});

	it("fails when a bundled package has a blank name or version", () => {
		const blankName = fakeFs({ [`${root}/ws/package.json`]: pkg(" "), [`${root}/ws/LICENSE`]: "x" });
		assert.throws(() => thirdPartyNotices([`${root}/ws/index.js`], blankName), /lacks its name/);
		const noVersion = fakeFs({
			[`${root}/ws/package.json`]: JSON.stringify({ name: "ws", license: "MIT" }),
			[`${root}/ws/LICENSE`]: "x",
		});
		assert.throws(() => thirdPartyNotices([`${root}/ws/index.js`], noVersion), /lacks its name/);
	});
});
