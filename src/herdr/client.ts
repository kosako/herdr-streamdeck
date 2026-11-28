import { isRecord, parseJson } from "./json.ts";
import type { Runner } from "./runner.ts";
import { parseSnapshot, type Snapshot } from "./snapshot.ts";

/** Where the herdr CLI is and which server it must talk to. Both are absolute paths. */
export type HerdrTarget = {
	readonly herdrPath: string;
	readonly socketPath: string;
};

export type SplitDirection = "right" | "down";

export type HerdrErrorKind =
	/** The herdr executable could not be run, or it was stopped by a signal. */
	| "run-failed"
	/** The command did not finish in time. */
	| "timed-out"
	/** herdr ran and reported an error (for example `server_not_running`). */
	| "command-failed"
	/** herdr ran but its output did not have the expected shape. */
	| "invalid-response";

export class HerdrError extends Error {
	readonly kind: HerdrErrorKind;
	/** herdr's error code, when herdr reported one as JSON. */
	readonly code: string | undefined;
	/**
	 * True when a command that changes the layout did not report success.
	 * The change may or may not have happened; callers must not retry it blindly.
	 */
	readonly outcomeUnknown: boolean;

	constructor(kind: HerdrErrorKind, message: string, options: { code?: string; outcomeUnknown: boolean }) {
		super(message);
		this.name = "HerdrError";
		this.kind = kind;
		this.code = options.code;
		this.outcomeUnknown = options.outcomeUnknown;
	}
}

/** Upper bound for one herdr CLI call. Local socket round trips take milliseconds. */
const COMMAND_TIMEOUT_MS = 5000;

/**
 * Runs herdr CLI commands against one explicit server socket.
 *
 * The child environment contains only `HERDR_SOCKET_PATH`, so variables such as
 * `HERDR_PANE_ID` from the plugin's own environment can never redirect a command.
 * Every command names its target pane explicitly; `--current` is never used.
 */
export class HerdrClient {
	readonly #target: HerdrTarget;
	readonly #run: Runner;

	constructor(target: HerdrTarget, run: Runner) {
		this.#target = target;
		this.#run = run;
	}

	async snapshot(): Promise<Snapshot> {
		const result = await this.#invoke(["api", "snapshot"], { mutating: false });
		const snapshot = parseSnapshot(result);
		if (snapshot === null) {
			throw new HerdrError("invalid-response", "unexpected snapshot shape", { outcomeUnknown: false });
		}
		return snapshot;
	}

	/** Splits `paneId` and focuses the new pane. Returns the new pane's ID. */
	async splitPane(paneId: string, direction: SplitDirection): Promise<string> {
		const result = await this.#invoke(["pane", "split", paneId, "--direction", direction, "--focus"], {
			mutating: true,
		});
		// Schema: { type: "pane_info", pane: PaneInfo }
		if (
			!isRecord(result) ||
			result.type !== "pane_info" ||
			!isRecord(result.pane) ||
			typeof result.pane.pane_id !== "string"
		) {
			throw new HerdrError("invalid-response", "unexpected split result shape", { outcomeUnknown: true });
		}
		return result.pane.pane_id;
	}

	/** Adds a tab to `workspaceId` and focuses it. Returns the new tab's ID. */
	async createTab(workspaceId: string): Promise<string> {
		const result = await this.#invoke(["tab", "create", "--workspace", workspaceId, "--focus"], { mutating: true });
		// Schema: { type: "tab_created", tab: TabInfo, root_pane: PaneInfo }
		if (
			!isRecord(result) ||
			result.type !== "tab_created" ||
			!isRecord(result.tab) ||
			typeof result.tab.tab_id !== "string"
		) {
			throw new HerdrError("invalid-response", "unexpected tab create result shape", { outcomeUnknown: true });
		}
		return result.tab.tab_id;
	}

	/** Focuses `tabId`, which also focuses its workspace. */
	async focusTab(tabId: string): Promise<void> {
		const result = await this.#invoke(["tab", "focus", tabId], { mutating: true });
		// Schema: { type: "tab_info", tab: TabInfo }
		if (!isRecord(result) || result.type !== "tab_info" || !isRecord(result.tab) || result.tab.tab_id !== tabId) {
			throw new HerdrError("invalid-response", "unexpected tab focus result shape", { outcomeUnknown: true });
		}
	}

	/** Toggles zoom of `paneId`. Returns whether the pane is zoomed afterwards. */
	async toggleZoom(paneId: string): Promise<boolean> {
		const result = await this.#invoke(["pane", "zoom", paneId, "--toggle"], { mutating: true });
		// Schema: { type: "pane_zoom", zoom: PaneZoomResult }
		if (
			!isRecord(result) ||
			result.type !== "pane_zoom" ||
			!isRecord(result.zoom) ||
			typeof result.zoom.zoomed !== "boolean"
		) {
			throw new HerdrError("invalid-response", "unexpected zoom result shape", { outcomeUnknown: true });
		}
		return result.zoom.zoomed;
	}

	async #invoke(args: readonly string[], options: { mutating: boolean }): Promise<unknown> {
		const outcome = await this.#run(this.#target.herdrPath, args, {
			env: { HERDR_SOCKET_PATH: this.#target.socketPath },
			timeoutMs: COMMAND_TIMEOUT_MS,
		});
		const command = `herdr ${args.slice(0, 2).join(" ")}`;
		switch (outcome.kind) {
			case "timed-out":
				throw new HerdrError("timed-out", `${command} timed out`, { outcomeUnknown: options.mutating });
			case "failed":
				// The process either never started or was killed before it could report.
				throw new HerdrError("run-failed", `${command}: ${outcome.reason}`, { outcomeUnknown: options.mutating });
			case "exited":
				break;
		}
		if (outcome.exitCode !== 0) {
			// herdr prints errors as JSON ({ code, message }) on stderr. The error schema does not say
			// whether a layout change was applied, so every failed layout change is reported as unknown.
			const code = errorCode(outcome.stderr);
			throw new HerdrError(
				"command-failed",
				`${command} exited with ${outcome.exitCode}${code === undefined ? "" : ` (${code})`}`,
				{ code, outcomeUnknown: options.mutating },
			);
		}
		const response = parseJson(outcome.stdout);
		if (!isRecord(response) || !("result" in response)) {
			throw new HerdrError("invalid-response", `${command} printed no result`, {
				outcomeUnknown: options.mutating,
			});
		}
		return response.result;
	}
}

function errorCode(stderr: string): string | undefined {
	const response = parseJson(stderr);
	if (isRecord(response) && isRecord(response.error) && typeof response.error.code === "string") {
		return response.error.code;
	}
	return undefined;
}

