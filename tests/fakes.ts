import assert from "node:assert/strict";

import type { SocketRequester } from "../src/herdr/socket.ts";

/** For clients whose test must not reach herdr's socket API. */
export const unusedSocket: SocketRequester = async () => {
	assert.fail("unexpected socket request");
};
