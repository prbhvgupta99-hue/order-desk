import { afterEach, describe, expect, it } from "vitest";
import { createDesk, scriptedBookOrders } from "../desk/desk.js";
import { startServer, type RunningServer } from "./server.js";

const open = Date.parse("2026-12-16T14:30:00Z");
let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
});

describe("the real server (smoke test)", () => {
  it("listens on 127.0.0.1 and serves the snapshot and the page", async () => {
    server = await startServer({
      port: 0,
      now: () => 0,
      desk: createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) }),
    });
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const snapshot = await fetch(`${server.url}/api/snapshot`);
    expect(snapshot.status).toBe(200);
    const { symbols, ...rest } = (await snapshot.json()) as { symbols: { symbol: string }[] };
    expect(rest).toEqual({
      marketClock: open,
      marketOpen: true,
      cash: 0,
      heldForWaitingBuys: 0,
      buyingPower: 0,
      holdings: [],
      holdingsTotal: 0,
      orders: [],
      speed: 1,
      timeZone: "America/New_York",
    });
    expect(symbols.map((s) => s.symbol)).toEqual(["AAPL", "MSFT", "NVDA", "KO", "F"]);

    const page = await fetch(server.url);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await page.text()).toContain("Order Desk");

    const script = await fetch(server.url + "/page.js");
    expect(script.headers.get("content-type")).toMatch(/^text\/javascript/);
    const source = await script.text();
    expect(source).toContain("/api/snapshot");
    expect(source).not.toMatch(/^\s*import /m);
  });
});
