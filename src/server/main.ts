/**
 * The server entry point: `npm start`. The only code that reads real time, apart from the
 * first-launch start (ADR 0004). The setInterval wiring here is checked by running Order Desk.
 */
import { createBookOrderGenerator } from "../desk/book-order-generator.js";
import { SYMBOLS } from "../desk/desk.js";
import { nextOpen } from "../market-hours/market-hours.js";
import { startServer } from "./server.js";

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`PORT must be a whole number from 0 to 65535, but it was "${process.env.PORT}".`);
  process.exit(1);
}

// The seed behind every Book Order: random, unless ORDER_DESK_SEED gives one to repeat a run.
const seedText = process.env.ORDER_DESK_SEED;
const seed = seedText === undefined ? Math.floor(Math.random() * 2 ** 32) : Number(seedText);
if (seedText !== undefined && (seedText.trim() === "" || !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32)) {
  console.error(`ORDER_DESK_SEED must be a whole number from 0 to 4294967295, but it was "${seedText}".`);
  process.exit(1);
}
const bookOrders = createBookOrderGenerator({ seed, symbols: SYMBOLS.map((s) => s.symbol) });

const server = await startServer({ port, now: () => Date.now(), startAt: nextOpen(Date.now()), bookOrders });
const ticker = setInterval(() => server.driver.tick(), 250);
console.log(`Order Desk is running at ${server.url} (Ctrl+C to stop)`);
console.log(`Seed ${seed} (set ORDER_DESK_SEED=${seed} to repeat this market)`);

async function shutdown() {
  clearInterval(ticker);
  await server.close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
