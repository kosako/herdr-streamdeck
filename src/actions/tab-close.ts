import {
	action,
	SingletonAction,
	type KeyDownEvent,
	type KeyUpEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { HOLD_MS, HoldGate } from "../hold.ts";
import type { OperationRunner } from "../operation.ts";
import { closeHeldTab } from "../tab-close.ts";
import { loadGlobalSettings, logUnexpected, showOutcome, timerSchedule } from "./press.ts";

/**
 * Closes the focused herdr tab when the key is held for a second, and only if nothing runs in the
 * foreground of any of its panes and it is not the last tab of its workspace.
 */
@action({ UUID: "io.github.kosako.herdr-streamdeck.tab.close" })
export class TabClose extends SingletonAction {
	readonly #hold: HoldGate;

	constructor(runner: OperationRunner) {
		super();
		this.#hold = new HoldGate(
			{ runner, loadSettings: loadGlobalSettings, schedule: timerSchedule, holdMs: HOLD_MS, onError: logUnexpected },
			closeHeldTab,
		);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await this.#hold.press(ev.action.id, (outcome) => showOutcome(ev.action, "tab-close", outcome));
	}

	override onKeyUp(ev: KeyUpEvent): void {
		this.#hold.release(ev.action.id);
	}

	// Without this, a key that vanishes mid-hold (a page switch, an unplugged device) would never
	// send its key up, and the tab would close.
	override onWillDisappear(ev: WillDisappearEvent): void {
		this.#hold.release(ev.action.id);
	}
}
