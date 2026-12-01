import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

const pluginUi = new URL("../io.github.kosako.herdr-streamdeck.sdPlugin/ui/", import.meta.url);
const script = readFileSync(new URL("settings.js", pluginUi), "utf8");

function createPage() {
	class FakeInput {
		value = "";
		disabled = false;
		private changeListeners: Array<() => void> = [];

		addEventListener(event: string, listener: () => void) {
			assert.equal(event, "change");
			this.changeListeners.push(listener);
		}

		change() {
			for (const listener of this.changeListeners) listener();
		}
	}

	class FakeSocket {
		url: string;
		sent: string[] = [];
		private listeners = new Map<string, (event: { data: string }) => void>();

		constructor(url: string) {
			this.url = url;
			sockets.push(this);
		}

		addEventListener(event: string, listener: (event: { data: string }) => void) {
			this.listeners.set(event, listener);
		}

		send(message: string) {
			this.sent.push(message);
		}

		open() {
			const listener = this.listeners.get("open");
			assert.ok(listener);
			listener({ data: "" });
		}

		receive(data: unknown) {
			const listener = this.listeners.get("message");
			assert.ok(listener);
			listener({ data: JSON.stringify(data) });
		}
	}

	const inputs = { herdrPath: new FakeInput(), socketPath: new FakeInput() };
	const document = {
		activeElement: null as FakeInput | null,
		getElementById(id: string) {
			if (id !== "herdrPath" && id !== "socketPath") throw new Error(`Unexpected input: ${id}`);
			return inputs[id];
		},
	};
	const sockets: FakeSocket[] = [];
	const window: {
		connectElgatoStreamDeckSocket?: (port: number, uuid: string, registerEvent: string) => void;
	} = {};

	runInNewContext(script, { document, window, WebSocket: FakeSocket }, { filename: "settings.js" });
	assert.ok(window.connectElgatoStreamDeckSocket);
	return { inputs, document, sockets, connect: window.connectElgatoStreamDeckSocket };
}

function connectedPage() {
	const page = createPage();
	page.connect(12345, "test-uuid", "registerPropertyInspector");
	assert.equal(page.sockets.length, 1);
	return { ...page, socket: page.sockets[0] };
}

describe("settings page", () => {
	it("disables both inputs as soon as the script runs", () => {
		const { inputs, sockets } = createPage();
		assert.equal(inputs.herdrPath.disabled, true);
		assert.equal(inputs.socketPath.disabled, true);
		assert.equal(sockets.length, 0);
	});

	it("connects locally, then registers before requesting global settings", () => {
		const { socket } = connectedPage();
		assert.equal(socket.url, "ws://127.0.0.1:12345");
		assert.deepEqual(socket.sent, []);
		socket.open();
		assert.deepEqual(socket.sent.map((message) => JSON.parse(message)), [
			{ event: "registerPropertyInspector", uuid: "test-uuid" },
			{ event: "getGlobalSettings", context: "test-uuid" },
		]);
	});

	it("ignores other events before settings arrive", () => {
		const { inputs, socket } = connectedPage();
		inputs.herdrPath.value = "unsaved path";
		socket.receive({ event: "other", payload: { settings: { herdrPath: "/changed" } } });
		assert.equal(inputs.herdrPath.value, "unsaved path");
		assert.equal(inputs.socketPath.value, "");
		assert.equal(inputs.herdrPath.disabled, true);
		assert.equal(inputs.socketPath.disabled, true);
	});

	it("loads string values and enables both inputs", () => {
		const { inputs, socket } = connectedPage();
		socket.receive({ event: "didReceiveGlobalSettings", payload: { settings: {
			herdrPath: "/bin/herdr", socketPath: "/tmp/herdr.sock",
		} } });
		assert.equal(inputs.herdrPath.value, "/bin/herdr");
		assert.equal(inputs.socketPath.value, "/tmp/herdr.sock");
		assert.equal(inputs.herdrPath.disabled, false);
		assert.equal(inputs.socketPath.disabled, false);
	});

	it("uses empty values for non-string fields or absent settings", () => {
		for (const settings of [{ herdrPath: 1, socketPath: null }, null, "invalid"]) {
			const { inputs, socket } = connectedPage();
			inputs.herdrPath.value = "old";
			inputs.socketPath.value = "old";
			socket.receive({ event: "didReceiveGlobalSettings", payload: { settings } });
			assert.equal(inputs.herdrPath.value, "");
			assert.equal(inputs.socketPath.value, "");
			assert.equal(inputs.herdrPath.disabled, false);
			assert.equal(inputs.socketPath.disabled, false);
		}
	});

	it("keeps the focused input while updating the other one", () => {
		const { inputs, document, socket } = connectedPage();
		inputs.herdrPath.value = "editing";
		document.activeElement = inputs.herdrPath;
		socket.receive({ event: "didReceiveGlobalSettings", payload: { settings: {
			herdrPath: "/received", socketPath: "/received.sock",
		} } });
		assert.equal(inputs.herdrPath.value, "editing");
		assert.equal(inputs.socketPath.value, "/received.sock");
		assert.equal(inputs.herdrPath.disabled, false);
		assert.equal(inputs.socketPath.disabled, false);
	});

	it("sends nothing on change before settings arrive", () => {
		const { inputs, socket } = connectedPage();
		inputs.herdrPath.value = "/unsaved";
		inputs.herdrPath.change();
		assert.deepEqual(socket.sent, []);
	});

	it("saves exact input and preserves the other field and unknown keys across changes", () => {
		const { inputs, socket } = connectedPage();
		socket.receive({ event: "didReceiveGlobalSettings", payload: { settings: {
			herdrPath: "/old", socketPath: "/old.sock", unknown: "keep",
		} } });
		inputs.herdrPath.value = " /new ";
		inputs.herdrPath.change();
		inputs.socketPath.value = " /new.sock ";
		inputs.socketPath.change();
		assert.deepEqual(socket.sent.map((message) => JSON.parse(message)), [
			{ event: "setGlobalSettings", context: "test-uuid", payload: {
				herdrPath: " /new ", socketPath: "/old.sock", unknown: "keep",
			} },
			{ event: "setGlobalSettings", context: "test-uuid", payload: {
				herdrPath: " /new ", socketPath: " /new.sock ", unknown: "keep",
			} },
		]);
	});

	it("loads the local classic script after the inputs", () => {
		const html = readFileSync(new URL("settings.html", pluginUi), "utf8");
		const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
		assert.equal(tags.length, 1);
		assert.match(tags[0][1], /^\s+src="settings\.js"\s*$/);
		assert.equal(tags[0][2].trim(), "");
		assert.ok(html.indexOf('id="socketPath"') < tags[0].index!);
		assert.doesNotMatch(html, /\bsrc\s*=\s*["']https?:/i);
	});
});
