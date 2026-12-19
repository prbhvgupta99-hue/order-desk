import { describe, expect, it } from "vitest";
import { createBookOrderGenerator, restoreBookOrderGenerator, type SavedBookOrderGenerator } from "./book-order-generator.js";
import { createDesk, DESK_SAVE_VERSION, restoreDesk, scriptedBookOrders, type SavedDesk, type ScriptedBookOrder } from "./desk.js";

const at = (iso: string) => Date.parse(iso);
// Wednesday 2026-12-16; 09:30 New York is 14:30Z.
const open = at("2026-12-16T14:30:00Z");
const noBookOrders = scriptedBookOrders([]);
const MINUTE = 60_000;

const emptyBook = (symbol: string, name: string, lastPrice: number) => ({
  symbol,
  name,
  lastPrice,
  bestBid: null,
  bestAsk: null,
  bids: [],
  asks: [],
});
const emptyBooks = [
  emptyBook("AAPL", "Apple", 19_000),
  emptyBook("MSFT", "Microsoft", 41_000),
  emptyBook("NVDA", "Nvidia", 12_000),
  emptyBook("KO", "Coca-Cola", 6_000),
  emptyBook("F", "Ford", 1_000),
];

/** A resting Book Order at an exact price; `atMinute` and `lifetimeMinutes` count minutes of Market Hours since startAt. */
function resting(side: "buy" | "sell", quantity: number, price: number, atMinute = 0, lifetimeMinutes = 600, symbol = "AAPL"): ScriptedBookOrder {
  return { symbol, at: atMinute * MINUTE, side, quantity, type: "resting", price, lifetime: lifetimeMinutes * MINUTE };
}
const ask = (quantity: number, price: number, atMinute?: number, lifetimeMinutes?: number) =>
  resting("sell", quantity, price, atMinute, lifetimeMinutes);
const bid = (quantity: number, price: number, atMinute?: number, lifetimeMinutes?: number) =>
  resting("buy", quantity, price, atMinute, lifetimeMinutes);
/** A Book Order that takes from the other side at once. */
function marketable(side: "buy" | "sell", quantity: number, atMinute: number, symbol = "AAPL"): ScriptedBookOrder {
  return { symbol, at: atMinute * MINUTE, side, quantity, type: "marketable" };
}

function deskWith(bookOrders: ScriptedBookOrder[]) {
  return createDesk({ startAt: open, bookOrders: scriptedBookOrders(bookOrders) });
}
const aapl = (desk: ReturnType<typeof createDesk>) => desk.view().symbols.find((s) => s.symbol === "AAPL");

describe("a new desk", () => {
  it("starts at startAt with no Cash", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    expect(desk.view()).toEqual({
      marketClock: open,
      marketOpen: true,
      cash: 0,
      heldForWaitingBuys: 0,
      buyingPower: 0,
      holdings: [],
      holdingsTotal: 0,
      symbols: emptyBooks,
      orders: [],
    });
  });
});

describe("Order Books", () => {
  it("shows resting Book Orders on their side: five levels each, best first, with the total Quantity at each price", () => {
    const desk = deskWith([
      ask(10, 19_010), ask(5, 19_010), ask(1, 19_011), ask(2, 19_012), ask(3, 19_013), ask(4, 19_014), ask(9, 19_015),
      bid(7, 18_990), bid(1, 18_989), bid(2, 18_988), bid(3, 18_988), bid(4, 18_987), bid(5, 18_986), bid(6, 18_985),
    ]);
    expect(desk.view().symbols).toEqual([
      {
        symbol: "AAPL",
        name: "Apple",
        lastPrice: 19_000,
        bestBid: 18_990,
        bestAsk: 19_010,
        asks: [
          { price: 19_010, quantity: 15 },
          { price: 19_011, quantity: 1 },
          { price: 19_012, quantity: 2 },
          { price: 19_013, quantity: 3 },
          { price: 19_014, quantity: 4 },
        ],
        bids: [
          { price: 18_990, quantity: 7 },
          { price: 18_989, quantity: 1 },
          { price: 18_988, quantity: 5 },
          { price: 18_987, quantity: 4 },
          { price: 18_986, quantity: 5 },
        ],
      },
      ...emptyBooks.slice(1),
    ]);
  });

  it("brings each Book Order in when the Market Clock reaches it", () => {
    const desk = deskWith([ask(10, 19_010, 1)]);
    desk.advance(open + MINUTE - 1);
    expect(aapl(desk)).toEqual(emptyBooks[0]);
    desk.advance(open + MINUTE);
    expect(aapl(desk)).toMatchObject({ bestAsk: 19_010, asks: [{ price: 19_010, quantity: 10 }] });
  });
});

