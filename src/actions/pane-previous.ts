import { action, SingletonAction, type KeyDownEvent } from "@elgato/streamdeck";

import type { OperationRunner } from "../operation.ts";
import { focusAdjacentPane } from "../pane-focus.ts";
import { handlePress } from "./press.ts";

/** Focuses the previous pane of the focused herdr tab, wrapping around at the ends. */
@action({ UUID: "io.github.kosako.herdr-streamdeck.pane.previous" })
export class PanePrevious extends SingletonAction {
	readonly #runner: OperationRunner;

	constructor(runner: OperationRunner) {
		super();
		this.#runner = runner;
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await handlePress(ev, this.#runner, "pane-previous", focusAdjacentPane("previous"));
	}
}
