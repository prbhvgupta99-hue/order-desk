import { describe, expect, it } from "vitest";
import { createDesk, scriptedBookOrders } from "../desk/desk.js";
import { createClockDriver, type ClockDriver } from "../clock-driver/clock-driver.js";
import { createHandler } from "./handle.js";

const open = Date.parse("2026-12-16T14:30:00Z");

/** A driver that, on each tick, moves the desk one minute on, as a real driver would after a minute of real time. */
function setup() {
  const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
  const driver: ClockDriver = {
    tick: () => desk.advance(desk.view().marketClock + 60_000),
    speed: () => 1,
    setSpeed: () => {},
    jumpToNextOpen: () => {},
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
    const driver: ClockDriver = { tick: () => {}, speed: () => 1, setSpeed: () => {}, jumpToNextOpen: () => {} };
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

describe("POST /api/clock", () => {
  const close = Date.parse("2026-12-16T21:00:00Z");
  const nextOpenAfterClose = Date.parse("2026-12-17T14:30:00Z");

  /** The real clock driver on a fake now(), so the route is tested end to end without a port. */
  function clockSetup(startAt: number) {
    let realTime = 0;
    const desk = createDesk({ startAt, bookOrders: scriptedBookOrders([]) });
    const driver = createClockDriver({ now: () => realTime, desk });
    let saves = 0;
    const handle = createHandler({ desk, driver, save: () => void saves++ });
    const post = (body: unknown) => handle({ method: "POST", path: "/api/clock", body: JSON.stringify(body) });
    return { desk, post, pass: (ms: number) => (realTime += ms), saves: () => saves };
  }

  it.each([0, 1, 10, 60, 600])("sets the speed to %i and replies with the new snapshot showing it", async (speed) => {
    const { post } = clockSetup(open);
    expect(await post({ speed })).toEqual({
      status: 200,
      body: { marketClock: open, marketOpen: true, cash: 0, heldForWaitingBuys: 0, buyingPower: 0, symbols: expect.any(Array), speed },
    });
  });

  it("brings the desk up to now at the old speed before changing it", async () => {
    const { post, pass } = clockSetup(open);
    pass(2_000);
    const response = await post({ speed: 60 });
    expect(response.body).toMatchObject({ marketClock: open + 2_000, speed: 60 });
  });

  it("jumps to the next open while the market is closed, and saves", async () => {
    const { post, saves } = clockSetup(close);
    expect(await post({ jump: true })).toEqual({
      status: 200,
      body: {
        marketClock: nextOpenAfterClose,
        marketOpen: true,
        cash: 0,
        heldForWaitingBuys: 0,
        buyingPower: 0,
        symbols: expect.any(Array),
        speed: 1,
      },
    });
    expect(saves()).toBe(1);
  });

  it("refuses a jump while the market is open, with the reason", async () => {
    const { post, desk, saves } = clockSetup(open);
    expect(await post({ jump: true })).toEqual({
      status: 400,
      body: {
        error: "The market is open, so there is nothing to jump over. Jump to next open only works while the market is closed.",
      },
    });
    expect(desk.view().marketClock).toBe(open);
    expect(saves()).toBe(0);
  });

  it.each([
    [{ speed: 5 }, "The speed must be 0 (paused), 1, 10, 60 or 600, but it was 5."],
    [{ speed: "10" }, "The speed must be 0 (paused), 1, 10, 60 or 600, but it was \"10\"."],
    [{}, "Send either a speed or jump: true."],
    [{ speed: 10, jump: true }, "Send either a speed or jump: true."],
    [{ jump: false }, "Send either a speed or jump: true."],
  ])("refuses %j with a 400 and the reason", async (body, error) => {
    const { post } = clockSetup(open);
    expect(await post(body)).toEqual({ status: 400, body: { error } });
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