describe("advance", () => {
  it("moves the Market Clock forward and reads Market Hours at the new time", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(at("2026-12-16T21:00:00Z"));
    expect(desk.view()).toMatchObject({ marketClock: at("2026-12-16T21:00:00Z"), marketOpen: false });
  });

  it("never moves the Market Clock backwards", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(open + 60_000);
    expect(() => desk.advance(open)).toThrow("The Market Clock only moves forward");
    expect(desk.view().marketClock).toBe(open + 60_000);
  });

  it("standing still is allowed", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(open);
    expect(desk.view().marketClock).toBe(open);
  });
});

describe("Book Orders trading with each other", () => {
  it("a marketable buy takes the best asks first, walking levels; the Last Price is the price of the last one it took", () => {
    const desk = deskWith([ask(10, 19_020), ask(10, 19_010), ask(10, 19_030), marketable("buy", 15, 1)]);
    desk.advance(open + MINUTE);
    expect(aapl(desk)).toEqual({
      ...emptyBooks[0],
      lastPrice: 19_020,
      bestAsk: 19_020,
      asks: [
        { price: 19_020, quantity: 5 },
        { price: 19_030, quantity: 10 },
      ],
    });
  });

  it("a marketable sell takes the best bids first and drops whatever it can't fill", () => {
    const desk = deskWith([bid(10, 18_990), bid(5, 18_980), marketable("sell", 100, 1)]);
    desk.advance(open + MINUTE);
    expect(aapl(desk)).toEqual({ ...emptyBooks[0], lastPrice: 18_980 });
  });

  it("a marketable Book Order with nothing to take is dropped and leaves the Last Price alone", () => {
    const desk = deskWith([marketable("buy", 10, 1), bid(4, 18_990, 2)]);
    desk.advance(open + 2 * MINUTE);
    expect(aapl(desk)).toEqual({ ...emptyBooks[0], bestBid: 18_990, bids: [{ price: 18_990, quantity: 4 }] });
  });

  it("at the same price, whoever waited longer fills first", () => {
    // Both ask $190.10; the newer one leaves at minute 30. If the older one fills first, nothing is left after that.
    const desk = deskWith([ask(10, 19_010, 0, 600), ask(10, 19_010, 1, 29), marketable("buy", 10, 2)]);
    desk.advance(open + 2 * MINUTE);
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_010, asks: [{ price: 19_010, quantity: 10 }] });
    desk.advance(open + 30 * MINUTE);
    expect(aapl(desk)).toMatchObject({ asks: [] });
  });

  it("resting Book Orders don't trade, even when one would cross: it waits one cent behind the opposite best price", () => {
    const desk = deskWith([ask(10, 19_010), bid(5, 19_050, 1), ask(3, 18_900, 2)]);
    desk.advance(open + 2 * MINUTE);
    expect(aapl(desk)).toEqual({
      ...emptyBooks[0],
      bestBid: 19_009,
      bestAsk: 19_010,
      bids: [{ price: 19_009, quantity: 5 }],
      asks: [{ price: 19_010, quantity: 13 }],
    });
  });

  it("a resting Book Order never waits below 1 cent, even when that means meeting the best ask", () => {
    const desk = deskWith([resting("sell", 2, 1, 0, 600, "F"), resting("buy", 3, 1, 1, 600, "F")]);
    desk.advance(open + MINUTE);
    expect(desk.view().symbols[4]).toMatchObject({ lastPrice: 1_000, bids: [{ price: 1, quantity: 3 }], asks: [{ price: 1, quantity: 2 }] });
  });

  it("each Symbol has its own book", () => {
    const desk = deskWith([resting("sell", 10, 6_010, 0, 600, "KO"), ask(10, 19_010), marketable("buy", 4, 1, "KO")]);
    desk.advance(open + MINUTE);
    const symbols = desk.view().symbols;
    expect(symbols[0]).toMatchObject({ lastPrice: 19_000, asks: [{ price: 19_010, quantity: 10 }] });
    expect(symbols[3]).toMatchObject({ symbol: "KO", lastPrice: 6_010, asks: [{ price: 6_010, quantity: 6 }] });
  });
});

