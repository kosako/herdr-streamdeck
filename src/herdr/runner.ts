import { execFile, type ExecFileException } from "node:child_process";

/**
 * Options for one child process run.
 * `env` is the complete environment of the child: nothing is inherited from this process.
 */
export type RunOptions = {
	readonly env: Readonly<Record<string, string>>;
	readonly timeoutMs: number;
};

export type RunResult =
	| { readonly kind: "exited"; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
	| { readonly kind: "timed-out" }
	| { readonly kind: "failed"; readonly reason: string };

/** Starts `file` with `args` without a shell and reports how it ended. Never rejects. */
export type Runner = (file: string, args: readonly string[], options: RunOptions) => Promise<RunResult>;

/** A session snapshot of a busy herdr server is a few hundred KiB; this leaves ample room. */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

export const execFileRunner: Runner = (file, args, options) =>
	new Promise((resolve) => {
		try {
			execFile(
				file,
				[...args],
				{
					env: { ...options.env },
					timeout: options.timeoutMs,
					killSignal: "SIGKILL",
					maxBuffer: MAX_OUTPUT_BYTES,
					shell: false,
					windowsHide: true,
					encoding: "utf8",
				},
				(error, stdout, stderr) => {
					resolve(classify(error, stdout, stderr));
				},
			);
		} catch (error) {
			// execFile throws synchronously for arguments it rejects (a NUL byte, for example).
			// No process was started.
			const code = isNodeError(error) && typeof error.code === "string" ? error.code : "unknown error";
			resolve({ kind: "failed", reason: `could not start: ${code}` });
		}
	});

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
	return error instanceof Error && "code" in error;
}

function classify(error: ExecFileException | null, stdout: string, stderr: string): RunResult {
	if (error === null) {
		return { kind: "exited", exitCode: 0, stdout, stderr };
	}
	if (typeof error.code === "number") {
		return { kind: "exited", exitCode: error.code, stdout, stderr };
	}
	if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
		return { kind: "failed", reason: "output exceeded the size limit" };
	}
	if (error.killed === true) {
		// Node killed the child after `timeout` elapsed.
		return { kind: "timed-out" };
	}
	if (typeof error.code === "string") {
		// The process could not be started (for example ENOENT or EACCES).
		return { kind: "failed", reason: `could not start: ${error.code}` };
	}
	if (error.signal !== undefined && error.signal !== null) {
		return { kind: "failed", reason: `terminated by ${error.signal}` };
	}
	return { kind: "failed", reason: error.message };
}
