import type { FocusedPane } from "./herdr/snapshot.ts";
import type { OperationOutcome, OperationRunner, PaneOperation } from "./operation.ts";

/** How long a key must stay down before a hold action runs. Fixed on purpose; there is no setting. */
export const HOLD_MS = 1000;

/** Starts `callback` after `ms`; the returned function cancels it if it has not started yet. */
export type Schedule = (callback: () => Promise<void>, ms: number) => () => void;

export type HoldOptions = {
	readonly runner: OperationRunner;
	/** Reads the plugin's global settings, as for any other key press. */
	readonly loadSettings: () => Promise<unknown>;
	readonly schedule: Schedule;
	readonly holdMs: number;
	/** Called with an error that escaped a hold action, which would otherwise be lost in a timer. */
	readonly onError: (error: unknown) => void;
};

/** Shows the result of one press on its key. */
export type Report = (outcome: OperationOutcome) => Promise<void>;

/**
 * Builds the operation for a hold that has reached its time. `target` is the pane that had focus
 * when the key went down. `isHeld` tells whether the key is still down; the operation must check it
 * right before it changes anything.
 */
export type HeldOperation = (target: FocusedPane, isHeld: () => boolean) => PaneOperation;

type Press = {
	readonly id: number;
	readonly cancel: () => void;
	/** The pane that had focus when the key went down; undefined while it is still being read. */
	target: FocusedPane | undefined;
};

const BUSY = "another operation was running";

/**
 * Runs an operation only when a key stays down for the whole hold time, for actions that close things.
 *
 * When the key goes down, the focused pane is read and kept as the target (no feedback on success).
 * When the hold time is reached with the key still down, the operation runs through the shared
 * runner, which reads herdr again; the operation must check that the target still has focus.
 * The press stays registered until the operation ends: releasing the key, pressing it again, or the
 * key disappearing at any point before the operation changes something cancels it.
 * Every press has its own ID, so a late answer or timer from an earlier press never acts.
 */
export class HoldGate {
	readonly #options: HoldOptions;
	readonly #operation: HeldOperation;
	readonly #presses = new Map<string, Press>();
	#nextId = 0;

	constructor(options: HoldOptions, operation: HeldOperation) {
		this.#options = options;
		this.#operation = operation;
	}

	/** The key `keyId` went down. Resolves once the target is read; the hold may still be running. */
	async press(keyId: string, report: Report): Promise<void> {
		this.release(keyId);
		this.#nextId += 1;
		const id = this.#nextId;
		const cancel = this.#options.schedule(() => this.#fire(keyId, id, report), this.#options.holdMs);
		const press: Press = { id, cancel, target: undefined };
		this.#presses.set(keyId, press);

		let target: FocusedPane | undefined;
		let outcome: OperationOutcome;
		try {
			outcome = await this.#options.runner.run(this.#options.loadSettings, async (_client, pane) => {
				target = pane;
			});
		} catch (error) {
			this.#forget(keyId, id);
			throw error;
		}
		if (this.#presses.get(keyId)?.id !== id) {
			// Released or pressed again while the target was read: this answer belongs to nobody.
			return;
		}
		if (!outcome.ok || target === undefined) {
			this.#forget(keyId, id);
			if (outcome.ok) {
				await report(refused("the focused pane could not be read"));
			} else {
				// A dropped press must not look like nothing happened: the user meant to close something.
				await report(outcome.reason === "busy" ? refused(BUSY) : outcome);
			}
			return;
		}
		press.target = target;
	}

	/** The key `keyId` went up or disappeared. Cancels its hold, unless its operation has already acted. */
	release(keyId: string): void {
		const press = this.#presses.get(keyId);
		if (press !== undefined) {
			this.#forget(keyId, press.id);
		}
	}

	#forget(keyId: string, id: number): void {
		const press = this.#presses.get(keyId);
		if (press?.id === id) {
			press.cancel();
			this.#presses.delete(keyId);
		}
	}

	async #fire(keyId: string, id: number, report: Report): Promise<void> {
		const press = this.#presses.get(keyId);
		if (press?.id !== id) {
			return;
		}
		try {
			if (press.target === undefined) {
				this.#forget(keyId, id);
				await report(refused("the focused pane was not read before the hold ended"));
				return;
			}
			// The press stays registered while the operation reads herdr, so a release still cancels it.
			const isHeld = (): boolean => this.#presses.get(keyId)?.id === id;
			const outcome = await this.#options.runner.run(
				this.#options.loadSettings,
				this.#operation(press.target, isHeld),
			);
			this.#forget(keyId, id);
			// A dropped hold must not look like a silent success: the user held the key for a reason.
			await report(!outcome.ok && outcome.reason === "busy" ? refused(BUSY) : outcome);
		} catch (error) {
			this.#forget(keyId, id);
			this.#options.onError(error);
		}
	}
}

function refused(detail: string): OperationOutcome {
	return { ok: false, reason: "refused", detail, outcomeUnknown: false };
}