describe("Book Orders leaving", () => {
  it("leave when their lifetime runs out", () => {
    const desk = deskWith([ask(10, 19_010, 1, 5)]);
    desk.advance(open + 6 * MINUTE - 1);
    expect(aapl(desk)?.asks).toEqual([{ price: 19_010, quantity: 10 }]);
    desk.advance(open + 6 * MINUTE);
    expect(aapl(desk)).toEqual(emptyBooks[0]);
  });

  it("leave before a Book Order arriving at the same moment trades", () => {
    const desk = deskWith([ask(10, 19_010, 0, 5), ask(10, 19_020, 0), marketable("buy", 10, 5)]);
    desk.advance(open + 5 * MINUTE);
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_020, asks: [] });
  });
});

describe("outside Market Hours the book is frozen", () => {
  const close = at("2026-12-16T21:00:00Z");
  const nextDayOpen = at("2026-12-17T14:30:00Z");
  const session = 390; // minutes of Market Hours in a day

  it("nothing arrives or trades after the close; it happens at the next open", () => {
    const desk = deskWith([ask(10, 19_010), marketable("buy", 4, session), marketable("buy", 1, session + 1)]);
    desk.advance(close);
    desk.advance(at("2026-12-17T02:00:00Z"));
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_000, asks: [{ price: 19_010, quantity: 10 }] });
    desk.advance(nextDayOpen);
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_010, asks: [{ price: 19_010, quantity: 6 }] });
    desk.advance(nextDayOpen + MINUTE);
    expect(aapl(desk)).toMatchObject({ asks: [{ price: 19_010, quantity: 5 }] });
  });

  it("lifetimes count only Market Hours, so nothing leaves overnight", () => {
    // Arrives at 15:50 with 20 minutes to wait: 10 today, 10 tomorrow.
    const desk = deskWith([ask(10, 19_010, session - 10, 20)]);
    desk.advance(at("2026-12-17T14:39:59Z"));
    expect(aapl(desk)?.asks).toEqual([{ price: 19_010, quantity: 10 }]);
    desk.advance(at("2026-12-17T14:40:00Z"));
    expect(aapl(desk)?.asks).toEqual([]);
  });
});

