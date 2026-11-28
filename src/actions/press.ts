import streamDeck, { type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationOutcome, OperationRunner, PaneOperation } from "../operation.ts";
import type { GlobalSettings } from "../settings.ts";

/**
 * Handles one key press of a herdr action: runs `operation` on the focused pane through the shared
 * runner, then shows the result on the key. Every action uses this, so they all read the settings
 * the same way and report results the same way.
 */
export async function handlePress(
	ev: KeyDownEvent,
	runner: OperationRunner,
	name: string,
	operation: PaneOperation,
): Promise<void> {
	const outcome = await runner.run(() => streamDeck.settings.getGlobalSettings<GlobalSettings>(), operation);
	await showOutcome(ev.action, name, outcome);
}

/** The part of a key action that shows feedback. */
type KeyFeedback = {
	showOk(): Promise<void>;
	showAlert(): Promise<void>;
};

/**
 * Shows the result on the key and logs failures.
 * Logs carry only the reason and herdr's error kind and code, never terminal output.
 */
async function showOutcome(action: KeyFeedback, name: string, outcome: OperationOutcome): Promise<void> {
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
