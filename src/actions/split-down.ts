import { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import { handlePress } from "./press.ts";

/** Splits the focused herdr pane downward and focuses the new pane. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.pane.split-down" })
export class SplitDown extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await handlePress(ev, this.#runner, "split-down", async (client, pane) => {
			await client.splitPane(pane.paneId, "down");
		});
	}
}
