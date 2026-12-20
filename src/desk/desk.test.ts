import { describe, expect, it } from "vitest";
import { createBookOrderGenerator } from "./book-order-generator.js";
import { createDesk } from "./desk.js";
import {
  at,
  open,
  noBookOrders,
  MINUTE,
  emptyBooks,
  resting,
  ask,
  bid,
  marketable,
  deskWith,
  aapl,
} from "./tests/fixtures.js";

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
      ask(10, 19_010),
      ask(5, 19_010),
      ask(1, 19_011),
      ask(2, 19_012),
      ask(3, 19_013),
      ask(4, 19_014),
      ask(9, 19_015),
      bid(7, 18_990),
      bid(1, 18_989),
      bid(2, 18_988),
      bid(3, 18_988),
      bid(4, 18_987),
      bid(5, 18_986),
      bid(6, 18_985),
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
    expect(desk.view().symbols[4]).toMatchObject({
      lastPrice: 1_000,
      bids: [{ price: 1, quantity: 3 }],
      asks: [{ price: 1, quantity: 2 }],
    });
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
      for (const level of [...s.bids, ...s.asks])
        expect(Math.abs(level.price - s.lastPrice)).toBeLessThanOrEqual(s.lastPrice / 100);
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
