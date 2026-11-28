import streamDeck from "@elgato/streamdeck";

import type { OperationOutcome } from "../operation.ts";

/** The part of a key action that shows feedback. */
type KeyFeedback = {
	showOk(): Promise<void>;
	showAlert(): Promise<void>;
};

/**
 * Shows the result on the key and logs failures.
 * Logs carry only the reason and herdr's error kind and code, never terminal output.
 */
export async function showOutcome(action: KeyFeedback, name: string, outcome: OperationOutcome): Promise<void> {
	if (outcome.ok) {
		await action.showOk();
		return;
	}
	if (outcome.reason === "busy") {
		streamDeck.logger.debug(`${name}: ignored, ${outcome.detail}`);
		return;
	}
	const unknown = outcome.outcomeUnknown ? " (the change may have been applied; not retried)" : "";
	streamDeck.logger.warn(`${name}: ${outcome.reason}: ${outcome.detail}${unknown}`);
	await action.showAlert();
}
