import streamDeck, { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import type { GlobalSettings } from "../settings.ts";
import { showOutcome } from "./feedback.ts";

/** Zooms the focused herdr pane, or restores it when it is already zoomed. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.pane.zoom-toggle" })
export class ZoomToggle extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const settings = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
		const outcome = await this.#runner.run(settings, async (client, pane) => {
			await client.toggleZoom(pane.paneId);
		});
		await showOutcome(ev.action, "zoom-toggle", outcome);
	}
}
