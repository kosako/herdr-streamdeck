import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HerdrClient } from "../src/herdr/client.ts";
import type { RunResult, Runner } from "../src/herdr/runner.ts";
import type { FocusedPane } from "../src/herdr/snapshot.ts";
import { HOLD_MS, HoldGate, type HeldOperation, type Schedule } from "../src/hold.ts";
import { OperationRunner, type OperationOutcome, type PaneOperation } from "../src/operation.ts";
import { unusedSocket } from "./fakes.ts";

const settings = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };
const loadSettings = async (): Promise<unknown> => settings;

function snapshot(focusedPane: string | null = "w1:p1"): RunResult {
	const result = {
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: "w1",
			focused_tab_id: "w1:t1",
			focused_pane_id: focusedPane,
			tabs: [{ tab_id: "w1:t1", workspace_id: "w1" }],
			panes: [
				{ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1" },
				{ pane_id: "w1:p2", tab_id: "w1:t1", workspace_id: "w1" },
			],
		},
	};
	return { kind: "exited", exitCode: 0, stdout: JSON.stringify({ id: "cli", result }), stderr: "" };
}

/** A CLI that answers each call with the next entry; an entry may be a promise that the test settles. */
function cli(results: (RunResult | Promise<RunResult>)[]) {
	const calls: (readonly string[])[] = [];
	const run: Runner = async (_file, args) => {
		calls.push(args);
		const next = results.shift();
		assert.ok(next !== undefined, `unexpected call: ${args.join(" ")}`);
		return next;
	};
	return { runner: new OperationRunner((t) => new HerdrClient(t, run, unusedSocket)), calls };
}

/** Timers that fire only when the test says so. Cancelled timers can still be fired, to test stale callbacks. */
function manualTimers() {
	const timers: { callback: () => Promise<void>; ms: number; cancelled: boolean }[] = [];
	const schedule: Schedule = (callback, ms) => {
		const timer = { callback, ms, cancelled: false };
		timers.push(timer);
		return () => {
			timer.cancelled = true;
		};
	};
	return { schedule, timers };
}

/**
 * An operation that records the target it was built for, the pane it ran on, and whether the key
 * was still held at its end. It waits for `gate` first, standing in for herdr reads before a close.
 */
function recording(gate: Promise<void> = Promise.resolve()) {
	const ran: { target: FocusedPane; pane: FocusedPane; held: boolean }[] = [];
	const operation: HeldOperation = (target, isHeld): PaneOperation => async (_client, pane) => {
		await gate;
		ran.push({ target, pane, held: isHeld() });
	};
	return { operation, ran };
}

function setup(results: (RunResult | Promise<RunResult>)[], operation?: HeldOperation) {
	const { runner, calls } = cli(results);
	const timers = manualTimers();
	const record = recording();
	const errors: unknown[] = [];
	const gate = new HoldGate(
		{ runner, loadSettings, schedule: timers.schedule, holdMs: HOLD_MS, onError: (error) => errors.push(error) },
		operation ?? record.operation,
	);
	const reports: OperationOutcome[] = [];
	const report = async (outcome: OperationOutcome) => {
		reports.push(outcome);
	};
	return { gate, runner, calls, timers: timers.timers, ran: record.ran, reports, report, errors };
}

const p1 = { workspaceId: "w1", tabId: "w1:t1", paneId: "w1:p1" };