describe("with the seeded generator", () => {
  const symbols = ["AAPL", "MSFT", "NVDA", "KO", "F"];
  const generatorDesk = (seed = 7) =>
    createDesk({ startAt: open, bookOrders: createBookOrderGenerator({ seed, symbols }) });

  it("every Symbol starts at its starting price with a full book at the first open", () => {
    const view = generatorDesk().view();
    expect(view.symbols.map((s) => [s.symbol, s.lastPrice])).toEqual([
      ["AAPL", 19_000],
      ["MSFT", 41_000],
      ["NVDA", 12_000],
      ["KO", 6_000],
      ["F", 1_000],
    ]);
    for (const s of view.symbols) {
      // 100 resting Book Orders a side, bunched near the market: both sides have depth, the book is not crossed,
      // and every level shown is within 1% of the starting price.
      expect(s.bids.length).toBeGreaterThanOrEqual(3);
      expect(s.asks.length).toBeGreaterThanOrEqual(3);
      expect(s.bestBid).toBe(s.bids[0]?.price);
      expect(s.bestAsk).toBe(s.asks[0]?.price);
      expect(s.bestBid!).toBeLessThan(s.bestAsk!);
      for (const level of [...s.bids, ...s.asks]) expect(Math.abs(level.price - s.lastPrice)).toBeLessThanOrEqual(s.lastPrice / 100);
    }
  });

  it("the book changes on its own during Market Hours", () => {
    const desk = generatorDesk();
    const before = desk.view().symbols;
    desk.advance(open + 60 * MINUTE);
    const after = desk.view().symbols;
    for (let i = 0; i < 5; i++) expect(after[i]).not.toEqual(before[i]);
  });

  it("gives the same books however advance is split up", () => {
    const oneStep = generatorDesk();
    const manySteps = generatorDesk();
    const end = at("2026-12-17T16:00:00Z"); // 11:00 the next day
    oneStep.advance(end);
    for (let t = open; t < end; t += 7 * MINUTE + 333) manySteps.advance(t);
    manySteps.advance(end);
    expect(manySteps.view()).toEqual(oneStep.view());
  });

  it("is frozen from the close until the next open", () => {
    const desk = generatorDesk();
    desk.advance(at("2026-12-16T21:00:00Z"));
    const atClose = desk.view().symbols;
    desk.advance(at("2026-12-17T14:29:59.999Z"));
    expect(desk.view().symbols).toEqual(atClose);
  });
});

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
  const marketBuy = (quantity: number, symbol = "AAPL") => ({ symbol, side: "buy" as const, orderType: "market" as const, quantity });
  const marketSell = (quantity: number, symbol = "AAPL") => ({ symbol, side: "sell" as const, orderType: "market" as const, quantity });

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
      violations: [{ rule: "buying-power", reason: "This buy would cost $950.50, but you can spend only $0.00 right now." }],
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
          reason: "The market is closed. Orders can be placed from 9:30 a.m. to 4:00 p.m. New York time, Monday to Friday.",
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
    expect(desk.submitOrder(marketBuy(4))).toMatchObject({ verdict: "Approved", status: "Expired", filledQuantity: 0, remainingQuantity: 4, fills: [] });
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
    expect(desk.view()).toMatchObject({ cash: 123_820, holdings: [{ symbol: "AAPL", quantity: 4, value: 4 * 18_980 }] });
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
    expect(desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "limit", quantity: 2, limitPrice: 18_900 })).toMatchObject({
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

const limitBuy = (quantity: number, limitPrice: number, symbol = "AAPL") =>
  ({ symbol, side: "buy" as const, orderType: "limit" as const, quantity, limitPrice });
const limitSell = (quantity: number, limitPrice: number, symbol = "AAPL") =>
  ({ symbol, side: "sell" as const, orderType: "limit" as const, quantity, limitPrice });

describe("Limit Orders", () => {

  it("a crossing Limit buy fills at once at the better book prices, up to its Limit Price; the rest waits at the Limit Price", () => {
    const desk = deskWith([ask(5, 19_010), ask(5, 19_020), ask(5, 19_030)]);
    desk.deposit(1_000_000);
    const order = desk.submitOrder(limitBuy(12, 19_020));
    expect(order).toEqual({
      id: 1,
      submittedAt: open,
      symbol: "AAPL",
      side: "buy",
      orderType: "limit",
      quantity: 12,
      limitPrice: 19_020,
      lastPrice: 19_000,
      verdict: "Approved",
      status: "Partially Filled",
      filledQuantity: 10,
      remainingQuantity: 2,
      fills: [
        { at: open, quantity: 5, price: 19_010 },
        { at: open, quantity: 5, price: 19_020 },
      ],
    });
    expect(aapl(desk)).toEqual({
      ...emptyBooks[0],
      lastPrice: 19_020,
      bestBid: 19_020,
      bestAsk: 19_030,
      bids: [{ price: 19_020, quantity: 2 }],
      asks: [{ price: 19_030, quantity: 5 }],
    });
  });

  it("the rest fills against Book Orders that arrive later, at the Limit Price and at the Market Clock time they arrive", () => {
    const desk = deskWith([marketable("sell", 3, 5), marketable("sell", 4, 7)]);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(5, 18_990));
    desk.advance(open + 10 * MINUTE);
    expect(desk.view().orders[0]).toMatchObject({
      status: "Filled",
      filledQuantity: 5,
      remainingQuantity: 0,
      fills: [
        { at: open + 5 * MINUTE, quantity: 3, price: 18_990 },
        { at: open + 7 * MINUTE, quantity: 2, price: 18_990 },
      ],
    });
    // $10,000.00 − 5 × $189.90 = $9,050.50
    expect(desk.view()).toMatchObject({ cash: 905_050, holdings: [{ symbol: "AAPL", quantity: 5, value: 5 * 18_990 }] });
    expect(aapl(desk)).toMatchObject({ lastPrice: 18_990, bids: [] });
  });

  it("better price first, then whoever waited longer, the Trader's Orders and Book Orders alike", () => {
    const desk = deskWith([bid(10, 18_990), bid(4, 18_980, 2), marketable("sell", 12, 3), marketable("sell", 6, 4)]);
    desk.deposit(1_000_000);
    desk.advance(open + MINUTE);
    desk.submitOrder(limitBuy(5, 18_990)); // behind the Book Order at $189.90
    desk.submitOrder(limitBuy(5, 18_980)); // ahead of the Book Order at $189.80 that comes at minute 2
    desk.advance(open + 3 * MINUTE);
    const [second, first] = desk.view().orders;
    expect(first).toMatchObject({ status: "Partially Filled", fills: [{ at: open + 3 * MINUTE, quantity: 2, price: 18_990 }] });
    expect(second).toMatchObject({ status: "Open", fills: [] });
    desk.advance(open + 4 * MINUTE);
    const [secondLater, firstLater] = desk.view().orders;
    expect(firstLater).toMatchObject({ status: "Filled", filledQuantity: 5, remainingQuantity: 0 });
    expect(secondLater).toMatchObject({ status: "Partially Filled", filledQuantity: 3, remainingQuantity: 2, fills: [{ at: open + 4 * MINUTE, quantity: 3, price: 18_980 }] });
    expect(aapl(desk)?.bids).toEqual([{ price: 18_980, quantity: 6 }]);
  });

  it("the Trader's own Orders match each other like any other Orders", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(1_000_000);
    desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 10 }); // −$1,901.00
    const sell = desk.submitOrder(limitSell(4, 19_100));
    const buy = desk.submitOrder(limitBuy(6, 19_200));
    // The buy pays the sell's price, since the sell was waiting first; the rest of the buy waits.
    expect(buy).toMatchObject({ status: "Partially Filled", fills: [{ at: open, quantity: 4, price: 19_100 }], remainingQuantity: 2 });
    expect(desk.view().orders.find((o) => o.id === sell.id)).toMatchObject({ status: "Filled", fills: [{ at: open, quantity: 4, price: 19_100 }] });
    expect(desk.view()).toMatchObject({ cash: 1_000_000 - 190_100, holdings: [{ symbol: "AAPL", quantity: 10 }] });
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_100, bids: [{ price: 19_200, quantity: 2 }], asks: [] });
  });

  it("a waiting buy holds back Remaining Quantity × Limit Price from Buying Power, and the hold shrinks as it fills", () => {
    const desk = deskWith([marketable("sell", 2, 1)]);
    desk.deposit(100_000);
    desk.submitOrder(limitBuy(4, 18_000));
    // $1,000.00 − 4 × $180.00 = $280.00
    expect(desk.view()).toMatchObject({ cash: 100_000, heldForWaitingBuys: 72_000, buyingPower: 28_000 });
    expect(desk.submitOrder(limitBuy(2, 18_000))).toMatchObject({
      verdict: "Blocked",
      violations: [{ rule: "buying-power", reason: "This buy would cost $360.00, but you can spend only $280.00 right now." }],
    });
    desk.advance(open + MINUTE);
    // Cash $640.00 − held 2 × $180.00 = $280.00
    expect(desk.view()).toMatchObject({ cash: 64_000, heldForWaitingBuys: 36_000, buyingPower: 28_000 });
  });

  it("a crossing buy's hold is only for what still waits, at its Limit Price", () => {
    const desk = deskWith([ask(3, 19_010)]);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(5, 19_050));
    // Cash $10,000.00 − 3 × $190.10 = $9,429.70; held 2 × $190.50 = $381.00
    expect(desk.view()).toMatchObject({ cash: 942_970, heldForWaitingBuys: 38_100, buyingPower: 904_870 });
  });

  it("a waiting sell holds back Remaining Quantity from Available Quantity, and the hold shrinks as it fills", () => {
    const desk = deskWith([ask(10, 19_010), marketable("buy", 3, 1)]);
    desk.deposit(1_000_000);
    desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 10 });
    desk.submitOrder(limitSell(4, 19_100));
    expect(desk.submitOrder(limitSell(7, 19_100))).toMatchObject({
      verdict: "Blocked",
      violations: [
        { rule: "available-quantity", reason: "You own 10 AAPL, but 4 are already in waiting sell Orders, so you can sell at most 6 more." },
      ],
    });
    desk.advance(open + MINUTE); // 3 of the waiting sell fill: 7 owned, 1 held
    expect(desk.view().holdings).toEqual([{ symbol: "AAPL", quantity: 7, value: 7 * 19_100 }]);
    expect(desk.submitOrder(limitSell(7, 19_100))).toMatchObject({
      verdict: "Blocked",
      violations: [
        { rule: "available-quantity", reason: "You own 7 AAPL, but 1 are already in waiting sell Orders, so you can sell at most 6 more." },
      ],
    });
    expect(desk.submitOrder(limitSell(6, 19_100))).toMatchObject({ verdict: "Approved", status: "Open" });
  });

  it("the Trader's waiting sells count in the asks that cost a Market buy", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(200_000);
    desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 10 }); // −$1,901.00, $99.00 left
    desk.submitOrder(limitSell(10, 20_000));
    expect(desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 1 })).toMatchObject({
      verdict: "Blocked",
      violations: [{ rule: "buying-power", reason: "This buy would cost $200.00, but you can spend only $99.00 right now." }],
    });
  });

  it("a Book Order arriving exactly at the close trades at the next open, after the Trader's Orders have Expired", () => {
    const desk = deskWith([bid(2, 18_980, 0, 2_000), marketable("sell", 2, 390)]);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(2, 18_990));
    desk.advance(at("2026-12-16T21:00:00Z"));
    expect(aapl(desk)).toMatchObject({ lastPrice: 19_000, bids: [{ price: 18_980, quantity: 2 }] });
    desk.advance(at("2026-12-17T15:00:00Z"));
    expect(desk.view().orders[0]).toMatchObject({ status: "Expired", fills: [] });
    expect(aapl(desk)).toMatchObject({ lastPrice: 18_980, bids: [] });
  });
});

