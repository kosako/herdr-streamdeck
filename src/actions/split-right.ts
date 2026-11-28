import streamDeck, { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import type { GlobalSettings } from "../settings.ts";
import { showOutcome } from "./feedback.ts";

/** Splits the focused herdr pane to the right and focuses the new pane. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.pane.split-right" })
export class SplitRight extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const settings = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
		const outcome = await this.#runner.run(settings, async (client, pane) => {
			await client.splitPane(pane.paneId, "right");
		});
		await showOutcome(ev.action, "split-right", outcome);
	}
}
