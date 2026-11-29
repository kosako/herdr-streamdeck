import { HerdrClient, HerdrError, type HerdrTarget } from "./herdr/client.ts";
import { resolveFocusedPane, type FocusedPane, type Snapshot } from "./herdr/snapshot.ts";
import { resolveTarget } from "./settings.ts";

/**
 * Thrown by an operation that decides, from what herdr reports, not to act.
 * Nothing was changed. The message is a fixed sentence that names the reason; it must not
 * carry terminal output, process names or paths.
 */
export class OperationRefused extends Error {
	constructor(message: string) {
		super(message);
		this.name = "OperationRefused";
	}
}

/**
 * Something to do to the pane that has focus in herdr.
 * `snapshot` is the one that `pane` was resolved from, so an operation never reads a second one.
 */
export type PaneOperation = (client: HerdrClient, pane: FocusedPane, snapshot: Snapshot) => Promise<void>;

export type OperationOutcome =
	| { readonly ok: true }
	| {
			readonly ok: false;
			/**
			 * busy: another operation was still running, so this press was ignored.
			 * settings: the herdr path or socket path is missing or invalid.
			 * no-focus / inconsistent: the focused pane could not be determined.
			 * refused: the operation chose not to act (for example, something runs in the pane to close).
			 * herdr: the herdr CLI failed; see `outcomeUnknown`.
			 */
			readonly reason: "busy" | "settings" | "no-focus" | "inconsistent" | "refused" | "herdr";
			readonly detail: string;
			/** True when a layout change may have been applied even though it failed. */
			readonly outcomeUnknown: boolean;
	  };

/**
 * Runs pane operations one at a time.
 *
 * A key press that arrives while an operation is running is dropped rather than queued,
 * so repeated or duplicated key events cannot create several panes. The check happens
 * synchronously when the press arrives; everything asynchronous, including reading the
 * settings, runs inside the exclusive section.
 * Each operation reads a fresh snapshot and acts on the focused pane by its explicit ID.
 */
export class OperationRunner {
	readonly #createClient: (target: HerdrTarget) => HerdrClient;
	#busy = false;

	constructor(createClient: (target: HerdrTarget) => HerdrClient) {
		this.#createClient = createClient;
	}

	/** `loadSettings` reads the plugin's global settings; it is called only when the press is not dropped. */
	async run(loadSettings: () => Promise<unknown>, operation: PaneOperation): Promise<OperationOutcome> {
		if (this.#busy) {
			return { ok: false, reason: "busy", detail: "another operation is running", outcomeUnknown: false };
		}
		this.#busy = true;
		try {
			return await this.#runExclusive(loadSettings, operation);
		} finally {
			this.#busy = false;
		}
	}

	async #runExclusive(loadSettings: () => Promise<unknown>, operation: PaneOperation): Promise<OperationOutcome> {
		let settings: unknown;
		try {
			settings = await loadSettings();
		} catch (error) {
			// The error is reported by its type only, so no setting value reaches the log.
			const type = error instanceof Error ? error.name : typeof error;
			return { ok: false, reason: "settings", detail: `could not read the settings (${type})`, outcomeUnknown: false };
		}
		const resolved = resolveTarget(settings);
		if (!resolved.ok) {
			return { ok: false, reason: "settings", detail: resolved.problem, outcomeUnknown: false };
		}
		const client = this.#createClient(resolved.target);
		try {
			const snapshot = await client.snapshot();
			const focus = resolveFocusedPane(snapshot);
			if (!focus.ok) {
				return { ok: false, reason: focus.reason, detail: "the focused pane is unknown", outcomeUnknown: false };
			}
			await operation(client, focus.pane, snapshot);
			return { ok: true };
		} catch (error) {
			if (error instanceof OperationRefused) {
				return { ok: false, reason: "refused", detail: error.message, outcomeUnknown: false };
			}
			if (error instanceof HerdrError) {
				return {
					ok: false,
					reason: "herdr",
					detail: `${error.kind}: ${error.message}`,
					outcomeUnknown: error.outcomeUnknown,
				};
			}
			throw error;
		}
	}
}
