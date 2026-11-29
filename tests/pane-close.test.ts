import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import { OperationRunner } from "../src/operation.ts";
import { closeHeldPane, isShellInForeground } from "../src/pane-close.ts";
import { unusedSocket } from "./fakes.ts";

const settings = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };
const loadSettings = async (): Promise<unknown> => settings;
const target = { workspaceId: "w1", tabId: "w1:t1", paneId: "w1:p1" };
const held = (): boolean => true;

function ok(result: unknown): RunResult {
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

/** Focus on w1:p1 in tab w1:t1 by default, with the given tabs and panes of workspace w1. */
function snapshot(options: { focusedPane?: string; tabs?: string[]; panes?: [string, string][] }): RunResult {
	const tabs = options.tabs ?? ["w1:t1", "w1:t2"];
	const panes = options.panes ?? [
		["w1:p1", "w1:t1"],
		["w1:p2", "w1:t1"],
		["w1:p3", "w1:t2"],
	];
	const focusedPane = options.focusedPane ?? "w1:p1";
	return ok({
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: "w1",
			focused_tab_id: panes.find(([paneId]) => paneId === focusedPane)?.[1],
			focused_pane_id: focusedPane,
			tabs: tabs.map((tabId) => ({ tab_id: tabId, workspace_id: "w1" })),
			panes: panes.map(([paneId, tabId]) => ({ pane_id: paneId, tab_id: tabId, workspace_id: "w1" })),
		},
	});
}

function processInfo(shellPid: number | null, groupId: number | null): RunResult {
	return ok({
		type: "pane_process_info",
		process_info: { pane_id: "w1:p1", shell_pid: shellPid, foreground_process_group_id: groupId, foreground_processes: [] },
	});
}

function scripted(results: RunResult[]): { runner: OperationRunner; calls: (readonly string[])[] } {
	const calls: (readonly string[])[] = [];
	const run: Runner = async (_file, args) => {
		calls.push(args);
		const next = results.shift();
		assert.ok(next !== undefined, `unexpected call: ${args.join(" ")}`);
		return next;
	};
	return { runner: new OperationRunner((t) => new HerdrClient(t, run, unusedSocket)), calls };
}

describe("isShellInForeground", () => {
	it("is true only when the shell's own process group holds the foreground", () => {
		assert.equal(isShellInForeground({ shellPid: 30669, foregroundProcessGroupId: 30669 }), true);
		assert.equal(isShellInForeground({ shellPid: 30695, foregroundProcessGroupId: 30777 }), false);
		assert.equal(isShellInForeground({ shellPid: null, foregroundProcessGroupId: 30669 }), false);
		assert.equal(isShellInForeground({ shellPid: 30669, foregroundProcessGroupId: null }), false);
		assert.equal(isShellInForeground({ shellPid: 0, foregroundProcessGroupId: 0 }), false);
	});
});

describe("closeHeldPane", () => {
	it("closes the held pane when nothing runs in its foreground, reading the foreground last", async () => {
		const { runner, calls } = scripted([snapshot({}), processInfo(30669, 30669), ok({ type: "ok" })]);
		assert.deepEqual(await runner.run(loadSettings, closeHeldPane(target, held)), { ok: true });
		assert.deepEqual(calls, [
			["api", "snapshot"],
			["pane", "process-info", "--pane", "w1:p1"],
			["pane", "close", "w1:p1"],
		]);
	});

	it("closes the last pane of a tab when the workspace has another tab", async () => {
		const panes: [string, string][] = [
			["w1:p1", "w1:t1"],
			["w1:p3", "w1:t2"],
		];
		const { runner, calls } = scripted([snapshot({ panes }), processInfo(30669, 30669), ok({ type: "ok" })]);
		assert.deepEqual(await runner.run(loadSettings, closeHeldPane(target, held)), { ok: true });
		assert.equal(calls.length, 3);
	});

	it("refuses without reading the foreground when focus moved during the hold", async () => {
		const { runner, calls } = scripted([snapshot({ focusedPane: "w1:p2" })]);
		const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
		assert.deepEqual(outcome, {
			ok: false,
			reason: "refused",
			detail: "focus moved to another pane during the hold",
			outcomeUnknown: false,
		});
		assert.equal(calls.length, 1);
	});

	it("refuses to close the last pane of the last tab of a workspace", async () => {
		const { runner, calls } = scripted([snapshot({ tabs: ["w1:t1"], panes: [["w1:p1", "w1:t1"]] })]);
		const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
		assert.equal(!outcome.ok && outcome.reason, "refused");
		assert.equal(calls.length, 1);
	});

	it("refuses when something runs in the pane's foreground or the foreground is unknown", async () => {
		for (const info of [processInfo(30695, 30777), processInfo(null, null)]) {
			const { runner, calls } = scripted([snapshot({}), info]);
			const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
			assert.deepEqual(outcome, {
				ok: false,
				reason: "refused",
				detail: "something runs in the pane's foreground",
				outcomeUnknown: false,
			});
			assert.equal(calls.length, 2, "no close");
		}
	});

	it("does not close when the foreground cannot be read", async () => {
		const { runner, calls } = scripted([snapshot({}), ok({ type: "pane_info" })]);
		const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, false);
		assert.equal(calls.length, 2, "no close");
	});

	it("refuses when the snapshot's tab and pane lists disagree for the workspace", async () => {
		// A tab is listed without any pane, so the tab count cannot be trusted.
		const { runner, calls } = scripted([snapshot({ tabs: ["w1:t1", "w1:t9"], panes: [["w1:p1", "w1:t1"]] })]);
		const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
		assert.deepEqual(outcome, {
			ok: false,
			reason: "refused",
			detail: "the snapshot's tab and pane lists disagree",
			outcomeUnknown: false,
		});
		assert.equal(calls.length, 1);
	});

	it("refuses when the key is no longer held after the foreground was read", async () => {
		const { runner, calls } = scripted([snapshot({}), processInfo(30669, 30669)]);
		const outcome = await runner.run(
			loadSettings,
			closeHeldPane(target, () => false),
		);
		assert.deepEqual(outcome, {
			ok: false,
			reason: "refused",
			detail: "the key was released before the pane was closed",
			outcomeUnknown: false,
		});
		assert.equal(calls.length, 2, "no close");
	});

	it("reports a timed-out close as an unknown outcome and does not retry it", async () => {
		const { runner, calls } = scripted([snapshot({}), processInfo(30669, 30669), { kind: "timed-out" }]);
		const outcome = await runner.run(loadSettings, closeHeldPane(target, held));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, true);
		assert.equal(calls.length, 3);
	});
});
