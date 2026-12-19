/**
 * The server entry point: `npm start`. The only code that reads real time, apart from the
 * first-launch start (ADR 0004). The setInterval wiring here is checked by running Order Desk.
 */
import { nextOpen } from "../market-hours/market-hours.js";
import { startServer } from "./server.js";

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`PORT must be a whole number from 0 to 65535, but it was "${process.env.PORT}".`);
  process.exit(1);
}

const server = await startServer({ port, now: () => Date.now(), startAt: nextOpen(Date.now()) });
const ticker = setInterval(() => server.driver.tick(), 250);
console.log(`Order Desk is running at ${server.url} (Ctrl+C to stop)`);

async function shutdown() {
  clearInterval(ticker);
  await server.close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
