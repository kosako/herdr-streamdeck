import { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import { focusAdjacentTab } from "../tab-focus.ts";
import { handlePress } from "./press.ts";

/** Focuses the previous tab of the focused herdr workspace, wrapping around at the ends. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.tab.previous" })
export class TabPrevious extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await handlePress(ev, this.#runner, "tab-previous", focusAdjacentTab("previous"));
	}
}