describe("HoldGate", () => {
	it("runs the operation on the pane that had focus once the key is held for the hold time", async () => {
		const t = setup([snapshot(), snapshot()]);
		await t.gate.press("key-1", t.report);
		assert.deepEqual(t.reports, [], "reading the target shows nothing");
		assert.equal(t.timers.length, 1);
		assert.equal(t.timers[0]?.ms, 1000);
		await t.timers[0]?.callback();
		assert.deepEqual(t.ran, [{ target: p1, pane: p1, held: true }]);
		assert.deepEqual(t.reports, [{ ok: true }]);
		// Releasing after the operation ended changes nothing.
		t.gate.release("key-1");
		assert.deepEqual(t.reports, [{ ok: true }]);
	});

	it("does nothing when the key is released before the hold time", async () => {
		const t = setup([snapshot()]);
		await t.gate.press("key-1", t.report);
		t.gate.release("key-1");
		assert.equal(t.timers[0]?.cancelled, true);
		// Even a timer that fires anyway belongs to a press that no longer exists.
		await t.timers[0]?.callback();
		assert.deepEqual(t.ran, []);
		assert.deepEqual(t.reports, []);
		assert.equal(t.calls.length, 1, "only the target was read");
	});

	it("needs a full hold again after the key is released and pressed again", async () => {
		const t = setup([snapshot(), snapshot(), snapshot()]);
		await t.gate.press("key-1", t.report);
		t.gate.release("key-1");
		await t.gate.press("key-1", t.report);
		assert.equal(t.timers.length, 2);
		await t.timers[0]?.callback();
		assert.deepEqual(t.ran, [], "the first press's timer does nothing");
		await t.timers[1]?.callback();
		assert.equal(t.ran.length, 1);
	});

	it("keeps holds of different keys apart", async () => {
		const t = setup([snapshot(), snapshot(), snapshot()]);
		await t.gate.press("key-1", t.report);
		await t.gate.press("key-2", t.report);
		t.gate.release("key-1");
		await t.timers[1]?.callback();
		assert.equal(t.ran.length, 1);
		assert.equal(t.timers[0]?.cancelled, true);
	});

	it("refuses when the target was not read before the hold ended, and ignores the late answer", async () => {
		let answer: (result: RunResult) => void = () => {};
		const pending = new Promise<RunResult>((resolve) => {
			answer = resolve;
		});
		const t = setup([pending]);
		const pressing = t.gate.press("key-1", t.report);
		await t.timers[0]?.callback();
		assert.deepEqual(t.reports, [
			{
				ok: false,
				reason: "refused",
				detail: "the focused pane was not read before the hold ended",
				outcomeUnknown: false,
			},
		]);
		answer(snapshot());
		await pressing;
		assert.equal(t.reports.length, 1, "the late answer shows nothing");
		assert.deepEqual(t.ran, []);
	});

	it("reports a key down that cannot read the focused pane and cancels the hold", async () => {
		const t = setup([snapshot(null)]);
		await t.gate.press("key-1", t.report);
		assert.equal(t.reports.length, 1);
		assert.equal(!t.reports[0]?.ok && t.reports[0]?.reason, "no-focus");
		assert.equal(t.timers[0]?.cancelled, true);
		await t.timers[0]?.callback();
		assert.deepEqual(t.ran, []);
		assert.equal(t.reports.length, 1);
	});

	it("reports a hold that the runner dropped because another operation was running", async () => {
		const t = setup([snapshot(), snapshot()]);
		await t.gate.press("key-1", t.report);
		let release: () => void = () => {};
		const blocked = new Promise<void>((resolve) => {
			release = resolve;
		});
		const other = t.runner.run(loadSettings, async () => {
			await blocked;
		});
		await t.timers[0]?.callback();
		assert.deepEqual(t.reports, [
			{ ok: false, reason: "refused", detail: "another operation was running", outcomeUnknown: false },
		]);
		assert.deepEqual(t.ran, []);
		release();
		await other;
	});

	it("tells the operation that the key was released while it was reading herdr", async () => {
		let open: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			open = resolve;
		});
		const record = recording(gate);
		const t = setup([snapshot(), snapshot()], record.operation);
		await t.gate.press("key-1", t.report);
		const firing = t.timers[0]?.callback();
		t.gate.release("key-1");
		open();
		await firing;
		assert.deepEqual(record.ran, [{ target: p1, pane: p1, held: false }]);
	});

	it("tells the operation that the key was pressed again while it was reading herdr", async () => {
		let open: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			open = resolve;
		});
		const record = recording(gate);
		const t = setup([snapshot(), snapshot()], record.operation);
		await t.gate.press("key-1", t.report);
		const firing = t.timers[0]?.callback();
		// The new press finds the runner busy with the first one and reports it.
		await t.gate.press("key-1", t.report);
		open();
		await firing;
		assert.deepEqual(record.ran, [{ target: p1, pane: p1, held: false }]);
		assert.deepEqual(t.reports[0], { ok: false, reason: "refused", detail: "another operation was running", outcomeUnknown: false });
	});

	it("reports a key down that the runner dropped because another operation was running", async () => {
		const t = setup([snapshot()]);
		let release: () => void = () => {};
		const blocked = new Promise<void>((resolve) => {
			release = resolve;
		});
		const other = t.runner.run(loadSettings, async () => {
			await blocked;
		});
		await t.gate.press("key-1", t.report);
		assert.deepEqual(t.reports, [
			{ ok: false, reason: "refused", detail: "another operation was running", outcomeUnknown: false },
		]);
		assert.equal(t.timers[0]?.cancelled, true);
		release();
		await other;
	});

	it("passes an unexpected error from the operation to onError instead of losing it in the timer", async () => {
		const t = setup([snapshot(), snapshot()], () => async () => {
			throw new Error("bug");
		});
		await t.gate.press("key-1", t.report);
		await t.timers[0]?.callback();
		assert.equal(t.errors.length, 1);
		assert.deepEqual(t.reports, []);
	});
});
