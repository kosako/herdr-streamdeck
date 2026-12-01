import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import { OperationRunner } from "../src/operation.ts";
import { focusAdjacentTab } from "../src/tab-focus.ts";
import { unusedSocket } from "./fakes.ts";

const settings = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };
const loadSettings = async (): Promise<unknown> => settings;

function ok(result: unknown): RunResult {
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

/** A snapshot whose focused workspace has `tabIds` in this display order, with focus on the first. */
function snapshotWithTabs(tabIds: string[]): RunResult {
	return ok({
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: "w1",
			focused_tab_id: tabIds[0],
			focused_pane_id: "w1:p1",
			tabs: tabIds.map((tabId) => ({ tab_id: tabId, workspace_id: "w1" })),
			panes: [{ pane_id: "w1:p1", tab_id: tabIds[0], workspace_id: "w1" }],
		},
	});
}

function tabInfo(tabId: string): RunResult {
	return ok({ type: "tab_info", tab: { tab_id: tabId, workspace_id: "w1", focused: true } });
}

function scripted(results: RunResult[]): { runner: OperationRunner; calls: (readonly string[])[] } {
	const calls: (readonly string[])[] = [];
	const run: Runner = async (_file, args) => {
		calls.push(args);
		const next = results.shift();
		assert.ok(next !== undefined, `unexpected call: ${args.join(" ")}`);
		return next;
	};
	return { runner: new OperationRunner((target) => new HerdrClient(target, run, unusedSocket)), calls };
}

describe("focusAdjacentTab", () => {
	it("focuses the next tab in display order", async () => {
		const { runner, calls } = scripted([snapshotWithTabs(["w1:t1", "w1:t3", "w1:t2"]), tabInfo("w1:t3")]);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentTab("next")), { ok: true });
		assert.deepEqual(calls, [
			["api", "snapshot"],
			["tab", "focus", "w1:t3"],
		]);
	});

	it("wraps to the last tab when going back from the first", async () => {
		const { runner, calls } = scripted([snapshotWithTabs(["w1:t1", "w1:t3", "w1:t2"]), tabInfo("w1:t2")]);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentTab("previous")), { ok: true });
		assert.deepEqual(calls[1], ["tab", "focus", "w1:t2"]);
	});

	it("does not call herdr again when the workspace has a single tab", async () => {
		const { runner, calls } = scripted([snapshotWithTabs(["w1:t1"])]);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentTab("next")), { ok: true });
		assert.deepEqual(calls, [["api", "snapshot"]]);
	});

	it("refuses a duplicate non-focused tab ID without calling herdr to focus", async () => {
		const { runner, calls } = scripted([snapshotWithTabs(["w1:t1", "w1:t2", "w1:t2"])]);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentTab("next")), {
			ok: false,
			reason: "refused",
			detail: "the snapshot's tab and pane lists disagree",
			outcomeUnknown: false,
		});
		assert.deepEqual(calls, [["api", "snapshot"]]);
	});

	it("reports a timed-out tab focus as an unknown outcome and does not retry it", async () => {
		const { runner, calls } = scripted([snapshotWithTabs(["w1:t1", "w1:t2"]), { kind: "timed-out" }]);
		const outcome = await runner.run(loadSettings, focusAdjacentTab("next"));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, true);
		assert.equal(calls.length, 2);
	});
});
