import { isRecord } from "./json.ts";

/**
 * The parts of herdr's `session.snapshot` result that the plugin relies on.
 * Field names and nullability follow the herdr 0.9.5 socket API schema (protocol 22).
 */
export type Snapshot = {
	readonly focusedWorkspaceId: string | null;
	readonly focusedTabId: string | null;
	readonly focusedPaneId: string | null;
	/** Tabs in display order. herdr groups them by workspace, in each workspace's tab order. */
	readonly tabs: readonly TabSummary[];
	readonly panes: readonly PaneSummary[];
};

export type TabSummary = {
	readonly tabId: string;
	readonly workspaceId: string;
};

export type PaneSummary = {
	readonly paneId: string;
	readonly tabId: string;
	readonly workspaceId: string;
};

export type FocusedPane = {
	readonly workspaceId: string;
	readonly tabId: string;
	readonly paneId: string;
};

export type FocusResolution =
	| { readonly ok: true; readonly pane: FocusedPane }
	| { readonly ok: false; readonly reason: "no-focus" | "inconsistent" };

/**
 * Reads the `result` object of `herdr api snapshot`.
 * Returns null when the value does not have the expected shape.
 */
export function parseSnapshot(result: unknown): Snapshot | null {
	if (!isRecord(result) || result.type !== "session_snapshot" || !isRecord(result.snapshot)) {
		return null;
	}
	const snapshot = result.snapshot;
	const focusedWorkspaceId = optionalId(snapshot.focused_workspace_id);
	const focusedTabId = optionalId(snapshot.focused_tab_id);
	const focusedPaneId = optionalId(snapshot.focused_pane_id);
	if (focusedWorkspaceId === undefined || focusedTabId === undefined || focusedPaneId === undefined) {
		return null;
	}
	if (!Array.isArray(snapshot.tabs) || !Array.isArray(snapshot.panes)) {
		return null;
	}
	const tabs: TabSummary[] = [];
	for (const tab of snapshot.tabs) {
		if (!isRecord(tab) || !isNonEmptyString(tab.tab_id) || !isNonEmptyString(tab.workspace_id)) {
			return null;
		}
		tabs.push({ tabId: tab.tab_id, workspaceId: tab.workspace_id });
	}
	const panes: PaneSummary[] = [];
	for (const pane of snapshot.panes) {
		if (
			!isRecord(pane) ||
			!isNonEmptyString(pane.pane_id) ||
			!isNonEmptyString(pane.tab_id) ||
			!isNonEmptyString(pane.workspace_id)
		) {
			return null;
		}
		panes.push({ paneId: pane.pane_id, tabId: pane.tab_id, workspaceId: pane.workspace_id });
	}
	return { focusedWorkspaceId, focusedTabId, focusedPaneId, tabs, panes };
}

/**
 * Determines the pane that has focus in the herdr UI.
 * The three focused IDs must all be present and must agree with the pane list and the tab list;
 * otherwise the caller must not operate on anything.
 */
export function resolveFocusedPane(snapshot: Snapshot): FocusResolution {
	const { focusedWorkspaceId, focusedTabId, focusedPaneId } = snapshot;
	if (focusedWorkspaceId === null || focusedTabId === null || focusedPaneId === null) {
		return { ok: false, reason: "no-focus" };
	}
	const matches = snapshot.panes.filter((candidate) => candidate.paneId === focusedPaneId);
	const pane = matches.length === 1 ? matches[0] : undefined;
	if (pane === undefined || pane.tabId !== focusedTabId || pane.workspaceId !== focusedWorkspaceId) {
		return { ok: false, reason: "inconsistent" };
	}
	const tab = snapshot.tabs.filter((candidate) => candidate.tabId === focusedTabId);
	if (tab.length !== 1 || tab[0]?.workspaceId !== focusedWorkspaceId) {
		return { ok: false, reason: "inconsistent" };
	}
	// The pane steps choose among the focused tab's panes, so all of them must be in the focused workspace.
	if (snapshot.panes.some((candidate) => candidate.tabId === focusedTabId && candidate.workspaceId !== focusedWorkspaceId)) {
		return { ok: false, reason: "inconsistent" };
	}
	return { ok: true, pane: { workspaceId: pane.workspaceId, tabId: pane.tabId, paneId: pane.paneId } };
}

export type Step = "next" | "previous";

/**
 * Chooses the tab that herdr's own next-tab and previous-tab keys would focus: the neighbour of the
 * focused tab in its workspace's tab order, wrapping around at either end.
 * Returns null when the workspace has only the focused tab, so there is nothing to do.
 * Returns undefined when a tab ID is repeated in that workspace's list.
 * `pane` must come from `resolveFocusedPane` on the same snapshot.
 */
