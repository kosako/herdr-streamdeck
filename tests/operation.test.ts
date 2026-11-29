import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient, type HerdrTarget } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import type { FocusedPane } from "../src/herdr/snapshot.ts";
import { OperationRefused, OperationRunner } from "../src/operation.ts";
import { unusedSocket } from "./fakes.ts";

const settings = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };
const loadSettings = async (): Promise<unknown> => settings;

function snapshotOutput(focused: { workspace?: string | null; tab?: string | null; pane?: string | null }): RunResult {
	const result = {
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: focused.workspace === undefined ? "w1" : focused.workspace,
			focused_tab_id: focused.tab === undefined ? "w1:t1" : focused.tab,
			focused_pane_id: focused.pane === undefined ? "w1:p2" : focused.pane,
			tabs: [{ tab_id: "w1:t1", workspace_id: "w1" }],
			panes: [
				{ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1" },
				{ pane_id: "w1:p2", tab_id: "w1:t1", workspace_id: "w1" },
			],
		},
	};
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

/** A runner that answers every call with the next prepared result and records the calls. */
function scriptedRunner(results: RunResult[]): { run: Runner; calls: { args: readonly string[]; socket: string | undefined }[] } {
	const calls: { args: readonly string[]; socket: string | undefined }[] = [];
	const run: Runner = async (_file, args, options) => {
		calls.push({ args, socket: options.env.HERDR_SOCKET_PATH });
		const next = results.shift();
		assert.ok(next !== undefined, `unexpected call: ${args.join(" ")}`);
		return next;
	};
	return { run, calls };
}

function runnerWith(run: Runner): { runner: OperationRunner; targets: HerdrTarget[] } {
	const targets: HerdrTarget[] = [];
	const runner = new OperationRunner((target) => {
		targets.push(target);
		return new HerdrClient(target, run, unusedSocket);
	});
	return { runner, targets };
}

describe("OperationRunner", () => {
	it("reads the snapshot and acts on the focused pane through the configured socket", async () => {
		const { run, calls } = scriptedRunner([snapshotOutput({})]);
		const { runner, targets } = runnerWith(run);
		const seen: FocusedPane[] = [];
		const tabs: string[][] = [];
		const outcome = await runner.run(loadSettings, async (_client, pane, snapshot) => {
			seen.push(pane);
			tabs.push(snapshot.tabs.map((tab) => tab.tabId));
		});
		assert.deepEqual(outcome, { ok: true });
		assert.deepEqual(seen, [{ workspaceId: "w1", tabId: "w1:t1", paneId: "w1:p2" }]);
		// The operation gets the same snapshot that the focused pane came from.
		assert.deepEqual(tabs, [["w1:t1"]]);
		assert.deepEqual(targets, [settings]);
		assert.deepEqual(calls, [{ args: ["api", "snapshot"], socket: "/tmp/sd-test/herdr.sock" }]);
	});

	it("does not start herdr when the settings are invalid", async () => {
		const { run, calls } = scriptedRunner([]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(async () => ({ herdrPath: "herdr", socketPath: settings.socketPath }), async () => {
			assert.fail("operation must not run");
		});
		assert.deepEqual(outcome, {
			ok: false,
			reason: "settings",
			detail: "herdr path must be absolute",
			outcomeUnknown: false,
		});
		assert.equal(calls.length, 0);
	});

	it("does nothing when no pane has focus", async () => {
		const { run } = scriptedRunner([snapshotOutput({ pane: null })]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(loadSettings, async () => {
			assert.fail("operation must not run");
		});
		assert.equal(outcome.ok, false);
		assert.equal(!outcome.ok && outcome.reason, "no-focus");
	});

	it("does nothing when the focused IDs disagree with the pane list", async () => {
		const { run } = scriptedRunner([snapshotOutput({ tab: "w1:t9" })]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(loadSettings, async () => {
			assert.fail("operation must not run");
		});
		assert.equal(!outcome.ok && outcome.reason, "inconsistent");
	});

	it("reports a failed snapshot without running the operation", async () => {
		const { run } = scriptedRunner([{ kind: "timed-out" }]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(loadSettings, async () => {
			assert.fail("operation must not run");
		});
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, false);
	});

	it("passes on an unknown outcome of a failed layout change", async () => {
		const { run, calls } = scriptedRunner([snapshotOutput({}), { kind: "timed-out" }]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(loadSettings, async (client, pane) => {
			await client.splitPane(pane.paneId, "right");
		});
		assert.equal(!outcome.ok && outcome.reason, "herdr");
		assert.equal(!outcome.ok && outcome.outcomeUnknown, true);
		// The split was attempted once and not retried.
		assert.deepEqual(
			calls.map((call) => call.args),
			[
				["api", "snapshot"],
				["pane", "split", "w1:p2", "--direction", "right", "--focus"],
			],
		);
	});

	it("drops a press that arrives while an operation is running", async () => {
		const { run, calls } = scriptedRunner([snapshotOutput({}), snapshotOutput({})]);
		const { runner } = runnerWith(run);
		let release: () => void = () => {};
		const blocked = new Promise<void>((resolve) => {
			release = resolve;
		});
		const first = runner.run(loadSettings, async () => {
			await blocked;
		});
		const second = await runner.run(loadSettings, async () => {
			assert.fail("second operation must not run");
		});
		assert.deepEqual(second, {
			ok: false,
			reason: "busy",
			detail: "another operation is running",
			outcomeUnknown: false,
		});
		release();
		assert.deepEqual(await first, { ok: true });
		assert.equal(calls.length, 1);

		// Once the first operation has finished, the next press runs.
		assert.deepEqual(await runner.run(loadSettings, async () => {}), { ok: true });
		assert.equal(calls.length, 2);
	});

	it("reports a refusal as an outcome without an unknown change", async () => {
		const { run } = scriptedRunner([snapshotOutput({})]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(loadSettings, async () => {
			throw new OperationRefused("something runs in the pane's foreground");
		});
		assert.deepEqual(outcome, {
			ok: false,
			reason: "refused",
			detail: "something runs in the pane's foreground",
			outcomeUnknown: false,
		});
	});

	it("frees the runner after an unexpected error and rethrows it", async () => {
		const { run } = scriptedRunner([snapshotOutput({}), snapshotOutput({})]);
		const { runner } = runnerWith(run);
		await assert.rejects(
			runner.run(loadSettings, async () => {
				throw new Error("bug");
			}),
			/bug/,
		);
		assert.deepEqual(await runner.run(loadSettings, async () => {}), { ok: true });
	});

	it("drops a press that arrives while the previous press is still reading the settings", async () => {
		const { run, calls } = scriptedRunner([snapshotOutput({})]);
		const { runner } = runnerWith(run);
		let releaseSettings: () => void = () => {};
		const settingsRead = new Promise<void>((resolve) => {
			releaseSettings = resolve;
		});
		const first = runner.run(async () => {
			await settingsRead;
			return settings;
		}, async () => {});
		let loaded = 0;
		const second = await runner.run(async () => {
			loaded += 1;
			return settings;
		}, async () => {
			assert.fail("second operation must not run");
		});
		assert.equal(!second.ok && second.reason, "busy");
		assert.equal(loaded, 0, "a dropped press does not read the settings");
		releaseSettings();
		assert.deepEqual(await first, { ok: true });
		assert.equal(calls.length, 1);
	});

	it("reports a failure to read the settings without their values and frees the runner", async () => {
		const { run, calls } = scriptedRunner([snapshotOutput({})]);
		const { runner } = runnerWith(run);
		const outcome = await runner.run(async () => {
			throw new TypeError("value /secret/path was rejected");
		}, async () => {
			assert.fail("operation must not run");
		});
		assert.deepEqual(outcome, {
			ok: false,
			reason: "settings",
			detail: "could not read the settings (TypeError)",
			outcomeUnknown: false,
		});
		assert.equal(calls.length, 0);
		assert.deepEqual(await runner.run(loadSettings, async () => {}), { ok: true });
	});
});
