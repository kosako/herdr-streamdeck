// Stream Deck calls this function once the property inspector is loaded.
// Protocol: docs.elgato.com/streamdeck/sdk/references/websocket/ui/
const fields = ["herdrPath", "socketPath"];

// The inputs stay disabled until the saved settings have arrived, so a save can never
// overwrite a value that has not been loaded yet.
for (const field of fields) {
	document.getElementById(field).disabled = true;
}

window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent) => {
	const socket = new WebSocket(`ws://127.0.0.1:${port}`);
	// The last settings received from Stream Deck. A save changes one field on top of these.
	let current = null;

	socket.addEventListener("open", () => {
		socket.send(JSON.stringify({ event: registerEvent, uuid }));
		socket.send(JSON.stringify({ event: "getGlobalSettings", context: uuid }));
	});

	socket.addEventListener("message", (message) => {
		const data = JSON.parse(message.data);
		if (data.event !== "didReceiveGlobalSettings") {
			return;
		}
		const settings = data.payload?.settings;
		current = settings !== null && typeof settings === "object" ? { ...settings } : {};
		for (const field of fields) {
			const input = document.getElementById(field);
			if (document.activeElement !== input) {
				input.value = typeof current[field] === "string" ? current[field] : "";
			}
			input.disabled = false;
		}
	});

	for (const field of fields) {
		const input = document.getElementById(field);
		input.addEventListener("change", () => {
			if (current === null) {
				return;
			}
			// Saved exactly as typed: trimming could turn it into a different path.
			current = { ...current, [field]: input.value };
			socket.send(JSON.stringify({ event: "setGlobalSettings", context: uuid, payload: current }));
		});
	}
};
