import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { netSocketRequester } from "../../src/herdr/socket.ts";

type TestServer = {
	readonly path: string;
	/** Everything each connection sent up to and including its first newline. */
	readonly received: string[];
	close(): Promise<void>;
};

/** Starts a Unix socket server that calls `onRequest` once per connection, after the first newline. */
async function startServer(onRequest: (connection: Socket) => void): Promise<TestServer> {
	// A short directory and file name keep the path under the 103-byte socket path limit of macOS.
	const dir = await mkdtemp(join(tmpdir(), "hsd-"));
	const path = join(dir, "s");
	const received: string[] = [];
	const connections = new Set<Socket>();
	const server = createServer((connection) => {
		connections.add(connection);
		connection.on("close", () => connections.delete(connection));
		// The client may disconnect while this side still writes.
		connection.on("error", () => {});
		let data = "";
		let answered = false;
		connection.on("data", (chunk: Buffer) => {
			data += chunk.toString("utf8");
			const newline = data.indexOf("\n");
			if (newline !== -1 && !answered) {
				answered = true;
				received.push(data.slice(0, newline + 1));
				onRequest(connection);
			}
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(path, resolve);
	});
	return {
		path,
		received,
		async close() {
			for (const connection of connections) {
				connection.destroy();
			}
			await new Promise<void>((resolve) => server.close(() => resolve()));
			await rm(dir, { recursive: true, force: true });
		},
	};
}

const request = { id: "herdr-streamdeck:1", method: "pane.focus", params: { pane_id: "w1:p2" } };
const answer = JSON.stringify({ id: "herdr-streamdeck:1", result: { type: "pane_info", pane: { pane_id: "w1:p2" } } });

async function withServer(onRequest: (connection: Socket) => void, body: (server: TestServer) => Promise<void>): Promise<void> {
	const server = await startServer(onRequest);
	try {
		await body(server);
	} finally {
		await server.close();
	}
}

describe("netSocketRequester", () => {
	it("sends the request as one JSON line and returns the first answer line", async () => {
		await withServer(
			(connection) => connection.end(`${answer}\n`),
			async (server) => {
				const withNewline = { ...request, params: { pane_id: "w1:p2", note: "a\nb" } };
				const result = await netSocketRequester(server.path, withNewline, { timeoutMs: 2000 });
				assert.deepEqual(result, { kind: "response", line: answer });
				// The newline inside the string is escaped, so the request ends at the only newline.
				assert.deepEqual(server.received, [`${JSON.stringify(withNewline)}\n`]);
			},
		);
	});

	it("joins an answer that arrives in pieces, even inside a multi-byte character", async () => {
		const text = JSON.stringify({ id: "herdr-streamdeck:1", result: { cwd: "/作業/ターミナル" } });
		const bytes = Buffer.from(`${text}\n`, "utf8");
		// Byte 1 of the first multi-byte character, so the split falls inside it.
		const split = bytes.indexOf(Buffer.from("作", "utf8")) + 1;
		await withServer(
			(connection) => {
				connection.write(bytes.subarray(0, split));
				setTimeout(() => connection.end(bytes.subarray(split)), 20);
			},
			async (server) => {
				const result = await netSocketRequester(server.path, request, { timeoutMs: 2000 });
				assert.deepEqual(result, { kind: "response", line: text });
			},
		);
	});

	it("fails when the server closes before a newline", async () => {
		await withServer(
			(connection) => connection.end('{"id":"herdr'),
			async (server) => {
				const result = await netSocketRequester(server.path, request, { timeoutMs: 2000 });
				assert.deepEqual(result, { kind: "failed", reason: "connection closed before a response" });
			},
		);
	});

	it("times out when the server does not answer", async () => {
		await withServer(
			() => {},
			async (server) => {
				const result = await netSocketRequester(server.path, request, { timeoutMs: 50 });
				assert.deepEqual(result, { kind: "timed-out" });
			},
		);
	});

	it("times out when the server keeps sending bytes without a newline", async () => {
		let sending = false;
		await withServer(
			(connection) => {
				sending = true;
				connection.write("x");
				const timer = setInterval(() => connection.write("x"), 10);
				// Bounded, so that a broken deadline makes this test fail instead of hang.
				const stop = setTimeout(() => {
					sending = false;
					clearInterval(timer);
				}, 1500);
				connection.on("close", () => {
					clearInterval(timer);
					clearTimeout(stop);
				});
			},
			async (server) => {
				const result = await netSocketRequester(server.path, request, { timeoutMs: 100 });
				assert.deepEqual(result, { kind: "timed-out" });
				// The 100 ms deadline expires before the server's 1500 ms stop timer, whatever the timing.
				// An idle timer would only fire after the bytes stop.
				assert.ok(sending, "timed out while the server was still sending");
			},
		);
	});

	it("fails on an answer larger than the limit", async () => {
		await withServer(
			(connection) => connection.write(Buffer.alloc(1024 * 1024 + 1, 0x61)),
			async (server) => {
				const result = await netSocketRequester(server.path, request, { timeoutMs: 2000 });
				assert.deepEqual(result, { kind: "failed", reason: "response exceeded the size limit" });
			},
		);
	});

	it("fails when nothing listens on the path", async () => {
		const dir = await mkdtemp(join(tmpdir(), "hsd-"));
		try {
			const result = await netSocketRequester(join(dir, "missing"), request, { timeoutMs: 2000 });
			assert.deepEqual(result, { kind: "failed", reason: "ENOENT" });
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("fails without connecting when the path is rejected", async () => {
		const result = await netSocketRequester("/tmp/a\0b", request, { timeoutMs: 2000 });
		assert.equal(result.kind, "failed");
	});
});
