import { isRecord } from "./json.ts";

/**
 * The parts of herdr's `session.snapshot` result that the plugin relies on.
 * Field names and nullability follow the herdr 0.9.5 socket API schema (protocol 22).
 */
export type Snapshot = {
	readonly focusedWorkspaceId: string | null;
	readonly focusedTabId: string | null;
	readonly focusedPaneId: string | null;
	readonly panes: readonly PaneSummary[];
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
	if (!Array.isArray(snapshot.panes)) {
		return null;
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
	return { focusedWorkspaceId, focusedTabId, focusedPaneId, panes };
}

/**
 * Determines the pane that has focus in the herdr UI.
 * The three focused IDs must all be present and must agree with the pane list;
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
	return { ok: true, pane: { workspaceId: pane.workspaceId, tabId: pane.tabId, paneId: pane.paneId } };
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
