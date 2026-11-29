import { Socket } from "node:net";

export type SocketRequestOptions = {
	readonly timeoutMs: number;
};

export type SocketResult =
	/** The first line the server sent, without the newline. */
	| { readonly kind: "response"; readonly line: string }
	| { readonly kind: "timed-out" }
	| { readonly kind: "failed"; readonly reason: string };

/**
 * Sends one request to herdr's socket API and reads one response line. Never rejects.
 * The API takes one JSON object per line; the server answers with one line and closes the connection.
 */
export type SocketRequester = (socketPath: string, request: unknown, options: SocketRequestOptions) => Promise<SocketResult>;

/** A pane.focus answer is well under 1 KiB; anything this large is not a herdr response. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

const NEWLINE = 0x0a;

/**
 * Opens one connection per request to `socketPath`, writes the request as one JSON line, and returns
 * the first line of the answer. One deadline covers connecting, writing and reading, so a server that
 * keeps sending bytes slowly still times out. The connection is destroyed on every path.
 */
export const netSocketRequester: SocketRequester = (socketPath, request, options) =>
	new Promise((resolve) => {
		const socket = new Socket();
		const chunks: Buffer[] = [];
		let size = 0;
		let settled = false;
		let deadline: ReturnType<typeof setTimeout> | undefined;

		const finish = (result: SocketResult): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(deadline);
			socket.destroy();
			resolve(result);
		};

		// This listener stays attached for the socket's whole life: an 'error' with no listener,
		// even one after the result is settled, would crash the plugin process.
		socket.on("error", (error: NodeJS.ErrnoException) => {
			finish({ kind: "failed", reason: error.code ?? error.name });
		});
		socket.on("data", (chunk: Buffer) => {
			const newline = chunk.indexOf(NEWLINE);
			const part = newline === -1 ? chunk : chunk.subarray(0, newline);
			size += part.length;
			if (size > MAX_RESPONSE_BYTES) {
				finish({ kind: "failed", reason: "response exceeded the size limit" });
				return;
			}
			chunks.push(part);
			if (newline !== -1) {
				// Decode only the complete line, so multi-byte characters split across chunks stay intact.
				finish({ kind: "response", line: Buffer.concat(chunks).toString("utf8") });
			}
		});
		socket.on("close", () => {
			finish({ kind: "failed", reason: "connection closed before a response" });
		});

		deadline = setTimeout(() => {
			finish({ kind: "timed-out" });
		}, options.timeoutMs);

		try {
			// JSON.stringify escapes newlines inside strings, so the request is exactly one line.
			const line = `${JSON.stringify(request)}\n`;
			socket.connect({ path: socketPath }, () => {
				socket.write(line);
			});
		} catch (error) {
			// connect throws synchronously for a path it rejects (a NUL byte, for example).
			const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown error";
			finish({ kind: "failed", reason: `could not connect: ${code}` });
		}
	});
