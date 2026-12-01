import { adjacentPane, type Step } from "./herdr/snapshot.ts";
import { OperationRefused, type PaneOperation } from "./operation.ts";

/**
 * Focuses the next or previous pane of the focused tab, the same way herdr's own pane cycling does.
 * With a single pane there is nothing to do, so herdr is not called and the press counts as done.
 */
export function focusAdjacentPane(step: Step): PaneOperation {
	return async (client, pane, snapshot) => {
		const paneId = adjacentPane(snapshot, pane, step);
		if (paneId === undefined) {
			throw new OperationRefused("the snapshot's tab and pane lists disagree");
		}
		if (paneId !== null) {
			await client.focusPane(paneId);
		}
	};
}
