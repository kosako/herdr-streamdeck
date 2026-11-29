import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient, HerdrError } from "../../src/herdr/client.ts";
import type { RunOptions, RunResult, Runner } from "../../src/herdr/runner.ts";
import type { SocketRequester, SocketResult } from "../../src/herdr/socket.ts";
import { unusedSocket } from "../fakes.ts";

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
		await new HerdrClient(target, run, unusedSocket).snapshot();
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.file, "/opt/herdr/bin/herdr");
		assert.deepEqual(calls[0]?.args, ["api", "snapshot"]);
		assert.deepEqual(calls[0]?.options.env, { HERDR_SOCKET_PATH: "/tmp/sd-test/herdr.sock" });
		assert.ok((calls[0]?.options.timeoutMs ?? 0) > 0);
	});

	it("returns the parsed snapshot", async () => {
		const { run } = fakeRunner(ok(snapshotResult));
		const snapshot = await new HerdrClient(target, run, unusedSocket).snapshot();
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
		const paneId = await new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "right");
		assert.equal(paneId, "w1:p2");
		assert.deepEqual(calls[0]?.args, ["pane", "split", "w1:p1", "--direction", "right", "--focus"]);
	});

	it("passes the down direction through", async () => {
		const { run, calls } = fakeRunner(ok(splitResult));
		await new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "down");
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
		const tabId = await new HerdrClient(target, run, unusedSocket).createTab("w1");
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
		await new HerdrClient(target, run, unusedSocket).focusTab("w1:t2");
		assert.deepEqual(calls[0]?.args, ["tab", "focus", "w1:t2"]);
	});

	it("treats a tab focus result for another tab as an unknown outcome", async () => {
		const { run } = fakeRunner(ok(tabInfo("w1:t3")));
		await rejectsWith(new HerdrClient(target, run, unusedSocket).focusTab("w1:t2"), {
			kind: "invalid-response",
			outcomeUnknown: true,
		});
	});

	describe("focusPane", () => {
		type Sent = { socketPath: string; request: unknown; timeoutMs: number };

		/** A socket that answers each request through `answer`, which sees the request's ID. */
		function fakeSocket(answer: (id: string) => SocketResult): { request: SocketRequester; sent: Sent[] } {
			const sent: Sent[] = [];
			const request: SocketRequester = async (socketPath, body, options) => {
				sent.push({ socketPath, request: body, timeoutMs: options.timeoutMs });
				const id = (body as { id: string }).id;
				return answer(id);
			};
			return { request, sent };
		}

		const line = (value: unknown): SocketResult => ({ kind: "response", line: JSON.stringify(value) });
		// herdr 0.9.5 answers pane.focus with { type: "pane_info", pane: PaneInfo } for the focused pane.
		const paneInfo = (paneId: string) => ({
			type: "pane_info",
			pane: { pane_id: paneId, tab_id: "w1:t1", workspace_id: "w1", focused: true, cwd: "/tmp/x" },
		});
		const noRun: Runner = async () => assert.fail("the CLI must not run");

		it("sends pane.focus with the pane ID to the configured socket", async () => {
			const { request, sent } = fakeSocket((id) => line({ id, result: paneInfo("w1:p2") }));
			await new HerdrClient(target, noRun, request).focusPane("w1:p2");
			assert.equal(sent.length, 1);
			assert.equal(sent[0]?.socketPath, "/tmp/sd-test/herdr.sock");
			const body = sent[0]?.request as { id: unknown; method: unknown; params: unknown };
			assert.equal(body.method, "pane.focus");
			assert.deepEqual(body.params, { pane_id: "w1:p2" });
			assert.equal(typeof body.id, "string");
			assert.ok((sent[0]?.timeoutMs ?? 0) > 0);
		});

		it("rejects an answer to another request", async () => {
			const { request } = fakeSocket(() => line({ id: "other", result: paneInfo("w1:p2") }));
			await rejectsWith(new HerdrClient(target, noRun, request).focusPane("w1:p2"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a result for another pane", async () => {
			const { request } = fakeSocket((id) => line({ id, result: paneInfo("w1:p3") }));
			await rejectsWith(new HerdrClient(target, noRun, request).focusPane("w1:p2"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("reports herdr's error code without its message", async () => {
			const { request } = fakeSocket((id) =>
				line({ id, error: { code: "pane_not_found", message: "pane w1:p2 not found in /secret" } }),
			);
			await assert.rejects(new HerdrClient(target, noRun, request).focusPane("w1:p2"), (error: unknown) => {
				assert.ok(error instanceof HerdrError);
				assert.equal(error.kind, "command-failed");
				assert.equal(error.code, "pane_not_found");
				assert.equal(error.outcomeUnknown, true);
				assert.ok(!error.message.includes("secret"));
				return true;
			});
		});

		it("reports a timeout and a socket failure as unknown outcomes", async () => {
			const timedOut = fakeSocket(() => ({ kind: "timed-out" }));
			await rejectsWith(new HerdrClient(target, noRun, timedOut.request).focusPane("w1:p2"), {
				kind: "timed-out",
				outcomeUnknown: true,
			});
			const failed = fakeSocket(() => ({ kind: "failed", reason: "ECONNREFUSED" }));
			await rejectsWith(new HerdrClient(target, noRun, failed.request).focusPane("w1:p2"), {
				kind: "socket-failed",
				outcomeUnknown: true,
			});
			assert.equal(timedOut.sent.length + failed.sent.length, 2, "no retry");
		});

		it("rejects an answer that is not JSON", async () => {
			const { request } = fakeSocket(() => ({ kind: "response", line: "not json" }));
			await rejectsWith(new HerdrClient(target, noRun, request).focusPane("w1:p2"), { kind: "invalid-response" });
		});
	});

	describe("processInfo", () => {
		// herdr 0.9.5 answers `pane process-info` with { type: "pane_process_info", process_info: PaneProcessInfo }.
		const info = (fields: Record<string, unknown>) => ({
			type: "pane_process_info",
			process_info: { pane_id: "w1:p1", foreground_processes: [{ name: "zsh", pid: 30669 }], ...fields },
		});

		it("reads the shell pid and the foreground process group of the named pane", async () => {
			const { run, calls } = fakeRunner(ok(info({ shell_pid: 30669, foreground_process_group_id: 30777 })));
			const state = await new HerdrClient(target, run, unusedSocket).processInfo("w1:p1");
			assert.deepEqual(state, { shellPid: 30669, foregroundProcessGroupId: 30777 });
			assert.deepEqual(calls[0]?.args, ["pane", "process-info", "--pane", "w1:p1"]);
		});

		it("reports unknown IDs as null", async () => {
			const { run } = fakeRunner(ok(info({ shell_pid: null })));
			const state = await new HerdrClient(target, run, unusedSocket).processInfo("w1:p1");
			assert.deepEqual(state, { shellPid: null, foregroundProcessGroupId: null });
		});

		it("rejects a reply for another pane or with malformed IDs, without an unknown outcome", async () => {
			for (const reply of [
				{ type: "pane_process_info", process_info: { pane_id: "w1:p2", shell_pid: 1, foreground_process_group_id: 1 } },
				info({ shell_pid: -1, foreground_process_group_id: 1 }),
				info({ shell_pid: 1.5, foreground_process_group_id: 1 }),
				info({ shell_pid: "1", foreground_process_group_id: 1 }),
				{ type: "pane_info", process_info: {} },
			]) {
				const { run } = fakeRunner(ok(reply));
				await rejectsWith(new HerdrClient(target, run, unusedSocket).processInfo("w1:p1"), {
					kind: "invalid-response",
					outcomeUnknown: false,
				});
			}
		});
	});

	it("closes the named pane", async () => {
		const { run, calls } = fakeRunner(ok({ type: "ok" }));
		await new HerdrClient(target, run, unusedSocket).closePane("w1:p2");
		assert.deepEqual(calls[0]?.args, ["pane", "close", "w1:p2"]);
	});

	it("treats an unexpected close reply as an unknown outcome", async () => {
		const { run } = fakeRunner(ok({ type: "pane_info" }));
		await rejectsWith(new HerdrClient(target, run, unusedSocket).closePane("w1:p2"), {
			kind: "invalid-response",
			outcomeUnknown: true,
		});
	});

	it("closes the named tab", async () => {
		const { run, calls } = fakeRunner(ok({ type: "ok" }));
		await new HerdrClient(target, run, unusedSocket).closeTab("w1:t2");
		assert.deepEqual(calls[0]?.args, ["tab", "close", "w1:t2"]);
	});

	it("treats an unexpected tab close reply as an unknown outcome", async () => {
		const { run } = fakeRunner(ok({ type: "tab_info" }));
		await rejectsWith(new HerdrClient(target, run, unusedSocket).closeTab("w1:t2"), {
			kind: "invalid-response",
			outcomeUnknown: true,
		});
	});

	it("toggles zoom of the named pane and returns the new state", async () => {
		const { run, calls } = fakeRunner(ok(zoomResult));
		const zoomed = await new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1");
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
			await rejectsWith(new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "right"), {
				kind: "command-failed",
				code: "server_not_running",
				outcomeUnknown: true,
			});
		});

		it("keeps herdr's error code for any other layout change failure", async () => {
			const { run } = fakeRunner(failure("pane_not_found"));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1"), {
				kind: "command-failed",
				code: "pane_not_found",
				outcomeUnknown: true,
			});
		});

		it("treats a reported error of a read as a plain failure", async () => {
			const { run } = fakeRunner(failure("internal_error"));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).snapshot(), {
				kind: "command-failed",
				code: "internal_error",
				outcomeUnknown: false,
			});
		});

		it("treats a non-zero exit without an error report as unknown for a layout change", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 101, stdout: "", stderr: "panicked" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1"), {
				kind: "command-failed",
				code: undefined,
				outcomeUnknown: true,
			});
		});

		it("treats a non-zero exit of a read as a plain failure", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 2, stdout: "", stderr: "usage" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).snapshot(), {
				kind: "command-failed",
				outcomeUnknown: false,
			});
		});

		it("marks a timed-out layout change as unknown", async () => {
			const { run } = fakeRunner({ kind: "timed-out" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "right"), {
				kind: "timed-out",
				outcomeUnknown: true,
			});
		});

		it("marks a timed-out read as a plain failure", async () => {
			const { run } = fakeRunner({ kind: "timed-out" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).snapshot(), { kind: "timed-out", outcomeUnknown: false });
		});

		it("reports an executable that could not run", async () => {
			const { run } = fakeRunner({ kind: "failed", reason: "could not start: ENOENT" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).snapshot(), { kind: "run-failed" });
		});

		it("rejects output that is not JSON", async () => {
			const { run } = fakeRunner({ kind: "exited", exitCode: 0, stdout: "not json", stderr: "" });
			await rejectsWith(new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a snapshot with an unexpected shape", async () => {
			const { run } = fakeRunner(ok({ type: "session_snapshot", snapshot: { panes: "none" } }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).snapshot(), { kind: "invalid-response" });
		});

		it("rejects a split result without the new pane ID", async () => {
			const { run } = fakeRunner(ok({ type: "pane_info", pane: {} }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "right"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a split result of another type", async () => {
			const { run } = fakeRunner(ok({ type: "pane_current", pane: { pane_id: "w1:p2" } }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).splitPane("w1:p1", "right"), {
				kind: "invalid-response",
			});
		});

		it("rejects a tab create result without the new tab ID", async () => {
			const { run } = fakeRunner(ok({ type: "tab_created", tab: {}, root_pane: {} }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).createTab("w1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a tab create result of another type", async () => {
			const { run } = fakeRunner(ok({ type: "tab_info", tab: { tab_id: "w1:t3" } }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).createTab("w1"), { kind: "invalid-response" });
		});

		it("rejects a zoom result without the zoom state", async () => {
			const { run } = fakeRunner(ok({ type: "pane_zoom", zoom: { pane_id: "w1:p1" } }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1"), {
				kind: "invalid-response",
				outcomeUnknown: true,
			});
		});

		it("rejects a zoom state outside the zoom object", async () => {
			const { run } = fakeRunner(ok({ type: "pane_zoom", zoomed: true }));
			await rejectsWith(new HerdrClient(target, run, unusedSocket).toggleZoom("w1:p1"), { kind: "invalid-response" });
		});
	});
});