describe("Cancel", () => {
  it("stops a waiting Order: it is Cancelled, leaves the book and releases its hold on Buying Power", () => {
    const desk = deskWith([]);
    desk.deposit(100_000);
    const order = desk.submitOrder(limitBuy(4, 18_000));
    expect(desk.cancel(order.id)).toMatchObject({ id: order.id, status: "Cancelled", filledQuantity: 0, remainingQuantity: 4, fills: [] });
    expect(desk.view()).toMatchObject({ cash: 100_000, heldForWaitingBuys: 0, buyingPower: 100_000 });
    expect(desk.view().orders[0]).toMatchObject({ status: "Cancelled" });
    expect(aapl(desk)?.bids).toEqual([]);
  });

  it("keeps a Partially Filled Order's Fills, and releases its hold on Available Quantity", () => {
    const desk = deskWith([ask(10, 19_010), marketable("buy", 3, 1)]);
    desk.deposit(1_000_000);
    desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 10 });
    const sell = desk.submitOrder(limitSell(8, 19_100));
    desk.advance(open + 2 * MINUTE);
    expect(desk.cancel(sell.id)).toMatchObject({
      status: "Cancelled",
      filledQuantity: 3,
      remainingQuantity: 5,
      fills: [{ at: open + MINUTE, quantity: 3, price: 19_100 }],
    });
    expect(aapl(desk)?.asks).toEqual([]);
    // 7 owned and none held, so all 7 can be sold again.
    expect(desk.submitOrder(limitSell(7, 19_100))).toMatchObject({ verdict: "Approved", status: "Open" });
  });

  it("is an error, not a Verdict, for an Order that is not waiting, and changes nothing", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(1_000_000);
    const filled = desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 2 });
    const blocked = desk.submitOrder(limitBuy(1, 1));
    const cancelled = desk.submitOrder(limitBuy(1, 18_000));
    desk.cancel(cancelled.id);
    const before = desk.view();
    expect(() => desk.cancel(filled.id)).toThrow("Order 1 can't be cancelled: it has already filled, so nothing is waiting.");
    expect(() => desk.cancel(blocked.id)).toThrow("Order 2 can't be cancelled: it was Blocked, so it never waited.");
    expect(() => desk.cancel(cancelled.id)).toThrow("Order 3 can't be cancelled: it was already cancelled.");
    expect(() => desk.cancel(99)).toThrow("There is no Order 99.");
    expect(desk.view()).toEqual(before);
  });
});

