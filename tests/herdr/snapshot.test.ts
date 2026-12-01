import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	adjacentPane,
	adjacentTab,
	closeRemovesWorkspace,
	parseSnapshot,
	resolveFocusedPane,
	tabClose,
	type Snapshot,
} from "../../src/herdr/snapshot.ts";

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
			tabs: [
				{ tab_id: "w1:t1", workspace_id: "w1", number: 1, label: "1", focused: false },
				{ tab_id: "w1:t2", workspace_id: "w1", number: 2, label: "2", focused: true },
			],
			layouts: [],
			agents: [],
			version: "0.9.5",
			protocol: 22,
			...overrides,
		},
	};
}

describe("parseSnapshot", () => {
	it("reads the focused IDs, the tabs and the panes", () => {
		assert.deepEqual(parseSnapshot(snapshotResult({})), {
			focusedWorkspaceId: "w1",
			focusedTabId: "w1:t2",
			focusedPaneId: "w1:p3",
			tabs: [
				{ tabId: "w1:t1", workspaceId: "w1" },
				{ tabId: "w1:t2", workspaceId: "w1" },
			],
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

	it("keeps the tabs in the order herdr lists them, not in ID order", () => {
		const parsed = parseSnapshot(
			snapshotResult({
				tabs: [
					{ tab_id: "w1:t2", workspace_id: "w1" },
					{ tab_id: "w1:t1", workspace_id: "w1" },
				],
			}),
		);
		assert.deepEqual(
			parsed?.tabs.map((tab) => tab.tabId),
			["w1:t2", "w1:t1"],
		);
	});

	it("rejects a missing or malformed tab list", () => {
		assert.equal(parseSnapshot(snapshotResult({ tabs: undefined })), null);
		assert.equal(parseSnapshot(snapshotResult({ tabs: [{ tab_id: "w1:t1" }] })), null);
		assert.equal(parseSnapshot(snapshotResult({ tabs: [{ tab_id: "", workspace_id: "w1" }] })), null);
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
		tabs: [
			{ tabId: "w1:t1", workspaceId: "w1" },
			{ tabId: "w1:t2", workspaceId: "w1" },
		],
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

	it("refuses when the pane list has the focused pane twice", () => {
		const panes = [...base.panes, { paneId: "w1:p3", tabId: "w1:t2", workspaceId: "w1" }];
		assert.deepEqual(resolveFocusedPane({ ...base, panes }), { ok: false, reason: "inconsistent" });
	});

	it("refuses when another pane of the focused tab claims another workspace", () => {
		const panes = [...base.panes, { paneId: "w2:p1", tabId: "w1:t2", workspaceId: "w2" }];
		assert.deepEqual(resolveFocusedPane({ ...base, panes }), { ok: false, reason: "inconsistent" });
	});

	it("refuses when the focused tab is not in the tab list", () => {
		assert.deepEqual(resolveFocusedPane({ ...base, tabs: [{ tabId: "w1:t1", workspaceId: "w1" }] }), {
			ok: false,
			reason: "inconsistent",
		});
	});

	it("refuses when the tab list puts the focused tab in another workspace", () => {
		const tabs = [
			{ tabId: "w1:t1", workspaceId: "w1" },
			{ tabId: "w1:t2", workspaceId: "w2" },
		];
		assert.deepEqual(resolveFocusedPane({ ...base, tabs }), { ok: false, reason: "inconsistent" });
	});

	it("refuses when the tab list has the focused tab twice", () => {
		const tabs = [...base.tabs, { tabId: "w1:t2", workspaceId: "w1" }];
		assert.deepEqual(resolveFocusedPane({ ...base, tabs }), { ok: false, reason: "inconsistent" });
	});
});

describe("adjacentTab", () => {
	// Display order differs from creation order: t3 was moved between t1 and t2.
	// Tabs of other workspaces come before and after, as herdr groups the list by workspace.
	const snapshot: Snapshot = {
		focusedWorkspaceId: "w2",
		focusedTabId: "w2:t1",
		focusedPaneId: "w2:p1",
		tabs: [
			{ tabId: "w1:t1", workspaceId: "w1" },
			{ tabId: "w2:t1", workspaceId: "w2" },
			{ tabId: "w2:t3", workspaceId: "w2" },
			{ tabId: "w2:t2", workspaceId: "w2" },
			{ tabId: "w3:t1", workspaceId: "w3" },
		],
		panes: [],
	};
	const on = (tabId: string) => ({ workspaceId: "w2", tabId, paneId: "w2:p1" });

	it("steps through the workspace's tabs in display order", () => {
		assert.equal(adjacentTab(snapshot, on("w2:t1"), "next"), "w2:t3");
		assert.equal(adjacentTab(snapshot, on("w2:t3"), "next"), "w2:t2");
		assert.equal(adjacentTab(snapshot, on("w2:t3"), "previous"), "w2:t1");
	});

	it("wraps around at both ends without leaving the workspace", () => {
		assert.equal(adjacentTab(snapshot, on("w2:t2"), "next"), "w2:t1");
		assert.equal(adjacentTab(snapshot, on("w2:t1"), "previous"), "w2:t2");
	});

	it("returns null when the workspace has a single tab", () => {
		const single: Snapshot = { ...snapshot, tabs: [{ tabId: "w2:t1", workspaceId: "w2" }] };
		assert.equal(adjacentTab(single, on("w2:t1"), "next"), null);
		assert.equal(adjacentTab(single, on("w2:t1"), "previous"), null);
	});

	it("reports a duplicate non-focused tab ID in the focused workspace for both steps", () => {
		const duplicate: Snapshot = { ...snapshot, tabs: [...snapshot.tabs, { tabId: "w2:t3", workspaceId: "w2" }] };
		assert.equal(adjacentTab(duplicate, on("w2:t1"), "next"), undefined);
		assert.equal(adjacentTab(duplicate, on("w2:t1"), "previous"), undefined);
	});

	it("ignores duplicate tab IDs in another workspace", () => {
		const duplicateElsewhere: Snapshot = { ...snapshot, tabs: [...snapshot.tabs, { tabId: "w1:t1", workspaceId: "w1" }] };
		assert.equal(adjacentTab(duplicateElsewhere, on("w2:t1"), "next"), "w2:t3");
	});

	it("throws instead of guessing when the focused tab is not listed", () => {
		assert.throws(() => adjacentTab(snapshot, on("w2:t9"), "next"));
	});
});

describe("adjacentPane", () => {
	// Snapshot order is the split tree's depth-first order, which differs from ID (creation) order:
	// p1 was split right into p1 | p4, then p1 was split down into p1 / p2, and p4 down into p4 / p3.
	const snapshot: Snapshot = {
		focusedWorkspaceId: "w1",
		focusedTabId: "w1:t2",
		focusedPaneId: "w1:p1",
		tabs: [],
		panes: [
			{ paneId: "w1:p9", tabId: "w1:t1", workspaceId: "w1" },
			{ paneId: "w1:p1", tabId: "w1:t2", workspaceId: "w1" },
			{ paneId: "w1:p2", tabId: "w1:t2", workspaceId: "w1" },
			{ paneId: "w1:p4", tabId: "w1:t2", workspaceId: "w1" },
			{ paneId: "w1:p3", tabId: "w1:t2", workspaceId: "w1" },
			{ paneId: "w2:p1", tabId: "w2:t1", workspaceId: "w2" },
		],
	};
	const on = (paneId: string) => ({ workspaceId: "w1", tabId: "w1:t2", paneId });

	it("steps through the tab's panes in snapshot order", () => {
		assert.equal(adjacentPane(snapshot, on("w1:p1"), "next"), "w1:p2");
		assert.equal(adjacentPane(snapshot, on("w1:p2"), "next"), "w1:p4");
		assert.equal(adjacentPane(snapshot, on("w1:p4"), "previous"), "w1:p2");
	});

	it("wraps around at both ends without leaving the tab", () => {
		assert.equal(adjacentPane(snapshot, on("w1:p3"), "next"), "w1:p1");
		assert.equal(adjacentPane(snapshot, on("w1:p1"), "previous"), "w1:p3");
	});

	it("ignores panes that claim the focused tab from another workspace", () => {
		const mixed: Snapshot = { ...snapshot, panes: [...snapshot.panes, { paneId: "w2:p5", tabId: "w1:t2", workspaceId: "w2" }] };
		assert.equal(adjacentPane(mixed, on("w1:p3"), "next"), "w1:p1");
		assert.equal(adjacentPane(mixed, on("w1:p1"), "previous"), "w1:p3");
	});

	it("returns null when the tab has a single pane", () => {
		const single: Snapshot = { ...snapshot, panes: [{ paneId: "w1:p1", tabId: "w1:t2", workspaceId: "w1" }] };
		assert.equal(adjacentPane(single, on("w1:p1"), "next"), null);
		assert.equal(adjacentPane(single, on("w1:p1"), "previous"), null);
	});

	it("reports a duplicate non-focused pane ID in the focused tab for both steps", () => {
		const duplicate: Snapshot = { ...snapshot, panes: [...snapshot.panes, { paneId: "w1:p2", tabId: "w1:t2", workspaceId: "w1" }] };
		assert.equal(adjacentPane(duplicate, on("w1:p1"), "next"), undefined);
		assert.equal(adjacentPane(duplicate, on("w1:p1"), "previous"), undefined);
	});

	it("ignores duplicate pane IDs in another tab", () => {
		const duplicateElsewhere: Snapshot = { ...snapshot, panes: [...snapshot.panes, { paneId: "w1:p9", tabId: "w1:t1", workspaceId: "w1" }] };
		assert.equal(adjacentPane(duplicateElsewhere, on("w1:p1"), "next"), "w1:p2");
	});

	it("throws instead of guessing when the focused pane is not listed", () => {
		assert.throws(() => adjacentPane(snapshot, on("w1:p7"), "next"));
	});
});

describe("closeRemovesWorkspace", () => {
	const pane = { workspaceId: "w1", tabId: "w1:t1", paneId: "w1:p1" };
	const snapshot = (tabs: [string, string][], panes: [string, string, string][]): Snapshot => ({
		focusedWorkspaceId: "w1",
		focusedTabId: "w1:t1",
		focusedPaneId: "w1:p1",
		tabs: tabs.map(([tabId, workspaceId]) => ({ tabId, workspaceId })),
		panes: panes.map(([paneId, tabId, workspaceId]) => ({ paneId, tabId, workspaceId })),
	});

	it("is true for the only pane of the only tab", () => {
		// Tabs and panes of another workspace do not keep this one open.
		const only = snapshot(
			[
				["w1:t1", "w1"],
				["w2:t1", "w2"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w2:p1", "w2:t1", "w2"],
			],
		);
		assert.equal(closeRemovesWorkspace(only, pane), true);
	});

	it("is false when the tab has another pane", () => {
		const two = snapshot([["w1:t1", "w1"]], [
			["w1:p1", "w1:t1", "w1"],
			["w1:p2", "w1:t1", "w1"],
		]);
		assert.equal(closeRemovesWorkspace(two, pane), false);
	});

	it("is null when the workspace's tab list and pane list disagree", () => {
		// An extra tab without panes would make the last pane look closable.
		const tabWithoutPanes = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
			],
			[["w1:p1", "w1:t1", "w1"]],
		);
		assert.equal(closeRemovesWorkspace(tabWithoutPanes, pane), null);
		const unlistedTab = snapshot([["w1:t1", "w1"]], [
			["w1:p1", "w1:t1", "w1"],
			["w1:p2", "w1:t2", "w1"],
		]);
		assert.equal(closeRemovesWorkspace(unlistedTab, pane), null);
		const listedTwice = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t1", "w1"],
			],
			[["w1:p1", "w1:t1", "w1"]],
		);
		assert.equal(closeRemovesWorkspace(listedTwice, pane), null);
		const paneListedTwice = snapshot([["w1:t1", "w1"]], [
			["w1:p1", "w1:t1", "w1"],
			["w1:p2", "w1:t1", "w1"],
			["w1:p2", "w1:t1", "w1"],
		]);
		assert.equal(closeRemovesWorkspace(paneListedTwice, pane), null);
	});

	it("is null when an ID of the workspace is listed again under another workspace", () => {
		const paneElsewhere = snapshot(
			[
				["w1:t1", "w1"],
				["w2:t1", "w2"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t1", "w1"],
				["w1:p2", "w2:t1", "w2"],
			],
		);
		assert.equal(closeRemovesWorkspace(paneElsewhere, pane), null);
		const tabElsewhere = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t1", "w2"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t1", "w1"],
			],
		);
		assert.equal(closeRemovesWorkspace(tabElsewhere, pane), null);
	});

	it("is false for the last pane of a tab when the workspace has another tab", () => {
		const twoTabs = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t2", "w1"],
			],
		);
		assert.equal(closeRemovesWorkspace(twoTabs, pane), false);
	});
});

