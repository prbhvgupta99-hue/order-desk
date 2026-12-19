import { afterEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "./server.js";

const open = Date.parse("2026-12-16T14:30:00Z");
let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
});

describe("the real server (smoke test)", () => {
  it("listens on 127.0.0.1 and serves the snapshot and the page", async () => {
    server = await startServer({ port: 0, now: () => 0, startAt: open });
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const snapshot = await fetch(`${server.url}/api/snapshot`);
    expect(snapshot.status).toBe(200);
    expect(await snapshot.json()).toEqual({
      marketClock: open,
      marketOpen: true,
      cash: 0,
      heldForWaitingBuys: 0,
      buyingPower: 0,
      speed: 1,
    });

    const page = await fetch(server.url);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await page.text()).toContain("Order Desk");
  });
});
