/**
 * Builds the notice file for the third-party packages that the plugin bundle includes.
 *
 * The bundle is minified, so the license comments of the packages are gone. A copy that is handed out
 * as a .streamDeckPlugin must still carry their license texts (the MIT license asks for the copyright
 * and permission notice in every copy), so the build writes them to a file next to the bundle.
 * The build fails when a bundled package has no name, version, license field, or license file.
 */

/** The file reads the notices need. The build passes node:fs; the tests pass a fake. */
export type NoticeFs = {
	readonly readText: (path: string) => string;
	readonly listDir: (path: string) => readonly string[];
};

const NODE_MODULES = "/node_modules/";
// A package must ship a license text (LICENSE, COPYING). Notice files (NOTICE, tslib's CopyrightNotice.txt) go
// in as well, but do not stand in for the license text.
const LICENSE_FILE = /^(licen[cs]e|copying)(-[a-z0-9]+)?(\.(md|txt))?$/i;
const NOTICE_FILE = /^(notice|copyrightnotice)(-[a-z0-9]+)?(\.(md|txt))?$/i;
const RULE = "=".repeat(72);
const THIN_RULE = "-".repeat(72);

/**
 * Returns the directory of the package that a bundled module belongs to, or null when the module is
 * not under node_modules (the plugin's own source and the bundler's virtual helpers).
 * Rollup marks virtual modules with a leading NUL and may add a query such as "?commonjs-proxy".
 */
export function packageDirOf(moduleId: string): string | null {
	const path = moduleId.replace(/^\0/, "").replace(/\?.*$/s, "");
	const at = path.lastIndexOf(NODE_MODULES);
	if (at < 0) {
		return null;
	}

	const parts = path.slice(at + NODE_MODULES.length).split("/");
	const depth = parts[0]?.startsWith("@") ? 2 : 1;
	const name = parts.slice(0, depth);
	if (parts.length <= depth || name.some((part) => part === "" || part === "." || part === "..")) {
		throw new Error(`cannot tell the package of a bundled module: ${moduleId}`);
	}

	return path.slice(0, at + NODE_MODULES.length) + name.join("/");
}

type Notice = {
	readonly name: string;
	readonly version: string;
	readonly license: string;
	readonly texts: readonly { readonly file: string; readonly text: string }[];
};

/** Returns the text of the notice file for the bundled modules. */
export function thirdPartyNotices(moduleIds: Iterable<string>, fs: NoticeFs): string {
	const dirs = new Set<string>();
	for (const id of moduleIds) {
		const dir = packageDirOf(id);
		if (dir !== null) {
			dirs.add(dir);
		}
	}

	const notices = [...dirs].map((dir) => noticeOf(dir, fs)).sort(byNameAndVersion);
	const sections = notices.map((notice) =>
		[
			RULE,
			`${notice.name} ${notice.version} (${notice.license})`,
			...notice.texts.flatMap(({ file, text }) => [THIN_RULE, file, "", text]),
		].join("\n"),
	);

	return [
		"Third-party notices for herdr-streamdeck",
		"",
		"bin/plugin.js bundles the packages below. Each section names the package, its version and license,",
		"and gives the license files that the package ships.",
		"",
		...sections,
		"",
	].join("\n");
}

function noticeOf(dir: string, fs: NoticeFs): Notice {
	const manifest: unknown = JSON.parse(fs.readText(`${dir}/package.json`));
	const name = stringField(manifest, "name");
	const version = stringField(manifest, "version");
	const license = stringField(manifest, "license");
	if (name === null || version === null || license === null) {
		throw new Error(`a bundled package lacks its name, version or license field: ${dir}`);
	}

	const entries = fs.listDir(dir);
	if (!entries.some((file) => LICENSE_FILE.test(file))) {
		throw new Error(`a bundled package ships no license file: ${name}`);
	}

	const files = entries.filter((file) => LICENSE_FILE.test(file) || NOTICE_FILE.test(file)).sort();

	return { name, version, license, texts: files.map((file) => ({ file, text: fs.readText(`${dir}/${file}`).trim() })) };
}

function stringField(value: unknown, key: string): string | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}

	const field: unknown = (value as Record<string, unknown>)[key];
	return typeof field === "string" && field.trim() !== "" ? field : null;
}

function byNameAndVersion(a: Notice, b: Notice): number {
	return a.name === b.name ? compare(a.version, b.version) : compare(a.name, b.name);
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}
