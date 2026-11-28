import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { execFileRunner } from "../../src/herdr/runner.ts";

const node = process.execPath;

describe("execFileRunner", () => {
	it("reports stdout, stderr and exit code 0", async () => {
		const result = await execFileRunner(
			node,
			["-e", "process.stdout.write('out'); process.stderr.write('err')"],
			{ env: {}, timeoutMs: 10_000 },
		);
		assert.deepEqual(result, { kind: "exited", exitCode: 0, stdout: "out", stderr: "err" });
	});

	it("reports a non-zero exit code with the output", async () => {
		const result = await execFileRunner(node, ["-e", "process.stderr.write('bad'); process.exit(3)"], {
			env: {},
			timeoutMs: 10_000,
		});
		assert.deepEqual(result, { kind: "exited", exitCode: 3, stdout: "", stderr: "bad" });
	});

	it("passes arguments literally without a shell", async () => {
		const tricky = "$(echo injected); `id` | cat > /dev/null";
		const result = await execFileRunner(node, ["-e", "process.stdout.write(process.argv[1])", tricky], {
			env: {},
			timeoutMs: 10_000,
		});
		assert.equal(result.kind, "exited");
		assert.equal(result.kind === "exited" && result.stdout, tricky);
	});

	it("reports a timeout and stops the child", async () => {
		const result = await execFileRunner(node, ["-e", "setTimeout(() => {}, 60_000)"], {
			env: {},
			timeoutMs: 200,
		});
		assert.deepEqual(result, { kind: "timed-out" });
	});

	it("reports arguments that execFile rejects instead of rejecting the promise", async () => {
		const cases: [string, string[], Record<string, string>][] = [
			[node, ["-e", "a\0b"], {}],
			["/nonexistent/her\0dr", [], {}],
			[node, ["-e", ""], { HERDR_SOCKET_PATH: "/tmp/a\0b" }],
		];
		for (const [file, args, env] of cases) {
			const result = await execFileRunner(file, args, { env, timeoutMs: 10_000 });
			assert.deepEqual(result, { kind: "failed", reason: "could not start: ERR_INVALID_ARG_VALUE" });
		}
	});

	it("reports an executable that cannot be started", async () => {
		const result = await execFileRunner("/nonexistent/herdr", ["api", "snapshot"], {
			env: {},
			timeoutMs: 10_000,
		});
		assert.deepEqual(result, { kind: "failed", reason: "could not start: ENOENT" });
	});

	describe("environment", () => {
		const saved = process.env.HERDR_PANE_ID;
		before(() => {
			process.env.HERDR_PANE_ID = "w1:p1";
		});
		after(() => {
			if (saved === undefined) {
				delete process.env.HERDR_PANE_ID;
			} else {
				process.env.HERDR_PANE_ID = saved;
			}
		});

		it("gives the child only the variables it was handed", async () => {
			const result = await execFileRunner(
				node,
				["-e", "process.stdout.write(JSON.stringify({ pane: process.env.HERDR_PANE_ID ?? null, socket: process.env.HERDR_SOCKET_PATH ?? null }))"],
				{ env: { HERDR_SOCKET_PATH: "/tmp/test.sock" }, timeoutMs: 10_000 },
			);
			assert.equal(result.kind, "exited");
			assert.deepEqual(JSON.parse(result.kind === "exited" ? result.stdout : ""), {
				pane: null,
				socket: "/tmp/test.sock",
			});
		});
	});
});
