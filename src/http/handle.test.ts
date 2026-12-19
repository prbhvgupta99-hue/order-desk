import { describe, expect, it } from "vitest";
import { createDesk, scriptedBookOrders } from "../desk/desk.js";
import type { ClockDriver } from "../clock-driver/clock-driver.js";
import { createHandler } from "./handle.js";

const open = Date.parse("2026-12-16T14:30:00Z");

/** A driver that, on each tick, moves the desk one minute on, as a real driver would after a minute of real time. */
function setup() {
  const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
  const driver: ClockDriver = {
    tick: () => desk.advance(desk.view().marketClock + 60_000),
    speed: () => 1,
  };
  const saves: number[] = [];
  const save = () => {
    saves.push(desk.view().cash);
  };
  return { desk, handle: createHandler({ desk, driver, save }), saves };
}

describe("GET /api/snapshot", () => {
  it("returns the desk's view plus the driver's speed", async () => {
    const { handle } = setup();
    expect(await handle({ method: "GET", path: "/api/snapshot" })).toEqual({
      status: 200,
      body: { marketClock: open, marketOpen: true, cash: 0, heldForWaitingBuys: 0, buyingPower: 0, symbols: expect.any(Array), speed: 1 },
    });
  });

  it("changes nothing and saves nothing", async () => {
    const { handle, saves } = setup();
    await handle({ method: "GET", path: "/api/snapshot" });
    expect(saves).toEqual([]);
  });
});

describe("POST /api/deposits", () => {
  it("advances the desk to now, deposits, and replies with the new snapshot", async () => {
    const { handle } = setup();
    const response = await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 250_000 }) });
    expect(response).toEqual({
      status: 200,
      body: {
        marketClock: open + 60_000,
        marketOpen: true,
        cash: 250_000,
        heldForWaitingBuys: 0,
        buyingPower: 250_000,
        symbols: expect.any(Array),
        speed: 1,
      },
    });
  });

  it("saves the desk after the Deposit and before it replies", async () => {
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    const driver: ClockDriver = { tick: () => {}, speed: () => 1 };
    let finishSave = () => {};
    const savedCash: number[] = [];
    const save = () =>
      new Promise<void>((resolve) => {
        savedCash.push(desk.view().cash);
        finishSave = resolve;
      });
    const handle = createHandler({ desk, driver, save });
    let replied = false;
    const reply = handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 100 }) }).then(
      (response) => ((replied = true), response),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(savedCash).toEqual([100]);
    expect(replied).toBe(false);
    finishSave();
    expect((await reply).status).toBe(200);
  });

  it.each([
    [{ cents: 0 }, "A Deposit must be a whole number of cents above 0, but it was 0 cents."],
    [{ cents: 10.5 }, "A Deposit must be a whole number of cents above 0, but it was 10.5 cents."],
    [{ cents: "100" }, "A Deposit must be a whole number of cents above 0, but it was \"100\" cents."],
    [{}, "A Deposit must be a whole number of cents above 0, but it was missing."],
  ])("refuses %j with a 400 and the reason, and saves nothing", async (body, error) => {
    const { handle, saves, desk } = setup();
    expect(await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify(body) })).toEqual({
      status: 400,
      body: { error },
    });
    expect(saves).toEqual([]);
    expect(desk.view().cash).toBe(0);
  });

  it("refuses a body that is not JSON", async () => {
    const { handle } = setup();
    expect(await handle({ method: "POST", path: "/api/deposits", body: "{cents" })).toEqual({
      status: 400,
      body: { error: "The request body must be JSON." },
    });
  });
});

describe("unknown routes", () => {
  it("replies 404", async () => {
    const { handle } = setup();
    expect(await handle({ method: "DELETE", path: "/api/snapshot" })).toEqual({
      status: 404,
      body: { error: "There is no DELETE /api/snapshot." },
    });
  });
});
