import { adjacentTab, type TabStep } from "./herdr/snapshot.ts";
import type { PaneOperation } from "./operation.ts";

/**
 * Focuses the next or previous tab of the focused workspace, the same way herdr's own keys do.
 * With a single tab there is nothing to do, so herdr is not called and the press counts as done.
 */
export function focusAdjacentTab(step: TabStep): PaneOperation {
	return async (client, pane, snapshot) => {
		const tabId = adjacentTab(snapshot, pane, step);
		if (tabId !== null) {
			await client.focusTab(tabId);
		}
	};
}
