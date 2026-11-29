import streamDeck, { type KeyDownEvent } from "@elgato/streamdeck";

import type { Schedule } from "../hold.ts";
import type { OperationOutcome, OperationRunner, PaneOperation } from "../operation.ts";
import type { GlobalSettings } from "../settings.ts";

/** Reads the plugin's global settings (the herdr path and the socket path). */
export function loadGlobalSettings(): Promise<unknown> {
	return streamDeck.settings.getGlobalSettings<GlobalSettings>();
}

/** Runs hold actions on Node's timers. An error that escapes one is logged, never left unhandled. */
export const timerSchedule: Schedule = (callback, ms) => {
	const handle = setTimeout(() => {
		callback().catch((error: unknown) => {
			logUnexpected(error);
		});
	}, ms);
	return () => clearTimeout(handle);
};

/** Logs an unexpected error by its type only, so no path or terminal output reaches the log. */
export function logUnexpected(error: unknown): void {
	const type = error instanceof Error ? error.name : typeof error;
	streamDeck.logger.error(`unexpected error in a hold action (${type})`);
}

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
	const outcome = await runner.run(loadGlobalSettings, operation);
	await showOutcome(ev.action, name, outcome);
}

/** The part of a key action that shows feedback. */
export type KeyFeedback = {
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
