import { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import { handlePress } from "./press.ts";

/** Zooms the focused herdr pane, or restores it when it is already zoomed. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.pane.zoom-toggle" })
export class ZoomToggle extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await handlePress(ev, this.#runner, "zoom-toggle", async (client, pane) => {
			await client.toggleZoom(pane.paneId);
		});
	}
}
