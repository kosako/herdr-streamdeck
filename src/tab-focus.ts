import { adjacentTab, type Step } from "./herdr/snapshot.ts";
import { OperationRefused, type PaneOperation } from "./operation.ts";

/**
 * Focuses the next or previous tab of the focused workspace, the same way herdr's own keys do.
 * With a single tab there is nothing to do, so herdr is not called and the press counts as done.
 */
export function focusAdjacentTab(step: Step): PaneOperation {
	return async (client, pane, snapshot) => {
		const tabId = adjacentTab(snapshot, pane, step);
		if (tabId === undefined) {
			throw new OperationRefused("the snapshot's tab and pane lists disagree");
		}
		if (tabId !== null) {
			await client.focusTab(tabId);
		}
	};
}
