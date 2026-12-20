import { describe, expect, it } from "vitest";
import { createDesk, scriptedBookOrders, type ScriptedBookOrder } from "../desk/desk.js";
import { createHandler } from "./handle.js";

const open = Date.parse("2026-12-16T14:30:00Z");

/** Real time that is a minute later each time it is read, so each request or tick moves the desk one minute on at 1×. */
function minuteSteps() {
  let realTime = 0;
  return () => (realTime += 60_000);
}

function setup(bookOrders: ScriptedBookOrder[] = []) {
  const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders(bookOrders) });
  const saves: number[] = [];
  const save = () => {
    saves.push(desk.view().cash);
  };
  const { handle, tick } = createHandler({ desk, now: minuteSteps(), save });
  return { desk, handle, tick, saves };
}

describe("GET /api/snapshot", () => {
  it("returns the desk's view plus the driver's speed", async () => {
    const { handle } = setup();
    expect(await handle({ method: "GET", path: "/api/snapshot" })).toEqual({
      status: 200,
      body: {
        marketClock: open,
        marketOpen: true,
        cash: 0,
        heldForWaitingBuys: 0,
        buyingPower: 0,
        holdings: [],
        holdingsTotal: 0,
        symbols: expect.any(Array),
        orders: [],
        speed: 1,
        timeZone: "America/New_York",
      },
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
        holdings: [],
        holdingsTotal: 0,
        symbols: expect.any(Array),
        orders: [],
        speed: 1,
        timeZone: "America/New_York",
      },
    });
  });

  it("saves the desk after the Deposit and before it replies", async () => {
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    let finishSave = () => {};
    const savedCash: number[] = [];
    const save = () =>
      new Promise<void>((resolve) => {
        savedCash.push(desk.view().cash);
        finishSave = resolve;
      });
    const { handle } = createHandler({ desk, now: () => 0, save });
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
    [{ cents: "100" }, 'A Deposit must be a whole number of cents above 0, but it was "100" cents.'],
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

  /** A fake now(), so the route is tested end to end without a port. */
  function clockSetup(startAt: number) {
    let realTime = 0;
    const desk = createDesk({ startAt, bookOrders: scriptedBookOrders([]) });
    let saves = 0;
    const { handle } = createHandler({ desk, now: () => realTime, save: () => void saves++ });
    const post = (body: unknown) => handle({ method: "POST", path: "/api/clock", body: JSON.stringify(body) });
    return { desk, post, pass: (ms: number) => (realTime += ms), saves: () => saves };
  }

  it.each([0, 1, 10, 60, 600])("sets the speed to %i and replies with the new snapshot showing it", async (speed) => {
    const { post } = clockSetup(open);
    expect(await post({ speed })).toEqual({
      status: 200,
      body: {
        marketClock: open,
        marketOpen: true,
        cash: 0,
        heldForWaitingBuys: 0,
        buyingPower: 0,
        holdings: [],
        holdingsTotal: 0,
        symbols: expect.any(Array),
        orders: [],
        speed,
        timeZone: "America/New_York",
      },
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
        holdings: [],
        holdingsTotal: 0,
        symbols: expect.any(Array),
        orders: [],
        speed: 1,
        timeZone: "America/New_York",
      },
    });
    expect(saves()).toBe(1);
  });

  it("refuses a jump while the market is open, with the reason", async () => {
    const { post, desk, saves } = clockSetup(open);
    expect(await post({ jump: true })).toEqual({
      status: 400,
      body: {
        error:
          "The market is open, so there is nothing to jump over. Jump to next open only works while the market is closed.",
      },
    });
    expect(desk.view().marketClock).toBe(open);
    expect(saves()).toBe(0);
  });

  it.each([
    [{ speed: 5 }, "The speed must be 0 (paused), 1, 10, 60 or 600, but it was 5."],
    [{ speed: "10" }, 'The speed must be 0 (paused), 1, 10, 60 or 600, but it was "10".'],
    [{}, "Send either a speed or jump: true."],
    [{ speed: 10, jump: true }, "Send either a speed or jump: true."],
    [{ jump: false }, "Send either a speed or jump: true."],
  ])("refuses %j with a 400 and the reason", async (body, error) => {
    const { post } = clockSetup(open);
    expect(await post(body)).toEqual({ status: 400, body: { error } });
  });
});

