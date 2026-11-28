import type { HerdrTarget } from "./herdr/client.ts";
import { isRecord } from "./herdr/json.ts";

/**
 * The plugin-wide settings, edited in the property inspector and stored as Stream Deck global settings.
 * Both paths are required; nothing is guessed from PATH or from a default session.
 */
export type GlobalSettings = {
	herdrPath?: string;
	socketPath?: string;
};

export type TargetResolution =
	| { readonly ok: true; readonly target: HerdrTarget }
	| { readonly ok: false; readonly problem: string };

/**
 * macOS stores a Unix socket path in `sockaddr_un.sun_path`, 104 bytes including the terminating NUL.
 * herdr fails before connecting when the path is longer.
 */
const MAX_SOCKET_PATH_BYTES = 103;

export function resolveTarget(settings: unknown): TargetResolution {
	if (!isRecord(settings)) {
		return { ok: false, problem: "settings are not set" };
	}
	const { herdrPath, socketPath } = settings;
	if (typeof herdrPath !== "string" || herdrPath.length === 0) {
		return { ok: false, problem: "herdr path is not set" };
	}
	if (!herdrPath.startsWith("/")) {
		return { ok: false, problem: "herdr path must be absolute" };
	}
	if (herdrPath.includes("\0")) {
		return { ok: false, problem: "herdr path must not contain NUL" };
	}
	if (typeof socketPath !== "string" || socketPath.length === 0) {
		return { ok: false, problem: "socket path is not set" };
	}
	if (!socketPath.startsWith("/")) {
		return { ok: false, problem: "socket path must be absolute" };
	}
	if (socketPath.includes("\0")) {
		return { ok: false, problem: "socket path must not contain NUL" };
	}
	if (Buffer.byteLength(socketPath, "utf8") > MAX_SOCKET_PATH_BYTES) {
		return { ok: false, problem: `socket path is longer than ${MAX_SOCKET_PATH_BYTES} bytes` };
	}
	return { ok: true, target: { herdrPath, socketPath } };
}
