import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient, HerdrError } from "../../src/herdr/client.ts";
import type { RunOptions, RunResult, Runner } from "../../src/herdr/runner.ts";

type Call = { file: string; args: readonly string[]; options: RunOptions };

function fakeRunner(result: RunResult): { run: Runner; calls: Call[] } {
	const calls: Call[] = [];
	const run: Runner = async (file, args, options) => {
		calls.push({ file, args, options });
		return result;
	};
	return { run, calls };
}

const target = { herdrPath: "/opt/herdr/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };

function ok(result: unknown): RunResult {
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

const snapshotResult = {
	type: "session_snapshot",
	snapshot: {
		focused_workspace_id: "w1",
		focused_tab_id: "w1:t1",
		focused_pane_id: "w1:p1",
		tabs: [{ tab_id: "w1:t1", workspace_id: "w1" }],
		panes: [{ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1" }],
	},
};

async function rejectsWith(promise: Promise<unknown>, expected: Partial<HerdrError>): Promise<void> {
	await assert.rejects(promise, (error: unknown) => {
		assert.ok(error instanceof HerdrError);
		for (const [key, value] of Object.entries(expected)) {
			assert.equal(error[key as keyof HerdrError], value, key);
		}
		return true;
	});
}

describe("HerdrClient", () => {
	it("runs the configured executable with only the socket in the environment", async () => {
		const { run, calls } = fakeRunner(ok(snapshotResult));
		await new HerdrClient(target, run).snapshot();
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.file, "/opt/herdr/bin/herdr");
		assert.deepEqual(calls[0]?.args, ["api", "snapshot"]);
		assert.deepEqual(calls[0]?.options.env, { HERDR_SOCKET_PATH: "/tmp/sd-test/herdr.sock" });
		assert.ok((calls[0]?.options.timeoutMs ?? 0) > 0);
	});

	it("returns the parsed snapshot", async () => {
		const { run } = fakeRunner(ok(snapshotResult));
		const snapshot = await new HerdrClient(target, run).snapshot();
		assert.equal(snapshot.focusedPaneId, "w1:p1");
	});

	// Result shapes follow the herdr 0.9.5 schema: pane_info for split, pane_zoom for zoom.
	const splitResult = { type: "pane_info", pane: { pane_id: "w1:p2", tab_id: "w1:t1", workspace_id: "w1" } };
	const zoomResult = {
		type: "pane_zoom",
		zoom: {
			pane_id: "w1:p1",
			focused_pane_id: "w1:p1",
			zoomed: true,
			changed: true,
			zoom_changed: true,
			focus_changed: false,
			layout: {},
		},
	};

	it("splits the named pane, focuses the new pane and returns its ID", async () => {
		const { run, calls } = fakeRunner(ok(splitResult));
		const paneId = await new HerdrClient(target, run).splitPane("w1:p1", "right");
		assert.equal(paneId, "w1:p2");
		assert.deepEqual(calls[0]?.args, ["pane", "split", "w1:p1", "--direction", "right", "--focus"]);
	});

	it("passes the down direction through", async () => {
		const { run, calls } = fakeRunner(ok(splitResult));
		await new HerdrClient(target, run).splitPane("w1:p1", "down");
		assert.deepEqual(calls[0]?.args, ["pane", "split", "w1:p1", "--direction", "down", "--focus"]);
	});

	it("adds a tab to the named workspace, focuses it and returns its ID", async () => {
		const { run, calls } = fakeRunner(
			ok({
				type: "tab_created",
				tab: { tab_id: "w1:t3", workspace_id: "w1", number: 3, focused: true },
				root_pane: { pane_id: "w1:p4", tab_id: "w1:t3", workspace_id: "w1" },
			}),
		);
		const tabId = await new HerdrClient(target, run).createTab("w1");
		assert.equal(tabId, "w1:t3");
		assert.deepEqual(calls[0]?.args, ["tab", "create", "--workspace", "w1", "--focus"]);
	});

	// herdr 0.9.5 answers `tab focus` with { type: "tab_info", tab: TabInfo } for the focused tab.
	const tabInfo = (tabId: string) => ({
		type: "tab_info",
		tab: { tab_id: tabId, workspace_id: "w1", number: 2, label: "2", focused: true, pane_count: 1, agent_status: "unknown" },
	});

	it("focuses the named tab", async () => {
		const { run, calls } = fakeRunner(ok(tabInfo("w1:t2")));
		await new HerdrClient(target, run).focusTab("w1:t2");
		assert.deepEqual(calls[0]?.args, ["tab", "focus", "w1:t2"]);
	});

	it("treats a tab focus result for another tab as an unknown outcome", async () => {
		const { run } = fakeRunner(ok(tabInfo("w1:t3")));
		await rejectsWith(new HerdrClient(target, run).focusTab("w1:t2"), {
			kind: "invalid-response",
			outcomeUnknown: true,
		});
	});

	it("toggles zoom of the named pane and returns the new state", async () => {
		const { run, calls } = fakeRunner(ok(zoomResult));
		const zoomed = await new HerdrClient(target, run).toggleZoom("w1:p1");
		assert.equal(zoomed, true);
		assert.deepEqual(calls[0]?.args, ["pane", "zoom", "w1:p1", "--toggle"]);
	});

	describe("errors", () => {
		function failure(code: string): RunResult {
			return {
				kind: "exited",
				exitCode: 1,
				stdout: "",
				stderr: JSON.stringify({ id: "cli", error: { code, message: "failed" } }),
			};
		}

		it("treats a reported error of a layout change as unknown, whatever the code", async () => {
			const { run } = fakeRunner(failure("server_not_running"));
			await rejectsWith(new HerdrClient(target, run).splitPane("w1:p1", "right"), {
				kind: "command-failed",
				code: "server_not_running",
				outcomeUnknown: true,
			});
		});

		it("keeps herdr's error code for any other layout change failure", async () => {
			const { run } = fakeRunner(failure("pane_not_found"));
			await rejectsWith(new HerdrClient(target, run).toggleZoom("w1:p1"), {
				kind: "command-failed",
				code: "pane_not_found",
				outcomeUnknown: true,
			});
		});

		it("treats a reported error of a read as a plain failure", async () => {
			const { run } = fakeRunner(failure("internal_error"));
			await rejectsWith(new HerdrClient(target, run).snapshot(), {
				kind: "command-failed",
				code: "internal_error",
				outcomeUnknown: false,
			});
		});

		it("treats a non-zero exit without an error report as unknown for a layout change", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 101, stdout: "", stderr: "panicked" });
			await rejectsWith(new HerdrClient(target, run).toggleZoom("w1:p1"), {
				kind: "command-failed",
				code: undefined,
				outcomeUnknown: true,
			});
		});

		it("treats a non-zero exit of a read as a plain failure", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 2, stdout: "", stderr: "usage" });
			await rejectsWith(new HerdrClient(target, run).snapshot(), {
				kind: "command-failed",
				outcomeUnknown: false,
			});
		});

		it("marks a timed-out layout change as unknown", async () => {
			const { run } = fakeRunner({ kind: "timed-out" });
			await rejectsWith(new HerdrClient(target, run).splitPane("w1:p1", "right"), {
				kind: "timed-out",
				outcomeUnknown: true,
			});
		});

		it("marks a timed-out read as a plain failure", async () => {
			const { run } = fakeRunner({ kind: "timed-out" });
			await rejectsWith(new HerdrClient(target, run).snapshot(), { kind: "timed-out", outcomeUnknown: false });
		});

		it("reports an executable that could not run", async () => {
			const { run } = fakeRunner({ kind: "failed", reason: "could not start: ENOENT" });
			await rejectsWith(new HerdrClient(target, run).snapshot(), { kind: "run-failed" });
		});

		it("rejects output that is not JSON", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 0, stdout: "not json", stderr: "" });
			await rejectsWith(new HerdrClient(target, run).toggleZoom("w1:p1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a snapshot with an unexpected shape", async () => {
			const { run } = fakeRunner(ok({ type: "session_snapshot", snapshot: { panes: "none" } }));
			await rejectsWith(new HerdrClient(target, run).snapshot(), { kind: "invalid-response" });
		});

		it("rejects a split result without the new pane ID", async () => {
			const { run } = fakeRunner(ok({ type: "pane_info", pane: {} }));
			await rejectsWith(new HerdrClient(target, run).splitPane("w1:p1", "right"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a split result of another type", async () => {
			const { run } = fakeRunner(ok({ type: "pane_current", pane: { pane_id: "w1:p2" } }));
			await rejectsWith(new HerdrClient(target, run).splitPane("w1:p1", "right"), {
				kind: "invalid-response",
			});
		});

		it("rejects a tab create result without the new tab ID", async () => {
			const { run } = fakeRunner(ok({ type: "tab_created", tab: {}, root_pane: {} }));
			await rejectsWith(new HerdrClient(target, run).createTab("w1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a tab create result of another type", async () => {
			const { run } = fakeRunner(ok({ type: "tab_info", tab: { tab_id: "w1:t3" } }));
			await rejectsWith(new HerdrClient(target, run).createTab("w1"), { kind: "invalid-response" });
		});

		it("rejects a zoom result without the zoom state", async () => {
			const { run } = fakeRunner(ok({ type: "pane_zoom", zoom: { pane_id: "w1:p1" } }));
			await rejectsWith(new HerdrClient(target, run).toggleZoom("w1:p1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a zoom state outside the zoom object", async () => {
			const { run } = fakeRunner(ok({ type: "pane_zoom", zoomed: true }));
			await rejectsWith(new HerdrClient(target, run).toggleZoom("w1:p1"), { kind: "invalid-response" });
		});
	});
});
