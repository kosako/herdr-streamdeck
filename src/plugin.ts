import streamDeck from "@elgato/streamdeck";

import { SplitDown } from "./actions/split-down.ts";
import { SplitRight } from "./actions/split-right.ts";
import { TabCreate } from "./actions/tab-create.ts";
import { TabNext } from "./actions/tab-next.ts";
import { TabPrevious } from "./actions/tab-previous.ts";
import { ZoomToggle } from "./actions/zoom-toggle.ts";
import { HerdrClient } from "./herdr/client.ts";
import { execFileRunner } from "./herdr/runner.ts";
import { OperationRunner } from "./operation.ts";

// "trace" would also log every message between Stream Deck and the plugin, including settings.
streamDeck.logger.setLevel("info");
streamDeck.logger.info(`starting on Node.js ${process.version}`);

// One runner for all actions, so operations never overlap.
const runner = new OperationRunner((target) => new HerdrClient(target, execFileRunner));

streamDeck.actions.registerAction(new SplitRight(runner));
streamDeck.actions.registerAction(new SplitDown(runner));
streamDeck.actions.registerAction(new ZoomToggle(runner));
streamDeck.actions.registerAction(new TabCreate(runner));
streamDeck.actions.registerAction(new TabPrevious(runner));
streamDeck.actions.registerAction(new TabNext(runner));

streamDeck.connect();