describe("Expiry at the close", () => {
  const close = at("2026-12-16T21:00:00Z"); // Wednesday 16:00 New York

  it("a waiting Order Expires at 16:00:00 on the day it was submitted, leaves the book and releases its hold", () => {
    const desk = deskWith([]);
    desk.deposit(100_000);
    desk.submitOrder(limitBuy(4, 18_000));
    desk.advance(close - 1);
    expect(desk.view().orders[0]).toMatchObject({ status: "Open" });
    desk.advance(close);
    expect(desk.view().orders[0]).toMatchObject({ status: "Expired", filledQuantity: 0, remainingQuantity: 4, fills: [] });
    expect(desk.view()).toMatchObject({ cash: 100_000, heldForWaitingBuys: 0, buyingPower: 100_000 });
    expect(aapl(desk)?.bids).toEqual([]);
  });

  it("keeps the Fills from before the close, and is not filled by Book Orders after it, even in one long advance", () => {
    // Minute 389 is 15:59; minute 391 is 09:31 the next day.
    const desk = deskWith([marketable("sell", 2, 389), marketable("sell", 3, 391)]);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(10, 18_990));
    desk.advance(at("2026-12-17T16:00:00Z"));
    expect(desk.view().orders[0]).toMatchObject({
      status: "Expired",
      filledQuantity: 2,
      remainingQuantity: 8,
      fills: [{ at: open + 389 * MINUTE, quantity: 2, price: 18_990 }],
    });
    expect(desk.view()).toMatchObject({ heldForWaitingBuys: 0, holdings: [{ symbol: "AAPL", quantity: 2 }] });
  });

  it("does not touch an Order submitted on a later day until that day's close", () => {
    const desk = deskWith([]);
    desk.deposit(100_000);
    desk.advance(at("2026-12-17T15:00:00Z")); // Thursday 10:00
    desk.submitOrder(limitBuy(1, 18_000));
    desk.advance(at("2026-12-17T20:59:59Z"));
    expect(desk.view().orders[0]).toMatchObject({ status: "Open" });
    desk.advance(at("2026-12-17T21:00:00Z"));
    expect(desk.view().orders[0]).toMatchObject({ status: "Expired" });
  });
});