export function adjacentTab(snapshot: Snapshot, pane: FocusedPane, step: Step): string | null | undefined {
	const tabIds = snapshot.tabs.filter((tab) => tab.workspaceId === pane.workspaceId).map((tab) => tab.tabId);
	return neighbour(tabIds, pane.tabId, step);
}

/**
 * Chooses the pane that herdr's own pane cycling would focus: the neighbour of the focused pane among
 * the panes of its tab, in snapshot order (a depth-first walk of the split tree), wrapping around.
 * Returns null when the tab has only the focused pane, so there is nothing to do.
 * Returns undefined when a pane ID is repeated in that tab's list.
 * `pane` must come from `resolveFocusedPane` on the same snapshot.
 */
export function adjacentPane(snapshot: Snapshot, pane: FocusedPane, step: Step): string | null | undefined {
	const paneIds = snapshot.panes
		.filter((candidate) => candidate.tabId === pane.tabId && candidate.workspaceId === pane.workspaceId)
		.map((candidate) => candidate.paneId);
	return neighbour(paneIds, pane.paneId, step);
}

/**
 * Whether closing `pane` would also close its workspace: herdr closes a tab with its last pane,
 * and a workspace with its last tab.
 * Returns null when the snapshot's tab list and pane list disagree (see `workspaceTabs`), because
 * the counts cannot be trusted then.
 * `pane` must come from `resolveFocusedPane` on the same snapshot.
 */
export function closeRemovesWorkspace(snapshot: Snapshot, pane: FocusedPane): boolean | null {
	const tabs = workspaceTabs(snapshot, pane.workspaceId);
	if (tabs === null) {
		return null;
	}
	return tabs.size === 1 && tabs.get(pane.tabId)?.length === 1;
}

export type TabClose = {
	/** The panes that closing the tab closes, in the tab's pane order. */
	readonly paneIds: readonly string[];
	/** Whether the tab is the last one of its workspace; herdr then closes the workspace too. */
	readonly lastTab: boolean;
};

/**
 * What closing the tab of `pane` would close.
 * Returns null when the snapshot's tab list and pane list disagree (see `workspaceTabs`), because
 * the pane list and the tab count cannot be trusted then.
 * `pane` must come from `resolveFocusedPane` on the same snapshot.
 */
export function tabClose(snapshot: Snapshot, pane: FocusedPane): TabClose | null {
	const tabs = workspaceTabs(snapshot, pane.workspaceId);
	const paneIds = tabs?.get(pane.tabId);
	if (tabs === null || paneIds === undefined) {
		return null;
	}
	return { paneIds, lastTab: tabs.size === 1 };
}

/**
 * The tabs of `workspaceId` with the IDs of their panes, both in snapshot order.
 * Returns null when the lists disagree: a tab or a pane listed twice anywhere in the snapshot (even
 * under another workspace), a tab of the workspace with no panes, or a pane of the workspace whose
 * tab is not listed in it.
 */
function workspaceTabs(snapshot: Snapshot, workspaceId: string): ReadonlyMap<string, readonly string[]> | null {
	if (!allUnique(snapshot.tabs.map((tab) => tab.tabId)) || !allUnique(snapshot.panes.map((pane) => pane.paneId))) {
		return null;
	}
	const tabs = new Map<string, string[]>();
	for (const tab of snapshot.tabs) {
		if (tab.workspaceId === workspaceId) {
			tabs.set(tab.tabId, []);
		}
	}
	for (const pane of snapshot.panes) {
		if (pane.workspaceId !== workspaceId) {
			continue;
		}
		const paneIds = tabs.get(pane.tabId);
		if (paneIds === undefined) {
			return null;
		}
		paneIds.push(pane.paneId);
	}
	return [...tabs.values()].some((paneIds) => paneIds.length === 0) ? null : tabs;
}

function allUnique(ids: readonly string[]): boolean {
	return new Set(ids).size === ids.length;
}

/** The item next to `current` in a cyclic list, null for one item, or undefined for duplicates. */
function neighbour(ids: readonly string[], current: string, step: Step): string | null | undefined {
	const index = ids.indexOf(current);
	if (index === -1) {
		// resolveFocusedPane has already checked this; never guess a target if it is broken.
		throw new Error("the focused item is not in its list");
	}
	if (!allUnique(ids)) {
		return undefined;
	}
	if (ids.length === 1) {
		return null;
	}
	// Adding length - 1 instead of subtracting 1 keeps the index non-negative before the modulo.
	const offset = step === "next" ? 1 : ids.length - 1;
	return ids[(index + offset) % ids.length];
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

/** A focused ID may be absent or null in the schema. Returns undefined for any other shape. */
function optionalId(value: unknown): string | null | undefined {
	if (value === undefined || value === null) {
		return null;
	}
	return isNonEmptyString(value) ? value : undefined;
}
