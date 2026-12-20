import { describe, expect, it } from "vitest";
import { createDesk } from "./desk.js";
import { at, open, noBookOrders, MINUTE, resting, ask, bid, deskWith, aapl } from "./tests/fixtures.js";

describe("deposit", () => {
  it("adds to Cash and Buying Power, inside or outside Market Hours", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.deposit(500_000);
    desk.advance(at("2026-12-19T15:00:00Z")); // Saturday
    desk.deposit(1);
    expect(desk.view()).toMatchObject({ cash: 500_001, heldForWaitingBuys: 0, buyingPower: 500_001 });
  });

  it.each([
    [0, "A Deposit must be a whole number of cents above 0, but it was 0 cents."],
    [-100, "A Deposit must be a whole number of cents above 0, but it was -100 cents."],
    [12.5, "A Deposit must be a whole number of cents above 0, but it was 12.5 cents."],
    [Number.NaN, "A Deposit must be a whole number of cents above 0, but it was NaN cents."],
  ])("refuses %s cents with a clear message and leaves Cash alone", (cents, message) => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.deposit(1_000);
    expect(() => desk.deposit(cents)).toThrow(message);
    expect(desk.view().cash).toBe(1_000);
  });
});

describe("submitOrder", () => {
  const marketBuy = (quantity: number, symbol = "AAPL") => ({
    symbol,
    side: "buy" as const,
    orderType: "market" as const,
    quantity,
  });
  const marketSell = (quantity: number, symbol = "AAPL") => ({
    symbol,
    side: "sell" as const,
    orderType: "market" as const,
    quantity,
  });

  it("keeps a Blocked Order in Order History with its Violations and no Order Status; it never reaches the book", () => {
    const desk = deskWith([ask(10, 19_010)]);
    const order = desk.submitOrder(marketBuy(5));
    expect(order).toEqual({
      id: 1,
      submittedAt: open,
      symbol: "AAPL",
      side: "buy",
      orderType: "market",
      quantity: 5,
      lastPrice: 19_000,
      verdict: "Blocked",
      violations: [
        { rule: "buying-power", reason: "This buy would cost $950.50, but you can spend only $0.00 right now." },
      ],
    });
    expect(desk.view().orders).toEqual([order]);
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_000, asks: [{ price: 19_010, quantity: 10 }] });
  });

  it("judges at Submitted At: outside Market Hours every Order is Blocked; a Limit Order keeps its Limit Price", () => {
    const desk = deskWith([]);
    desk.deposit(1_000_000);
    desk.advance(at("2026-12-16T21:00:00Z"));
    const order = desk.submitOrder({ symbol: "KO", side: "buy", orderType: "limit", quantity: 3, limitPrice: 6_000 });
    expect(order).toEqual({
      id: 1,
      submittedAt: at("2026-12-16T21:00:00Z"),
      symbol: "KO",
      side: "buy",
      orderType: "limit",
      quantity: 3,
      limitPrice: 6_000,
      lastPrice: 6_000,
      verdict: "Blocked",
      violations: [
        {
          rule: "market-open",
          reason:
            "The market is closed. Orders can be placed from 9:30 a.m. to 4:00 p.m. New York time, Monday to Friday.",
        },
      ],
    });
  });

  it("an Approved Market buy fills at once, best price first across levels; the unfilled part Expires at once", () => {
    const desk = deskWith([ask(10, 19_020), ask(5, 19_010), ask(3, 19_030)]);
    desk.deposit(1_000_000);
    desk.advance(open + MINUTE);
    const order = desk.submitOrder(marketBuy(20));
    expect(order).toEqual({
      id: 1,
      submittedAt: open + MINUTE,
      symbol: "AAPL",
      side: "buy",
      orderType: "market",
      quantity: 20,
      lastPrice: 19_000,
      verdict: "Approved",
      status: "Expired",
      filledQuantity: 18,
      remainingQuantity: 2,
      fills: [
        { at: open + MINUTE, quantity: 5, price: 19_010 },
        { at: open + MINUTE, quantity: 10, price: 19_020 },
        { at: open + MINUTE, quantity: 3, price: 19_030 },
      ],
    });
    // Cash: $10,000.00 − (5 × $190.10 + 10 × $190.20 + 3 × $190.30) = $6,576.60
    expect(desk.view()).toMatchObject({
      cash: 657_660,
      buyingPower: 657_660,
      holdings: [{ symbol: "AAPL", quantity: 18, value: 18 * 19_030 }],
      holdingsTotal: 342_540,
      orders: [order],
    });
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_030, asks: [], bestAsk: null });
  });

  it("a Market Order the book fills completely is Filled", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(1_000_000);
    expect(desk.submitOrder(marketBuy(4))).toMatchObject({ status: "Filled", filledQuantity: 4, remainingQuantity: 0 });
    expect(aapl(desk)?.asks).toEqual([{ price: 19_010, quantity: 6 }]);
  });

  it("a Market buy with nothing to take Expires with no Fills and leaves Cash alone", () => {
    const desk = deskWith([]);
    desk.deposit(1_000);
    expect(desk.submitOrder(marketBuy(4))).toMatchObject({
      verdict: "Approved",
      status: "Expired",
      filledQuantity: 0,
      remainingQuantity: 4,
      fills: [],
    });
    expect(desk.view()).toMatchObject({ cash: 1_000, holdings: [] });
  });

  it("a Market sell takes the best bids and pays Cash in; Holdings can't go below what is owned", () => {
    const desk = deskWith([ask(10, 19_010), bid(4, 18_990), bid(10, 18_980)]);
    desk.deposit(200_000);
    desk.submitOrder(marketBuy(10)); // −$1,901.00
    const sell = desk.submitOrder(marketSell(6));
    expect(sell).toMatchObject({
      id: 2,
      lastPrice: 19_010,
      status: "Filled",
      fills: [
        { at: open, quantity: 4, price: 18_990 },
        { at: open, quantity: 2, price: 18_980 },
      ],
    });
    // $2,000.00 − $1,901.00 + 4 × $189.90 + 2 × $189.80 = $1,238.20
    expect(desk.view()).toMatchObject({
      cash: 123_820,
      holdings: [{ symbol: "AAPL", quantity: 4, value: 4 * 18_980 }],
    });
    expect(desk.submitOrder(marketSell(5))).toMatchObject({
      verdict: "Blocked",
      violations: [{ rule: "available-quantity", reason: "You own 4 AAPL, so you can sell at most 4." }],
    });
    desk.submitOrder(marketSell(4));
    expect(desk.view()).toMatchObject({ holdings: [], holdingsTotal: 0 });
  });

  it("view lists Holdings in Symbol order, valued at each Last Price, with a total, and Order History newest first", () => {
    const desk = deskWith([resting("sell", 10, 1_005, 0, 600, "F"), ask(10, 19_010)]);
    desk.deposit(1_000_000);
    desk.submitOrder(marketBuy(7, "F"));
    desk.submitOrder(marketBuy(2));
    const view = desk.view();
    expect(view.holdings).toEqual([
      { symbol: "AAPL", quantity: 2, value: 38_020 },
      { symbol: "F", quantity: 7, value: 7_035 },
    ]);
    expect(view.holdingsTotal).toBe(45_055);
    expect(view.orders.map((o) => [o.id, o.symbol])).toEqual([
      [2, "AAPL"],
      [1, "F"],
    ]);
  });

  it("an Approved Limit Order is kept in Order History as Open", () => {
    const desk = deskWith([]);
    desk.deposit(1_000_000);
    expect(
      desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "limit", quantity: 2, limitPrice: 18_900 }),
    ).toMatchObject({
      id: 1,
      limitPrice: 18_900,
      verdict: "Approved",
      status: "Open",
      filledQuantity: 0,
      remainingQuantity: 2,
      fills: [],
    });
  });

  it("the view is a copy: changing it doesn't change the desk", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(1_000_000);
    const order = desk.submitOrder(marketBuy(1));
    if (order.verdict === "Approved") order.fills.push({ at: 0, quantity: 1, price: 1 });
    const viewed = desk.view().orders[0];
    if (viewed?.verdict === "Approved") viewed.fills.length = 0;
    expect(desk.view().orders[0]).toMatchObject({ fills: [{ at: open, quantity: 1, price: 19_010 }] });
  });
});
