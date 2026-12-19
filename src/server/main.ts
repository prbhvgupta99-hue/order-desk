/**
 * The server entry point: `npm start`. The only code that reads real time, apart from the
 * first-launch start (ADR 0004). The setInterval wiring here is checked by running Order Desk.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBookOrderGenerator, restoreBookOrderGenerator, type SavedBookOrderGenerator } from "../desk/book-order-generator.js";
import { createDesk, DESK_SAVE_VERSION, restoreDesk, SYMBOLS, type Desk, type SavedDesk } from "../desk/desk.js";
import { nextOpen } from "../market-hours/market-hours.js";
import { openSaveFile, SaveFileError, type SaveFile } from "../store/save-file.js";
import { startServer } from "./server.js";

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`PORT must be a whole number from 0 to 65535, but it was "${process.env.PORT}".`);
  process.exit(1);
}

// The seed behind every Book Order, on first start only: random, unless ORDER_DESK_SEED gives one to repeat a run.
const seedText = process.env.ORDER_DESK_SEED;
const envSeed = seedText === undefined ? undefined : Number(seedText);
if (seedText !== undefined && (seedText.trim() === "" || !Number.isInteger(envSeed) || envSeed! < 0 || envSeed! >= 2 ** 32)) {
  console.error(`ORDER_DESK_SEED must be a whole number from 0 to 4294967295, but it was "${seedText}".`);
  process.exit(1);
}

// The save file (ADR 0007): data/desk.json in the project by default, or ORDER_DESK_SAVE_FILE. Delete it to start over.
const savePath = process.env.ORDER_DESK_SAVE_FILE
  ? resolve(process.env.ORDER_DESK_SAVE_FILE)
  : fileURLToPath(new URL("../../data/desk.json", import.meta.url));

let store: SaveFile;
try {
  store = openSaveFile(savePath, { version: DESK_SAVE_VERSION });
} catch (error) {
  if (!(error instanceof SaveFileError)) throw error;
  console.error(error.message);
  process.exit(1);
}

let desk: Desk;
let seed: number;
if (store.saved === null) {
  seed = envSeed ?? Math.floor(Math.random() * 2 ** 32);
  desk = createDesk({ startAt: nextOpen(Date.now()), bookOrders: createBookOrderGenerator({ seed, symbols: SYMBOLS.map((s) => s.symbol) }) });
  console.log(`New desk saved to ${savePath}`);
  console.log(`Seed ${seed} (start with a new save file and ORDER_DESK_SEED=${seed} to repeat this market)`);
} else {
  try {
    const saved = store.saved as SavedDesk;
    const bookOrders = saved.bookOrders as SavedBookOrderGenerator;
    desk = restoreDesk(saved, { bookOrders: restoreBookOrderGenerator(bookOrders) });
    seed = bookOrders.seed;
    desk.view();
  } catch (error) {
    console.error(
      `The save file ${savePath} can't be read: it does not hold a desk Order Desk can restore (${(error as Error).message}). Order Desk has not changed it; move or delete it to start a new desk.`,
    );
    store.release();
    process.exit(1);
  }
  console.log(`Carrying on from ${savePath} at ${new Date(desk.view().marketClock).toISOString()} Market Clock time`);
  console.log(`Seed ${seed}`);
  if (envSeed !== undefined && envSeed !== seed) console.log(`ORDER_DESK_SEED=${envSeed} is ignored: the save file already has seed ${seed}.`);
}

/** Saves the desk outside a request or tick; on failure, says why and returns false. */
function saveDesk(when: string): boolean {
  try {
    store.save(desk.toSaved());
    return true;
  } catch (error) {
    console.error(`Order Desk could not save to ${savePath}${when}: ${(error as Error).message}`);
    return false;
  }
}
if (!saveDesk("")) {
  store.release();
  process.exit(1);
}

// A failed save in a request or a clock tick stops Order Desk, so what is in memory is never ahead of what
// is saved (ADR 0007). Until then every request gets the error, so the page's next poll (each second) shows why.
const PAGE_SEES_ERROR_MS = 2_500;
let stopping = false;
const server = await startServer({
  port,
  now: () => Date.now(),
  desk,
  save: () => store.save(desk.toSaved()),
  onSaveFailed: (error) => {
    console.error(`${error.message} (save file ${savePath})`);
    setTimeout(() => void stop(1, false), PAGE_SEES_ERROR_MS);
  },
});
const tickTimer = setInterval(() => {
  if (!stopping) void server.tick();
}, 250);
console.log(`Order Desk is running at ${server.url} (Ctrl+C to stop)`);

async function stop(code: number, saveFirst: boolean) {
  if (stopping) return;
  stopping = true;
  clearInterval(tickTimer);
  await server.close();
  if (saveFirst && !saveDesk(" while stopping")) code = 1;
  store.release();
  process.exit(code);
}
process.once("SIGINT", () => void stop(0, true));
process.once("SIGTERM", () => void stop(0, true));
