import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveTarget } from "../src/settings.ts";

describe("resolveTarget", () => {
	const valid = { herdrPath: "/opt/homebrew/bin/herdr", socketPath: "/tmp/sd-test/herdr.sock" };

	it("accepts two absolute paths", () => {
		assert.deepEqual(resolveTarget(valid), { ok: true, target: valid });
	});

	it("refuses missing settings", () => {
		assert.deepEqual(resolveTarget(undefined), { ok: false, problem: "settings are not set" });
		assert.deepEqual(resolveTarget({}), { ok: false, problem: "herdr path is not set" });
		assert.deepEqual(resolveTarget({ herdrPath: valid.herdrPath }), { ok: false, problem: "socket path is not set" });
	});

	it("refuses empty strings", () => {
		assert.equal(resolveTarget({ ...valid, herdrPath: "" }).ok, false);
		assert.equal(resolveTarget({ ...valid, socketPath: "" }).ok, false);
	});

	it("refuses relative paths, which would depend on PATH or the working directory", () => {
		assert.deepEqual(resolveTarget({ ...valid, herdrPath: "herdr" }), {
			ok: false,
			problem: "herdr path must be absolute",
		});
		assert.deepEqual(resolveTarget({ ...valid, socketPath: "herdr.sock" }), {
			ok: false,
			problem: "socket path must be absolute",
		});
	});

	it("refuses surrounding whitespace instead of trimming it into another path", () => {
		assert.deepEqual(resolveTarget({ ...valid, socketPath: `${valid.socketPath} ` }), {
			ok: false,
			problem: "socket path has leading or trailing whitespace",
		});
		assert.deepEqual(resolveTarget({ ...valid, herdrPath: ` ${valid.herdrPath}` }), {
			ok: false,
			problem: "herdr path has leading or trailing whitespace",
		});
		assert.equal(resolveTarget({ ...valid, socketPath: `${valid.socketPath}\t` }).ok, false);
	});

	it("keeps inner spaces, which are part of a valid path", () => {
		const socketPath = "/tmp/sd test/herdr.sock";
		assert.deepEqual(resolveTarget({ ...valid, socketPath }), { ok: true, target: { ...valid, socketPath } });
	});

	it("refuses paths that contain NUL", () => {
		assert.deepEqual(resolveTarget({ ...valid, herdrPath: "/opt/homebrew/bin/her\0dr" }), {
			ok: false,
			problem: "herdr path must not contain NUL",
		});
		assert.deepEqual(resolveTarget({ ...valid, socketPath: "/tmp/sd-test/\0herdr.sock" }), {
			ok: false,
			problem: "socket path must not contain NUL",
		});
	});

	it("refuses values that are not strings", () => {
		assert.equal(resolveTarget({ ...valid, herdrPath: 1 }).ok, false);
		assert.equal(resolveTarget({ ...valid, socketPath: null }).ok, false);
	});

	it("accepts a socket path of 103 bytes and refuses 104", () => {
		const at = (length: number) => "/" + "s".repeat(length - 1);
		assert.equal(resolveTarget({ ...valid, socketPath: at(103) }).ok, true);
		assert.deepEqual(resolveTarget({ ...valid, socketPath: at(104) }), {
			ok: false,
			problem: "socket path is longer than 103 bytes",
		});
	});

	it("counts the socket path length in bytes, not characters", () => {
		// "あ" is 3 bytes in UTF-8: 1 + 34 * 3 = 103 bytes, 1 + 35 * 3 = 106 bytes.
		assert.equal(resolveTarget({ ...valid, socketPath: "/" + "あ".repeat(34) }).ok, true);
		assert.equal(resolveTarget({ ...valid, socketPath: "/" + "あ".repeat(35) }).ok, false);
	});
});
