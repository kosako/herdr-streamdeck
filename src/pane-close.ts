import type { ForegroundState } from "./herdr/client.ts";
import { closeRemovesWorkspace, type FocusedPane } from "./herdr/snapshot.ts";
import { OperationRefused, type PaneOperation } from "./operation.ts";

/**
 * True only when the pane's shell itself holds the foreground, so closing the pane stops nothing
 * that runs there (an agent, an editor, a server). Unknown IDs count as busy.
 * Jobs sent to the background with `&` are not visible here.
 */
export function isShellInForeground(state: ForegroundState): boolean {
	return (
		state.shellPid !== null &&
		state.foregroundProcessGroupId !== null &&
		state.shellPid > 0 &&
		state.foregroundProcessGroupId === state.shellPid
	);
}

function samePane(a: FocusedPane, b: FocusedPane): boolean {
	return a.workspaceId === b.workspaceId && a.tabId === b.tabId && a.paneId === b.paneId;
}

/**
 * Closes the pane that had focus when the key went down (`target`), after checking again just
 * before closing: focus must still be on it, closing it must not close its workspace, and nothing
 * may run in its foreground. The foreground is read last, right before the close.
 */
export function closeHeldPane(target: FocusedPane): PaneOperation {
	return async (client, pane, snapshot) => {
		if (!samePane(pane, target)) {
			throw new OperationRefused("focus moved to another pane during the hold");
		}
		if (closeRemovesWorkspace(snapshot, pane)) {
			throw new OperationRefused("closing the last pane of the last tab would close the workspace");
		}
		if (!isShellInForeground(await client.processInfo(pane.paneId))) {
			throw new OperationRefused("something runs in the pane's foreground");
		}
		await client.closePane(pane.paneId);
	};
}
