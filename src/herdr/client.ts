import { randomUUID } from "node:crypto";

import { isRecord, parseJson } from "./json.ts";
import type { Runner } from "./runner.ts";
import { parseSnapshot, type Snapshot } from "./snapshot.ts";
import type { SocketRequester } from "./socket.ts";

/** Where the herdr CLI is and which server it must talk to. Both are absolute paths. */
export type HerdrTarget = {
	readonly herdrPath: string;
	readonly socketPath: string;
};

export type SplitDirection = "right" | "down";

/** What runs in the foreground of a pane's terminal. herdr reports either ID as null when it cannot tell. */
export type ForegroundState = {
	readonly shellPid: number | null;
	readonly foregroundProcessGroupId: number | null;
};

export type HerdrErrorKind =
	/** The herdr executable could not be run, or it was stopped by a signal. */
	| "run-failed"
	/** The herdr socket could not be reached, or it closed without a usable answer. */
	| "socket-failed"
	/** The command did not finish in time. */
	| "timed-out"
	/** herdr ran, or its socket answered, and reported an error (for example `server_not_running`). */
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
 * The one operation the CLI cannot do by ID (focusing a pane) goes to the same socket directly.
 */
export class HerdrClient {
	readonly #target: HerdrTarget;
	readonly #run: Runner;
	readonly #request: SocketRequester;

	constructor(target: HerdrTarget, run: Runner, request: SocketRequester) {
		this.#target = target;
		this.#run = run;
		this.#request = request;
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

	/**
	 * Focuses `paneId` through the socket API's `pane.focus`.
	 * The CLI's `pane focus` only moves by direction, and `pane.focus` is not in herdr's documented
	 * method list, so this may need changes when herdr is updated.
	 */
	async focusPane(paneId: string): Promise<void> {
		const id = `herdr-streamdeck:${randomUUID()}`;
		const outcome = await this.#request(
			this.#target.socketPath,
			{ id, method: "pane.focus", params: { pane_id: paneId } },
			{ timeoutMs: COMMAND_TIMEOUT_MS },
		);
		// Every failure is reported as unknown: the request may have reached herdr before it failed.
		switch (outcome.kind) {
			case "timed-out":
				throw new HerdrError("timed-out", "pane.focus timed out", { outcomeUnknown: true });
			case "failed":
				throw new HerdrError("socket-failed", `pane.focus: ${outcome.reason}`, { outcomeUnknown: true });
			case "response":
				break;
		}
		const response = parseJson(outcome.line);
		if (!isRecord(response) || response.id !== id) {
			throw new HerdrError("invalid-response", "pane.focus answered with another request ID", {
				outcomeUnknown: true,
			});
		}
		if (isRecord(response.error)) {
			// Only the code is kept; herdr's message may carry paths.
			const code = typeof response.error.code === "string" ? response.error.code : undefined;
			throw new HerdrError("command-failed", `pane.focus failed${code === undefined ? "" : ` (${code})`}`, {
				code,
				outcomeUnknown: true,
			});
		}
		// Schema: { type: "pane_info", pane: PaneInfo }
		const result = response.result;
		if (!isRecord(result) || result.type !== "pane_info" || !isRecord(result.pane) || result.pane.pane_id !== paneId) {
			throw new HerdrError("invalid-response", "unexpected pane focus result shape", { outcomeUnknown: true });
		}
	}

	/** Reads which process group runs in the foreground of `paneId`. Changes nothing. */
	async processInfo(paneId: string): Promise<ForegroundState> {
		const result = await this.#invoke(["pane", "process-info", "--pane", paneId], { mutating: false });
		// Schema: { type: "pane_process_info", process_info: PaneProcessInfo }. Process names, argv and
		// cwd are in the reply too; they are not read, so they never reach the log.
		if (
			!isRecord(result) ||
			result.type !== "pane_process_info" ||
			!isRecord(result.process_info) ||
			result.process_info.pane_id !== paneId
		) {
			throw new HerdrError("invalid-response", "unexpected process info shape", { outcomeUnknown: false });
		}
		const shellPid = optionalProcessId(result.process_info.shell_pid);
		const foregroundProcessGroupId = optionalProcessId(result.process_info.foreground_process_group_id);
		if (shellPid === undefined || foregroundProcessGroupId === undefined) {
			throw new HerdrError("invalid-response", "unexpected process ID in process info", { outcomeUnknown: false });
		}
		return { shellPid, foregroundProcessGroupId };
	}

	/**
	 * Closes `paneId`. herdr asks for no confirmation, and closing the last pane of a tab closes the tab;
	 * callers decide beforehand whether that is acceptable.
	 */
	async closePane(paneId: string): Promise<void> {
		const result = await this.#invoke(["pane", "close", paneId], { mutating: true });
		// herdr 0.9.5 answers { type: "ok" } and nothing else.
		if (!isRecord(result) || result.type !== "ok") {
			throw new HerdrError("invalid-response", "unexpected pane close result shape", { outcomeUnknown: true });
		}
	}

	/**
	 * Closes `tabId` with all of its panes. herdr asks for no confirmation, and closing the last tab of a
	 * workspace closes the workspace; callers decide beforehand whether that is acceptable.
	 */
	async closeTab(tabId: string): Promise<void> {
		const result = await this.#invoke(["tab", "close", tabId], { mutating: true });
		// herdr 0.9.5 answers { type: "ok" } and nothing else.
		if (!isRecord(result) || result.type !== "ok") {
			throw new HerdrError("invalid-response", "unexpected tab close result shape", { outcomeUnknown: true });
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

/** A process ID in herdr's schema: a non-negative integer, or null (or absent) when unknown. */
function optionalProcessId(value: unknown): number | null | undefined {
	if (value === null || value === undefined) {
		return null;
	}
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function errorCode(stderr: string): string | undefined {
	const response = parseJson(stderr);
	if (isRecord(response) && isRecord(response.error) && typeof response.error.code === "string") {
		return response.error.code;
	}
	return undefined;
}

