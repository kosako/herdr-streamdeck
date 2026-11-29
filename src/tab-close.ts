import { tabClose, type FocusedPane } from "./herdr/snapshot.ts";
import { OperationRefused, type PaneOperation } from "./operation.ts";
import { isShellInForeground } from "./pane-close.ts";

/**
 * Closes the tab that had focus when the key went down (the tab of `target`), after checking again
 * just before closing: focus must still be in that tab (on any of its panes), it must not be the last
 * tab of its workspace, nothing may run in the foreground of any of its panes, and the key must still
 * be down (`isHeld`). The foregrounds are read last, one pane at a time, and the key is checked after
 * them, right before the close.
 */
export function closeHeldTab(target: FocusedPane, isHeld: () => boolean): PaneOperation {
	return async (client, pane, snapshot) => {
		if (pane.workspaceId !== target.workspaceId || pane.tabId !== target.tabId) {
			throw new OperationRefused("focus moved to another tab during the hold");
		}
		const plan = tabClose(snapshot, pane);
		if (plan === null) {
			throw new OperationRefused("the snapshot's tab and pane lists disagree");
		}
		if (plan.lastTab) {
			throw new OperationRefused("closing the last tab would close the workspace");
		}
		for (const paneId of plan.paneIds) {
			if (!isShellInForeground(await client.processInfo(paneId))) {
				throw new OperationRefused("something runs in the foreground of a pane in the tab");
			}
		}
		if (!isHeld()) {
			throw new OperationRefused("the key was released before the tab was closed");
		}
		await client.closeTab(pane.tabId);
	};
}