describe("POST /api/orders", () => {
  const askAt19010: ScriptedBookOrder = {
    symbol: "AAPL",
    at: 0,
    side: "sell",
    quantity: 10,
    type: "resting",
    price: 19_010,
    lifetime: 600 * 60_000,
  };
  const post = (handle: ReturnType<typeof setup>["handle"], body: unknown) =>
    handle({ method: "POST", path: "/api/orders", body: JSON.stringify(body) });

  it("advances the desk to now, submits the Order, saves, and replies with the Order and the new snapshot", async () => {
    const { handle, desk, saves } = setup([askAt19010]);
    desk.deposit(100_000);
    const response = await post(handle, { symbol: "AAPL", side: "buy", orderType: "market", quantity: 3 });
    const fill = { at: open + 60_000, quantity: 3, price: 19_010 };
    const order = {
      id: 1,
      submittedAt: open + 60_000,
      symbol: "AAPL",
      side: "buy",
      orderType: "market",
      quantity: 3,
      lastPrice: 19_000,
      verdict: "Approved",
      status: "Filled",
      filledQuantity: 3,
      remainingQuantity: 0,
      fills: [fill],
    };
    expect(response).toEqual({
      status: 200,
      body: {
        order,
        snapshot: {
          marketClock: open + 60_000,
          marketOpen: true,
          cash: 42_970,
          heldForWaitingBuys: 0,
          buyingPower: 42_970,
          holdings: [{ symbol: "AAPL", quantity: 3, value: 57_030 }],
          holdingsTotal: 57_030,
          symbols: expect.any(Array),
          orders: [order],
          speed: 1,
          timeZone: "America/New_York",
        },
      },
    });
    expect(saves).toEqual([42_970]);
  });

  it("replies 200 with a Blocked Order: a Verdict is not an error", async () => {
    const { handle } = setup();
    const response = await post(handle, {
      symbol: "ZZZ",
      side: "sell",
      orderType: "limit",
      quantity: 1,
      limitPrice: 100,
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      order: {
        id: 1,
        symbol: "ZZZ",
        limitPrice: 100,
        lastPrice: null,
        verdict: "Blocked",
        violations: [{ rule: "known-symbol" }],
      },
    });
  });

  it.each([
    [{ side: "buy", orderType: "market", quantity: 1 }, "Choose a Symbol for the Order."],
    [{ symbol: "AAPL", side: "hold", orderType: "market", quantity: 1 }, "The Order must be a buy or a sell."],
    [
      { symbol: "AAPL", side: "buy", orderType: "stop", quantity: 1 },
      "The Order must be a Limit Order or a Market Order.",
    ],
    [
      { symbol: "AAPL", side: "buy", orderType: "market", quantity: "1" },
      "The Quantity must be sent as a number, or null when none was entered.",
    ],
    [
      { symbol: "AAPL", side: "buy", orderType: "limit", quantity: 1, limitPrice: "100" },
      "The Limit Price must be sent as a number of cents, or null when none was entered.",
    ],
    [
      { symbol: "AAPL", side: "buy", orderType: "market", quantity: 1, limitPrice: 18_000 },
      "A Market Order has no Limit Price. Send it as a Limit Order to set one.",
    ],
  ])("refuses a structurally broken body %j with a 400 and the reason, and keeps nothing", async (body, error) => {
    const { handle, desk, saves } = setup();
    expect(await post(handle, body)).toEqual({ status: 400, body: { error } });
    expect(desk.view().orders).toEqual([]);
    expect(saves).toEqual([]);
  });
});

describe("POST /api/orders: whatever the page can send reaches the Rules and Order History", () => {
  const post = (handle: ReturnType<typeof setup>["handle"], body: unknown) =>
    handle({ method: "POST", path: "/api/orders", body: JSON.stringify(body) });

  it.each([
    [
      "a blank Quantity (the page sends null)",
      { symbol: "AAPL", side: "buy", orderType: "market", quantity: null },
      "positive-whole-quantity",
    ],
    ["no Quantity at all", { symbol: "AAPL", side: "buy", orderType: "market" }, "positive-whole-quantity"],
    [
      "a fractional Quantity",
      { symbol: "AAPL", side: "sell", orderType: "market", quantity: 2.5 },
      "positive-whole-quantity",
    ],
    [
      "a Limit Price not in whole cents (1.234 typed)",
      { symbol: "AAPL", side: "buy", orderType: "limit", quantity: 1, limitPrice: 123.4 },
      "whole-cent-limit-price",
    ],
    [
      "a blank Limit Price (the page sends null)",
      { symbol: "AAPL", side: "buy", orderType: "limit", quantity: 1, limitPrice: null },
      "whole-cent-limit-price",
    ],
    [
      "no Limit Price at all",
      { symbol: "AAPL", side: "buy", orderType: "limit", quantity: 1 },
      "whole-cent-limit-price",
    ],
  ])("keeps an Order with %s as Blocked, replies 200 and saves", async (_, body, rule) => {
    const { handle, desk, saves } = setup();
    const response = await post(handle, body);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ order: { id: 1, verdict: "Blocked", violations: [{ rule }] } });
    expect(desk.view().orders).toHaveLength(1);
    expect(saves).toHaveLength(1);
  });

  it("keeps a missing Quantity and Limit Price as null in Order History", async () => {
    const { handle, desk } = setup();
    await post(handle, { symbol: "AAPL", side: "buy", orderType: "limit" });
    expect(desk.view().orders[0]).toMatchObject({ quantity: null, limitPrice: null, verdict: "Blocked" });
  });
});

