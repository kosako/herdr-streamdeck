import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import { OperationRunner } from "../src/operation.ts";
import { closeHeldTab } from "../src/tab-close.ts";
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

function processInfo(paneId: string, shellPid: number | null, groupId: number | null): RunResult {
	return ok({
		type: "pane_process_info",
		process_info: { pane_id: paneId, shell_pid: shellPid, foreground_process_group_id: groupId, foreground_processes: [] },
	});
}

const idle = (paneId: string): RunResult => processInfo(paneId, 30669, 30669);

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

function refused(detail: string): unknown {
	return { ok: false, reason: "refused", detail, outcomeUnknown: false };
}

describe("closeHeldTab", () => {
	it("closes the held tab when nothing runs in any of its panes, reading every foreground first", async () => {
		const { runner, calls } = scripted([snapshot({}), idle("w1:p1"), idle("w1:p2"), ok({ type: "ok" })]);
		assert.deepEqual(await runner.run(loadSettings, closeHeldTab(target, held)), { ok: true });
		assert.deepEqual(calls, [
			["api", "snapshot"],
			["pane", "process-info", "--pane", "w1:p1"],
			["pane", "process-info", "--pane", "w1:p2"],
			["tab", "close", "w1:t1"],
		]);
	});

	it("still closes the held tab when focus moved to another pane of the same tab", async () => {
		const { runner, calls } = scripted([
			snapshot({ focusedPane: "w1:p2" }),
			idle("w1:p1"),
			idle("w1:p2"),
			ok({ type: "ok" }),
		]);
		assert.deepEqual(await runner.run(loadSettings, closeHeldTab(target, held)), { ok: true });
		assert.deepEqual(calls.at(-1), ["tab", "close", "w1:t1"]);
	});

	it("refuses without reading any foreground when focus moved to another tab during the hold", async () => {
		const { runner, calls } = scripted([snapshot({ focusedPane: "w1:p3" })]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.deepEqual(outcome, refused("focus moved to another tab during the hold"));
		assert.equal(calls.length, 1);
	});

	it("refuses to close the last tab of a workspace, even with several panes", async () => {
		const panes: [string, string][] = [
			["w1:p1", "w1:t1"],
			["w1:p2", "w1:t1"],
		];
		const { runner, calls } = scripted([snapshot({ tabs: ["w1:t1"], panes })]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.deepEqual(outcome, refused("closing the last tab would close the workspace"));
		assert.equal(calls.length, 1);
	});

	it("refuses when something runs in the foreground of any pane, or a foreground is unknown", async () => {
		for (const second of [processInfo("w1:p2", 30695, 30777), processInfo("w1:p2", null, null)]) {
			const { runner, calls } = scripted([snapshot({}), idle("w1:p1"), second]);
			const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
			assert.deepEqual(outcome, refused("something runs in the foreground of a pane in the tab"));
			assert.equal(calls.length, 3, "no close");
		}
	});

	it("stops at the first busy pane", async () => {
		const { runner, calls } = scripted([snapshot({}), processInfo("w1:p1", 30695, 30777)]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.deepEqual(outcome, refused("something runs in the foreground of a pane in the tab"));
		assert.equal(calls.length, 2);
	});

	it("does not close when a foreground cannot be read", async () => {
		// The reply names another pane, so it says nothing about w1:p2.
		const { runner, calls } = scripted([snapshot({}), idle("w1:p1"), idle("w1:p1")]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, false);
		assert.equal(calls.length, 3, "no close");
	});

	it("refuses when the snapshot's tab and pane lists disagree for the workspace", async () => {
		// A tab is listed without any pane, so the tab count cannot be trusted.
		const { runner, calls } = scripted([snapshot({ tabs: ["w1:t1", "w1:t2", "w1:t9"] })]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.deepEqual(outcome, refused("the snapshot's tab and pane lists disagree"));
		assert.equal(calls.length, 1);
	});

	it("refuses when a pane of the tab is listed again under another workspace", async () => {
		const result = snapshot({});
		const parsed = JSON.parse(result.kind === "exited" ? result.stdout : "{}");
		parsed.result.snapshot.tabs.push({ tab_id: "w2:t1", workspace_id: "w2" });
		parsed.result.snapshot.panes.push({ pane_id: "w1:p2", tab_id: "w2:t1", workspace_id: "w2" });
		const { runner, calls } = scripted([{ kind: "exited", exitCode: 0, stdout: JSON.stringify(parsed), stderr: "" }]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.deepEqual(outcome, refused("the snapshot's tab and pane lists disagree"));
		assert.equal(calls.length, 1);
	});

	it("refuses when the key is no longer held after the foregrounds were read", async () => {
		const { runner, calls } = scripted([snapshot({}), idle("w1:p1"), idle("w1:p2")]);
		const outcome = await runner.run(
			loadSettings,
			closeHeldTab(target, () => false),
		);
		assert.deepEqual(outcome, refused("the key was released before the tab was closed"));
		assert.equal(calls.length, 3, "no close");
	});

	it("reports a timed-out close as an unknown outcome and does not retry it", async () => {
		const { runner, calls } = scripted([snapshot({}), idle("w1:p1"), idle("w1:p2"), { kind: "timed-out" }]);
		const outcome = await runner.run(loadSettings, closeHeldTab(target, held));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, true);
		assert.equal(calls.length, 4);
	});
});
