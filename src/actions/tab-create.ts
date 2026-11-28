import { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import { handlePress } from "./press.ts";

/** Adds a tab to the focused herdr workspace and focuses it. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.tab.create" })
export class TabCreate extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await handlePress(ev, this.#runner, "tab-create", async (client, pane) => {
			await client.createTab(pane.workspaceId);
		});
	}
}