describe("POST /api/orders/:id/cancel", () => {
  const limitBuy = {
    symbol: "AAPL",
    side: "buy" as const,
    orderType: "limit" as const,
    quantity: 4,
    limitPrice: 18_000,
  };
  const cancel = (handle: ReturnType<typeof setup>["handle"], id: string) =>
    handle({ method: "POST", path: `/api/orders/${id}/cancel` });

  it("advances the desk to now, cancels, saves, and replies with the Order and the new snapshot", async () => {
    const { handle, desk, saves } = setup();
    desk.deposit(100_000);
    desk.submitOrder(limitBuy);
    const response = await cancel(handle, "1");
    expect(response).toEqual({
      status: 200,
      body: {
        order: expect.objectContaining({
          id: 1,
          verdict: "Approved",
          status: "Cancelled",
          remainingQuantity: 4,
          fills: [],
        }),
        snapshot: expect.objectContaining({
          marketClock: open + 60_000,
          cash: 100_000,
          heldForWaitingBuys: 0,
          buyingPower: 100_000,
          speed: 1,
        }),
      },
    });
    expect(saves).toEqual([100_000]);
  });

  it("replies 400 with the reason when the Order is no longer waiting, and saves nothing", async () => {
    const { handle, desk, saves } = setup();
    desk.deposit(100_000);
    desk.submitOrder(limitBuy);
    await cancel(handle, "1");
    expect(await cancel(handle, "1")).toEqual({
      status: 400,
      body: { error: "Order 1 can't be cancelled: it was already cancelled." },
    });
    expect(await cancel(handle, "7")).toEqual({ status: 400, body: { error: "There is no Order 7." } });
    expect(saves).toHaveLength(1);
  });

  it("replies 404 for an id that is not a whole number", async () => {
    const { handle } = setup();
    expect(await cancel(handle, "abc")).toEqual({
      status: 404,
      body: { error: "There is no POST /api/orders/abc/cancel." },
    });
  });
});

describe("the clock tick", () => {
  it("advances the desk to now and saves", async () => {
    const { desk, tick, saves } = setup();
    await tick();
    expect(desk.view().marketClock).toBe(open + 60_000);
    expect(saves).toHaveLength(1);
  });
});

describe("a failed save", () => {
  const stopped = { status: 503, body: { error: expect.stringMatching(/could not save.*stopped.*ENOSPC/s) } };
  function failingSetup() {
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    const save = () => {
      throw new Error("ENOSPC: no space left on device");
    };
    return { desk, ...createHandler({ desk, now: minuteSteps(), save }) };
  }

  it("replies 503 with a message that the desk could not be saved and Order Desk has stopped", async () => {
    const { handle } = failingSetup();
    const response = await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 100 }) });
    expect(response).toEqual(stopped);
  });

  it("after a failed save, every request gets the same error and nothing changes, so the page sees why", async () => {
    const { handle, desk } = failingSetup();
    await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 100 }) });
    const clock = desk.view().marketClock;
    expect(await handle({ method: "GET", path: "/api/snapshot" })).toEqual(stopped);
    expect(await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 100 }) })).toEqual(
      stopped,
    );
    expect(desk.view()).toMatchObject({ marketClock: clock, cash: 100 });
  });

  it("in a clock tick gives the page the error on its next request, and the clock stops", async () => {
    const { handle, tick, desk } = failingSetup();
    await tick();
    const clock = desk.view().marketClock;
    expect(await handle({ method: "GET", path: "/api/snapshot" })).toEqual(stopped);
    await tick();
    expect(desk.view().marketClock).toBe(clock);
  });

  it("calls onSaveFailed once, with the error, so the entry point can stop Order Desk", async () => {
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    const failures: string[] = [];
    const { tick, handle } = createHandler({
      desk,
      now: () => 0,
      save: () => {
        throw new Error("ENOSPC");
      },
      onSaveFailed: (error) => void failures.push(error.message),
    });
    await tick();
    await tick();
    await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 100 }) });
    expect(failures).toEqual([expect.stringMatching(/could not save.*ENOSPC/s)]);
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
