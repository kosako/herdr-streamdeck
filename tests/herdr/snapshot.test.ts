import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseSnapshot, resolveFocusedPane, type Snapshot } from "../../src/herdr/snapshot.ts";

function snapshotResult(overrides: Record<string, unknown>): unknown {
	return {
		type: "session_snapshot",
		snapshot: {
			focused_workspace_id: "w1",
			focused_tab_id: "w1:t2",
			focused_pane_id: "w1:p3",
			panes: [
				{ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1", agent_status: "idle" },
				{ pane_id: "w1:p3", tab_id: "w1:t2", workspace_id: "w1", agent_status: "unknown" },
			],
			workspaces: [],
			tabs: [],
			layouts: [],
			agents: [],
			version: "0.9.5",
			protocol: 22,
			...overrides,
		},
	};
}

describe("parseSnapshot", () => {
	it("reads the focused IDs and the panes", () => {
		assert.deepEqual(parseSnapshot(snapshotResult({})), {
			focusedWorkspaceId: "w1",
			focusedTabId: "w1:t2",
			focusedPaneId: "w1:p3",
			panes: [
				{ paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1" },
				{ paneId: "w1:p3", tabId: "w1:t2", workspaceId: "w1" },
			],
		});
	});

	it("treats absent and null focused IDs as no focus", () => {
		const parsed = parseSnapshot(
			snapshotResult({ focused_workspace_id: undefined, focused_tab_id: null, focused_pane_id: null }),
		);
		assert.ok(parsed !== null);
		assert.equal(parsed.focusedWorkspaceId, null);
		assert.equal(parsed.focusedTabId, null);
		assert.equal(parsed.focusedPaneId, null);
	});

	it("rejects other result types", () => {
		assert.equal(parseSnapshot({ type: "pane_current", snapshot: {} }), null);
		assert.equal(parseSnapshot(null), null);
		assert.equal(parseSnapshot([]), null);
	});

	it("rejects focused IDs that are not non-empty strings", () => {
		assert.equal(parseSnapshot(snapshotResult({ focused_pane_id: 3 })), null);
		assert.equal(parseSnapshot(snapshotResult({ focused_tab_id: "" })), null);
	});

	it("rejects a pane list with malformed entries", () => {
		assert.equal(parseSnapshot(snapshotResult({ panes: "w1:p1" })), null);
		assert.equal(parseSnapshot(snapshotResult({ panes: [{ pane_id: "w1:p1", tab_id: "w1:t1" }] })), null);
	});
});

describe("resolveFocusedPane", () => {
	const base: Snapshot = {
		focusedWorkspaceId: "w1",
		focusedTabId: "w1:t2",
		focusedPaneId: "w1:p3",
		panes: [
			{ paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1" },
			{ paneId: "w1:p3", tabId: "w1:t2", workspaceId: "w1" },
		],
	};

	it("returns the focused pane when all IDs agree", () => {
		assert.deepEqual(resolveFocusedPane(base), {
			ok: true,
			pane: { workspaceId: "w1", tabId: "w1:t2", paneId: "w1:p3" },
		});
	});

	for (const missing of ["focusedWorkspaceId", "focusedTabId", "focusedPaneId"] as const) {
		it(`refuses when ${missing} is missing`, () => {
			assert.deepEqual(resolveFocusedPane({ ...base, [missing]: null }), { ok: false, reason: "no-focus" });
		});
	}

	it("refuses when the focused pane is not in the pane list", () => {
		assert.deepEqual(resolveFocusedPane({ ...base, focusedPaneId: "w1:p9" }), {
			ok: false,
			reason: "inconsistent",
		});
	});

	it("refuses when the focused pane belongs to another tab", () => {
		assert.deepEqual(resolveFocusedPane({ ...base, focusedTabId: "w1:t1" }), {
			ok: false,
			reason: "inconsistent",
		});
	});

	it("refuses when the focused pane belongs to another workspace", () => {
		assert.deepEqual(resolveFocusedPane({ ...base, focusedWorkspaceId: "w2" }), {
			ok: false,
			reason: "inconsistent",
		});
	});
});
