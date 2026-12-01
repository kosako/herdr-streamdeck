import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import type { SocketRequester, SocketResult } from "../src/herdr/socket.ts";
import { OperationRunner } from "../src/operation.ts";
import { focusAdjacentPane } from "../src/pane-focus.ts";

const settings = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };
const loadSettings = async (): Promise<unknown> => settings;

/** A snapshot whose focused tab has `paneIds` in this order, with focus on the first. */
function snapshotWithPanes(paneIds: string[]): RunResult {
	const result = {
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: "w1",
			focused_tab_id: "w1:t1",
			focused_pane_id: paneIds[0],
			tabs: [{ tab_id: "w1:t1", workspace_id: "w1" }],
			panes: paneIds.map((paneId) => ({ pane_id: paneId, tab_id: "w1:t1", workspace_id: "w1" })),
		},
	};
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

function scripted(snapshot: RunResult, socketAnswer: (id: string, paneId: string) => SocketResult) {
	const cliCalls: (readonly string[])[] = [];
	const focused: string[] = [];
	const run: Runner = async (_file, args) => {
		cliCalls.push(args);
		assert.equal(cliCalls.length, 1, "only the snapshot runs through the CLI");
		return snapshot;
	};
	const request: SocketRequester = async (socketPath, body) => {
		assert.equal(socketPath, settings.socketPath);
		const { id, params } = body as { id: string; params: { pane_id: string } };
		focused.push(params.pane_id);
		return socketAnswer(id, params.pane_id);
	};
	const runner = new OperationRunner((target) => new HerdrClient(target, run, request));
	return { runner, cliCalls, focused };
}

const focusedAnswer = (id: string, paneId: string): SocketResult => ({
	kind: "response",
	line: JSON.stringify({ id, result: { type: "pane_info", pane: { pane_id: paneId } } }),
});

describe("focusAdjacentPane", () => {
	it("focuses the next pane in snapshot order", async () => {
		const { runner, focused } = scripted(snapshotWithPanes(["w1:p1", "w1:p4", "w1:p2"]), focusedAnswer);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentPane("next")), { ok: true });
		assert.deepEqual(focused, ["w1:p4"]);
	});

	it("wraps to the last pane when going back from the first", async () => {
		const { runner, focused } = scripted(snapshotWithPanes(["w1:p1", "w1:p4", "w1:p2"]), focusedAnswer);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentPane("previous")), { ok: true });
		assert.deepEqual(focused, ["w1:p2"]);
	});

	it("does not contact the socket when the tab has a single pane", async () => {
		const { runner, focused } = scripted(snapshotWithPanes(["w1:p1"]), focusedAnswer);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentPane("next")), { ok: true });
		assert.deepEqual(focused, []);
	});

	it("refuses a duplicate non-focused pane ID without contacting the socket", async () => {
		const { runner, cliCalls, focused } = scripted(snapshotWithPanes(["w1:p1", "w1:p2", "w1:p2"]), focusedAnswer);
		assert.deepEqual(await runner.run(loadSettings, focusAdjacentPane("next")), {
			ok: false,
			reason: "refused",
			detail: "the snapshot's tab and pane lists disagree",
			outcomeUnknown: false,
		});
		assert.deepEqual(cliCalls, [["api", "snapshot"]]);
		assert.deepEqual(focused, []);
	});

	it("reports a timed-out pane focus as an unknown outcome and does not retry it", async () => {
		const { runner, focused } = scripted(snapshotWithPanes(["w1:p1", "w1:p2"]), () => ({ kind: "timed-out" }));
		const outcome = await runner.run(loadSettings, focusAdjacentPane("next"));
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, true);
		assert.deepEqual(focused, ["w1:p2"]);
	});
});
