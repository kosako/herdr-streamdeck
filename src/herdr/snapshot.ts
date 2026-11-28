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
	const pane = snapshot.panes.find((candidate) => candidate.paneId === focusedPaneId);
	if (pane === undefined || pane.tabId !== focusedTabId || pane.workspaceId !== focusedWorkspaceId) {
		return { ok: false, reason: "inconsistent" };
	}
	const tab = snapshot.tabs.filter((candidate) => candidate.tabId === focusedTabId);
	if (tab.length !== 1 || tab[0]?.workspaceId !== focusedWorkspaceId) {
		return { ok: false, reason: "inconsistent" };
	}
	return { ok: true, pane: { workspaceId: pane.workspaceId, tabId: pane.tabId, paneId: pane.paneId } };
}

export type TabStep = "next" | "previous";

/**
 * Chooses the tab that herdr's own next-tab and previous-tab keys would focus: the neighbour of the
 * focused tab in its workspace's tab order, wrapping around at either end.
 * Returns null when the workspace has only the focused tab, so there is nothing to do.
 * `pane` must come from `resolveFocusedPane` on the same snapshot.
 */
export function adjacentTab(snapshot: Snapshot, pane: FocusedPane, step: TabStep): string | null {
	const tabs = snapshot.tabs.filter((tab) => tab.workspaceId === pane.workspaceId);
	const index = tabs.findIndex((tab) => tab.tabId === pane.tabId);
	if (index === -1) {
		// resolveFocusedPane has already checked this; never guess a tab if it is broken.
		throw new Error("the focused tab is not in its workspace's tab list");
	}
	if (tabs.length === 1) {
		return null;
	}
	// Adding length - 1 instead of subtracting 1 keeps the index non-negative before the modulo.
	const offset = step === "next" ? 1 : tabs.length - 1;
	return tabs[(index + offset) % tabs.length].tabId;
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