describe("Saving and restoring", () => {
  /** toSaved → JSON text → restoreDesk, with the scripted source restored from what it saved. */
  function roundTrip(desk: ReturnType<typeof createDesk>) {
    const saved = JSON.parse(JSON.stringify(desk.toSaved())) as SavedDesk;
    return restoreDesk(saved, { bookOrders: scriptedBookOrders(saved.bookOrders as ScriptedBookOrder[]) });
  }

  it("toSaved holds only JSON-safe facts with a version", () => {
    const desk = deskWith([ask(5, 19_010, 0, 30)]);
    desk.deposit(100_000);
    desk.submitOrder(limitBuy(2, 18_900));
    const saved = desk.toSaved();
    expect(saved.version).toBe(DESK_SAVE_VERSION);
    expect(JSON.parse(JSON.stringify(saved))).toEqual(saved);
    expect(saved).not.toHaveProperty("cash");
    expect(saved).not.toHaveProperty("buyingPower");
  });

  it("a restored desk shows the same view: Cash, Holdings, holds, books and Order History", () => {
    const desk = deskWith([ask(5, 19_010, 0, 30), ask(5, 19_020), bid(3, 18_900, 0, 45), bid(4, 18_800)]);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(7, 19_010)); // fills 5, 2 wait at 19_010
    desk.submitOrder(limitSell(1, 19_500)); // waits, holding 1 of the 5 owned
    desk.advance(open + 10 * MINUTE);
    const restored = roundTrip(desk);
    expect(restored.view()).toEqual(desk.view());
  });

  it("carries on the same way after a restore: Fills by time priority, Book Orders leaving, expiry at the close", () => {
    const script = [
      bid(3, 18_900, 0, 45),
      ask(10, 19_100),
      bid(2, 18_950, 1), // arrives after the Trader's Order at 18_950, so waits behind it
      marketable("sell", 4, 20),
      marketable("sell", 4, 50),
      marketable("buy", 3, 60),
    ];
    const desk = deskWith(script);
    desk.deposit(1_000_000);
    desk.submitOrder(limitBuy(3, 18_950));
    desk.advance(open + 5 * MINUTE);
    const restored = roundTrip(desk);
    for (const t of [open + 30 * MINUTE, open + 55 * MINUTE, open + 61 * MINUTE]) {
      desk.advance(t);
      restored.advance(t);
      expect(restored.view()).toEqual(desk.view());
    }
    restored.submitOrder(limitSell(2, 19_000));
    desk.submitOrder(limitSell(2, 19_000));
    const nextDay = at("2026-12-17T15:00:00Z");
    desk.advance(nextDay);
    restored.advance(nextDay);
    expect(restored.view()).toEqual(desk.view());
    expect(restored.view().orders.map((o) => o.verdict === "Approved" && o.status)).toEqual(["Expired", "Filled"]);
  });

  it("carries on the same way when saved while the market is closed", () => {
    const script = [ask(10, 19_100, 0, 400), marketable("buy", 4, 390), ask(1, 19_050, 395, 5)];
    const desk = deskWith(script);
    desk.advance(at("2026-12-16T23:00:00Z"));
    const restored = roundTrip(desk);
    expect(restored.view()).toEqual(desk.view());
    const later = at("2026-12-17T14:40:00Z");
    desk.advance(later);
    restored.advance(later);
    expect(restored.view()).toEqual(desk.view());
  });

  it("with the seeded generator, a restored desk replays the same market", () => {
    const symbols = ["AAPL", "MSFT", "NVDA", "KO", "F"];
    const desk = createDesk({ startAt: open, bookOrders: createBookOrderGenerator({ seed: 11, symbols }) });
    desk.deposit(5_000_000);
    desk.advance(open + 20 * MINUTE + 17);
    const bestBid = aapl(desk)!.bestBid!;
    desk.submitOrder(limitBuy(30, bestBid));
    desk.submitOrder({ symbol: "KO", side: "buy", orderType: "market", quantity: 10 });
    const saved = JSON.parse(JSON.stringify(desk.toSaved())) as SavedDesk;
    const restored = restoreDesk(saved, { bookOrders: restoreBookOrderGenerator(saved.bookOrders as SavedBookOrderGenerator) });
    expect(restored.view()).toEqual(desk.view());
    for (const t of [open + 2 * 60 * MINUTE, at("2026-12-16T22:00:00Z"), at("2026-12-17T16:00:00Z")]) {
      desk.advance(t);
      restored.advance(t);
      expect(restored.view()).toEqual(desk.view());
    }
  });

  it("the Market Clock stands still across a save and restore: the restored desk is at the saved time", () => {
    const desk = deskWith([]);
    desk.advance(open + 42 * MINUTE);
    const restored = roundTrip(desk);
    expect(restored.view().marketClock).toBe(open + 42 * MINUTE);
  });
});
