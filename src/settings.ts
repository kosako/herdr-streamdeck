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
	const herdrPath = checkPath("herdr path", settings.herdrPath);
	if (!herdrPath.ok) {
		return herdrPath;
	}
	const socketPath = checkPath("socket path", settings.socketPath);
	if (!socketPath.ok) {
		return socketPath;
	}
	if (Buffer.byteLength(socketPath.path, "utf8") > MAX_SOCKET_PATH_BYTES) {
		return { ok: false, problem: `socket path is longer than ${MAX_SOCKET_PATH_BYTES} bytes` };
	}
	return { ok: true, target: { herdrPath: herdrPath.path, socketPath: socketPath.path } };
}

/**
 * Checks that `value` is an absolute path. Paths are used exactly as saved: surrounding
 * whitespace is refused rather than trimmed, because trimming could turn the value into a
 * different, valid path.
 */
function checkPath(
	name: string,
	value: unknown,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly problem: string } {
	if (typeof value !== "string" || value.length === 0) {
		return { ok: false, problem: `${name} is not set` };
	}
	if (value.trim() !== value) {
		return { ok: false, problem: `${name} has leading or trailing whitespace` };
	}
	if (!value.startsWith("/")) {
		return { ok: false, problem: `${name} must be absolute` };
	}
	if (value.includes("\0")) {
		return { ok: false, problem: `${name} must not contain NUL` };
	}
	return { ok: true, path: value };
}