describe("tabClose", () => {
	const pane = { workspaceId: "w1", tabId: "w1:t1", paneId: "w1:p1" };
	const snapshot = (tabs: [string, string][], panes: [string, string, string][]): Snapshot => ({
		focusedWorkspaceId: "w1",
		focusedTabId: "w1:t1",
		focusedPaneId: "w1:p1",
		tabs: tabs.map(([tabId, workspaceId]) => ({ tabId, workspaceId })),
		panes: panes.map(([paneId, tabId, workspaceId]) => ({ paneId, tabId, workspaceId })),
	});

	it("lists the panes of the focused tab, in order, and only those", () => {
		const twoTabs = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
				["w2:t1", "w2"],
			],
			[
				["w1:p3", "w1:t1", "w1"],
				["w1:p2", "w1:t2", "w1"],
				["w1:p1", "w1:t1", "w1"],
				["w2:p1", "w2:t1", "w2"],
			],
		);
		assert.deepEqual(tabClose(twoTabs, pane), { paneIds: ["w1:p3", "w1:p1"], lastTab: false });
	});

	it("marks the last tab of a workspace, whatever other workspaces hold", () => {
		const lastTab = snapshot(
			[
				["w1:t1", "w1"],
				["w2:t1", "w2"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t1", "w1"],
				["w2:p1", "w2:t1", "w2"],
			],
		);
		assert.deepEqual(tabClose(lastTab, pane), { paneIds: ["w1:p1", "w1:p2"], lastTab: true });
	});

	it("is null when the workspace's tab list and pane list disagree", () => {
		const tabWithoutPanes = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
			],
			[["w1:p1", "w1:t1", "w1"]],
		);
		assert.equal(tabClose(tabWithoutPanes, pane), null);
		const paneListedTwice = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t2", "w1"],
				["w1:p2", "w1:t2", "w1"],
			],
		);
		assert.equal(tabClose(paneListedTwice, pane), null);
		// A pane of the tab that is also listed under another workspace: which one would close is unclear.
		const paneElsewhere = snapshot(
			[
				["w1:t1", "w1"],
				["w1:t2", "w1"],
				["w2:t1", "w2"],
			],
			[
				["w1:p1", "w1:t1", "w1"],
				["w1:p2", "w1:t1", "w1"],
				["w1:p3", "w1:t2", "w1"],
				["w1:p2", "w2:t1", "w2"],
			],
		);
		assert.equal(tabClose(paneElsewhere, pane), null);
	});
});
