import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

const actionsDir = fileURLToPath(new URL("../src/actions/", import.meta.url));
const pluginPath = fileURLToPath(new URL("../src/plugin.ts", import.meta.url));
const manifestPath = fileURLToPath(new URL("../io.github.kosako.herdr-streamdeck.sdPlugin/manifest.json", import.meta.url));

it("manifest の action と plugin の登録が一致する", () => {
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
		UUID: string;
		Actions: Array<{ UUID: string }>;
	};
	const manifestUuids = manifest.Actions.map((action) => action.UUID);
	assert.equal(new Set(manifestUuids).size, manifestUuids.length, "manifest の UUID が重複している");

	const classes = new Map<string, string>();
	const actionUuids: string[] = [];
	for (const file of readdirSync(actionsDir).filter((name) => name.endsWith(".ts"))) {
		const source = readFileSync(join(actionsDir, file), "utf8");
		// 各 action は @action({ UUID: "..." }) の直後に export class を置く。
		const declarations = [...source.matchAll(/@action\(\{\s*UUID:\s*"([^"]+)"\s*\}\)\s*export class (\w+)/g)];
		assert.equal(declarations.length, (source.match(/@action\s*\(/g) ?? []).length, `${file}: 未対応の decorator`);
		assert.equal(declarations.length, (source.match(/\bclass\s+\w+/g) ?? []).length, `${file}: 未対応の class`);
		for (const [, uuid, className] of declarations) {
			assert.ok(!classes.has(className), `${className}: class 名が重複している`);
			classes.set(className, file);
			actionUuids.push(uuid);
		}
	}
	assert.ok(actionUuids.length > 0, "action が見つからない");
	assert.equal(new Set(actionUuids).size, actionUuids.length, "decorator の UUID が重複している");
	for (const uuid of [...manifestUuids, ...actionUuids]) {
		assert.ok(uuid.startsWith(`${manifest.UUID}.`), `${uuid}: plugin の UUID で始まらない`);
	}
	assert.deepEqual(actionUuids.sort(), manifestUuids.sort(), "manifest と decorator の UUID が一致しない");

	const plugin = readFileSync(pluginPath, "utf8");
	// plugin は各 class を named import し、new Class(runner) を直接登録する。
	const imports = [...plugin.matchAll(/import\s+\{\s*(\w+)\s*\}\s+from\s+"\.\/actions\/([^"]+\.ts)";/g)];
	assert.equal(imports.length, (plugin.match(/from\s+["']\.\/actions\//g) ?? []).length, "未対応の action import");
	const importedClasses = imports.map(([, className]) => className);
	assert.equal(new Set(importedClasses).size, importedClasses.length, "action class の import が重複している");
	assert.deepEqual(
			imports.map(([, className, path]) => [className, path]).sort(),
			[...classes.entries()].sort(),
			"import 元と action class が一致しない",
	);

	const registrations = [...plugin.matchAll(/streamDeck\.actions\.registerAction\(\s*new\s+(\w+)\(runner\)\s*\);/g)];
	assert.equal(registrations.length, (plugin.match(/\bregisterAction\s*\(/g) ?? []).length, "未対応の action 登録");
	const registeredClasses = registrations.map(([, className]) => className);
	assert.equal(new Set(registeredClasses).size, registeredClasses.length, "action class の登録が重複している");
	assert.deepEqual(registeredClasses.sort(), [...classes.keys()].sort(), "action class の登録が一致しない");
});
