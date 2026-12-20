import { describe, expect, it } from "vitest";
import { judgeOrder, type Order, type Snapshot } from "./judge-order.js";

// What Order Desk knows at Submitted At. AAPL last traded at $100.00.
function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    lastPrices: new Map([
      ["AAPL", 10000],
      ["MSFT", 10005],
    ]),
    buyingPower: 1_000_000,
    availableQuantity: new Map([["AAPL", 10]]),
    asks: new Map(),
    holdings: new Map([["AAPL", 10]]),
    marketOpen: true,
    ...overrides,
  };
}

function limitBuy(overrides: Partial<Order> = {}): Order {
  return { symbol: "AAPL", side: "buy", orderType: "limit", quantity: 1, limitPrice: 10000, ...overrides } as Order;
}

function brokenRules(order: Order, snap: Snapshot = snapshot()): string[] {
  const result = judgeOrder(order, snap);
  return result.verdict === "Blocked" ? result.violations.map((v) => v.rule) : [];
}

function reasons(order: Order, snap: Snapshot = snapshot()): string[] {
  const result = judgeOrder(order, snap);
  return result.verdict === "Blocked" ? result.violations.map((v) => v.reason) : [];
}

describe("Rule: known Symbol", () => {
  it("says in plain words that the Symbol is not traded here", () => {
    expect(reasons(limitBuy({ symbol: "XYZ" }))).toEqual(["XYZ is not a stock you can trade here."]);
  });

  it("blocks an Order for a Symbol not on the list", () => {
    expect(brokenRules(limitBuy({ symbol: "XYZ" }))).toEqual(["known-symbol"]);
  });

  it("approves an Order for a known Symbol", () => {
    expect(judgeOrder(limitBuy({ symbol: "AAPL" }), snapshot())).toEqual({ verdict: "Approved" });
  });

  it("treats a Symbol in the wrong case as unknown", () => {
    expect(brokenRules(limitBuy({ symbol: "aapl" }))).toEqual(["known-symbol"]);
  });
});

describe("Rule: Quantity is a whole number above 0", () => {
  it("blocks a negative Quantity", () => {
    expect(brokenRules(limitBuy({ quantity: -5 }))).toEqual(["positive-whole-quantity"]);
  });

  it("blocks a fractional Quantity", () => {
    expect(brokenRules(limitBuy({ quantity: 1.5 }))).toEqual(["positive-whole-quantity"]);
  });

  it("approves a Quantity of 1", () => {
    expect(judgeOrder(limitBuy({ quantity: 1 }), snapshot())).toEqual({ verdict: "Approved" });
  });

  it("says in plain words what was entered and what is allowed", () => {
    expect(reasons(limitBuy({ quantity: 1.5 }))).toEqual([
      "The number of shares must be a whole number above 0, but you entered 1.5.",
    ]);
  });

  it("blocks a Quantity of exactly 0", () => {
    expect(brokenRules(limitBuy({ quantity: 0 }))).toEqual(["positive-whole-quantity"]);
  });

  it("blocks an Order with no Quantity entered (blank, or not a number), in plain words", () => {
    expect(brokenRules(limitBuy({ quantity: null }))).toEqual(["positive-whole-quantity"]);
    expect(reasons(limitBuy({ quantity: null }))).toEqual(["Enter the number of shares as a whole number above 0."]);
  });

  it("does not judge Buying Power or Available Quantity without a Quantity", () => {
    expect(brokenRules(limitBuy({ quantity: null }), snapshot({ buyingPower: 0 }))).toEqual([
      "positive-whole-quantity",
    ]);
    expect(brokenRules(limitBuy({ side: "sell", quantity: null }), snapshot({ availableQuantity: new Map() }))).toEqual(
      ["positive-whole-quantity"],
    );
  });
});

describe("Rule: a Limit Order has a Limit Price in whole cents", () => {
  it("blocks a Limit Price that is not whole cents, in plain words", () => {
    expect(brokenRules(limitBuy({ limitPrice: 10000.4 }))).toEqual(["whole-cent-limit-price"]);
    expect(reasons(limitBuy({ limitPrice: 10000.4 }))).toEqual([
      "Enter the Limit Price in dollars and whole cents, for example 189.50.",
    ]);
  });

  it("blocks a Limit Order with no Limit Price entered (blank, or not a number)", () => {
    expect(reasons(limitBuy({ limitPrice: null }))).toEqual([
      "Enter the Limit Price in dollars and whole cents, for example 189.50.",
    ]);
  });

  it("does not judge the Price Band or Buying Power without a Limit Price in whole cents", () => {
    expect(brokenRules(limitBuy({ limitPrice: 1.5 }), snapshot({ buyingPower: 0 }))).toEqual([
      "whole-cent-limit-price",
    ]);
  });

  it("is not a Rule for a Market Order", () => {
    expect(judgeOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 1 }, snapshot())).toEqual({
      verdict: "Approved",
    });
  });
});

describe("Rule: Limit Price within the Price Band", () => {
  // AAPL Last Price 10000, so the Price Band is 9000 to 11000.
  it("blocks a Limit Price below the Price Band", () => {
    expect(brokenRules(limitBuy({ limitPrice: 8999 }))).toEqual(["price-band"]);
  });

  it("blocks a Limit Price above the Price Band", () => {
    expect(brokenRules(limitBuy({ limitPrice: 11001 }))).toEqual(["price-band"]);
  });

  it("approves a Limit Price inside the Price Band", () => {
    expect(judgeOrder(limitBuy({ limitPrice: 10000 }), snapshot())).toEqual({ verdict: "Approved" });
  });

  it("approves a Limit Price exactly on either edge", () => {
    expect(brokenRules(limitBuy({ limitPrice: 9000 }))).toEqual([]);
    expect(brokenRules(limitBuy({ limitPrice: 11000 }))).toEqual([]);
  });

  it("says in plain words, in dollars, which prices are allowed", () => {
    expect(reasons(limitBuy({ limitPrice: 8999 }))).toEqual([
      "Your price of $89.99 is too far from AAPL's latest trade at $100.00. Choose a price from $90.00 to $110.00.",
    ]);
  });

  it("writes large dollar amounts with thousands separators", () => {
    const snap = snapshot({ lastPrices: new Map([["AAPL", 1_000_000]]) });
    expect(reasons(limitBuy({ side: "sell", limitPrice: 1_100_001 }), snap)).toEqual([
      "Your price of $11,000.01 is too far from AAPL's latest trade at $10,000.00. Choose a price from $9,000.00 to $11,000.00.",
    ]);
  });

  it("rounds edges that fall between cents inward", () => {
    // MSFT Last Price 10005: 10% either side is 9004.5 to 11005.5, so 9005 to 11005.
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 9004 }))).toEqual(["price-band"]);
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 9005 }))).toEqual([]);
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 11005 }))).toEqual([]);
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 11006 }))).toEqual(["price-band"]);
  });

  it("does not apply to a Market Order", () => {
    const marketBuy: Order = { symbol: "AAPL", side: "buy", orderType: "market", quantity: 1 };
    expect(brokenRules(marketBuy)).toEqual([]);
  });
});

describe("Rule: a buy's Cost fits within Buying Power", () => {
  it("blocks a Limit buy whose Cost is above Buying Power", () => {
    // Cost: 2 x 10000 = 20000
    const order = limitBuy({ quantity: 2, limitPrice: 10000 });
    expect(brokenRules(order, snapshot({ buyingPower: 19999 }))).toEqual(["buying-power"]);
  });

  it("approves a Limit buy whose Cost is below Buying Power", () => {
    const order = limitBuy({ quantity: 1, limitPrice: 10000 });
    expect(judgeOrder(order, snapshot({ buyingPower: 15000 }))).toEqual({ verdict: "Approved" });
  });

  it("says in plain words, in dollars, what the buy costs and what can be spent", () => {
    const order = limitBuy({ quantity: 2, limitPrice: 10000 });
    expect(reasons(order, snapshot({ buyingPower: 19999 }))).toEqual([
      "This buy would cost $200.00, but you can spend only $199.99 right now.",
    ]);
  });

  it("approves a Limit buy whose Cost exactly equals Buying Power", () => {
    const order = limitBuy({ quantity: 2, limitPrice: 10000 });
    expect(brokenRules(order, snapshot({ buyingPower: 20000 }))).toEqual([]);
  });

  describe("a Market buy's Cost walks the Order Book, best price first", () => {
    const marketBuy = (quantity: number): Order => ({ symbol: "AAPL", side: "buy", orderType: "market", quantity });
    const asks = new Map([
      [
        "AAPL",
        [
          { price: 10000, quantity: 1 },
          { price: 10100, quantity: 5 },
        ],
      ],
    ]);

    it("blocks when the walked Cost is above Buying Power", () => {
      // 1 x 10000 + 2 x 10100 = 30200
      expect(brokenRules(marketBuy(3), snapshot({ asks, buyingPower: 30199 }))).toEqual(["buying-power"]);
    });

    it("approves when the walked Cost exactly equals Buying Power", () => {
      expect(brokenRules(marketBuy(3), snapshot({ asks, buyingPower: 30200 }))).toEqual([]);
    });

    it("counts only what the Order Book can fill", () => {
      // 6 shares on offer: 10000 + 5 x 10100 = 60500. The other 4 would Expire.
      expect(brokenRules(marketBuy(10), snapshot({ asks, buyingPower: 60500 }))).toEqual([]);
    });
  });

  it("does not apply to a sell", () => {
    const sell = limitBuy({ side: "sell", quantity: 1 });
    expect(brokenRules(sell, snapshot({ buyingPower: 0 }))).toEqual([]);
  });
});

describe("Rule: a sell fits within Available Quantity", () => {
  // 10 AAPL available.
  const limitSell = (overrides: Partial<Order> = {}): Order => limitBuy({ side: "sell", ...overrides });

  it("blocks a sell above Available Quantity", () => {
    expect(brokenRules(limitSell({ quantity: 11 }))).toEqual(["available-quantity"]);
  });

  it("approves a sell below Available Quantity", () => {
    expect(judgeOrder(limitSell({ quantity: 5 }), snapshot())).toEqual({ verdict: "Approved" });
  });

  it("approves a sell of exactly the Available Quantity", () => {
    expect(brokenRules(limitSell({ quantity: 10 }))).toEqual([]);
  });

  it("names both the Holding and the shares held in waiting sells", () => {
    const snap = snapshot({ holdings: new Map([["AAPL", 20]]), availableQuantity: new Map([["AAPL", 10]]) });
    expect(reasons(limitSell({ quantity: 11 }), snap)).toEqual([
      "You own 20 AAPL, but 10 are already in waiting sell Orders, so you can sell at most 10 more.",
    ]);
  });

  it("says plainly how many can be sold when none are in waiting sells", () => {
    expect(reasons(limitSell({ quantity: 11 }))).toEqual(["You own 10 AAPL, so you can sell at most 10."]);
  });

  it("says plainly when every share owned is already in waiting sells", () => {
    const snap = snapshot({ holdings: new Map([["AAPL", 20]]), availableQuantity: new Map([["AAPL", 0]]) });
    expect(reasons(limitSell({ quantity: 1 }), snap)).toEqual([
      "You own 20 AAPL, but all 20 are already in waiting sell Orders, so you can't sell any more.",
    ]);
  });

  it("says plainly when none of the Symbol is owned", () => {
    expect(reasons(limitSell({ symbol: "MSFT", limitPrice: 10005, quantity: 1 }))).toEqual([
      "You don't own any MSFT, so you can't sell it.",
    ]);
  });

  it("blocks a sell of a Symbol with no Holding", () => {
    expect(brokenRules(limitSell({ symbol: "MSFT", limitPrice: 10005, quantity: 1 }))).toEqual(["available-quantity"]);
  });

  it("does not apply to a buy", () => {
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 10005, quantity: 1 }))).toEqual([]);
  });
});

describe("Rule: the market is open", () => {
  it("blocks an Order submitted while the market is closed", () => {
    expect(brokenRules(limitBuy(), snapshot({ marketOpen: false }))).toEqual(["market-open"]);
  });

  it("blocks a sell or a Market Order submitted while the market is closed", () => {
    expect(brokenRules(limitBuy({ side: "sell" }), snapshot({ marketOpen: false }))).toEqual(["market-open"]);
    const marketBuy: Order = { symbol: "AAPL", side: "buy", orderType: "market", quantity: 1 };
    expect(brokenRules(marketBuy, snapshot({ marketOpen: false }))).toEqual(["market-open"]);
  });

  it("says in plain words that the market is closed and when it opens", () => {
    expect(reasons(limitBuy(), snapshot({ marketOpen: false }))).toEqual([
      "The market is closed. Orders can be placed from 9:30 a.m. to 4:00 p.m. New York time, Monday to Friday.",
    ]);
  });

  it("approves an Order submitted while the market is open", () => {
    expect(judgeOrder(limitBuy(), snapshot({ marketOpen: true }))).toEqual({ verdict: "Approved" });
  });

  it("lists other broken Rules alongside it", () => {
    expect(new Set(brokenRules(limitBuy({ quantity: 0 }), snapshot({ marketOpen: false })))).toEqual(
      new Set(["market-open", "positive-whole-quantity"]),
    );
  });
});

describe("Rules that depend on other Rules", () => {
  it("judges nothing else about an Order for an unknown Symbol", () => {
    const buy = limitBuy({ symbol: "XYZ", quantity: 2, limitPrice: 10000 });
    expect(brokenRules(buy, snapshot({ buyingPower: 100 }))).toEqual(["known-symbol"]);
    expect(brokenRules(limitBuy({ symbol: "XYZ", side: "sell", quantity: 5 }))).toEqual(["known-symbol"]);
  });

  it("does not judge Cost or Available Quantity when the Quantity is invalid", () => {
    expect(brokenRules(limitBuy({ side: "sell", quantity: 11.5 }))).toEqual(["positive-whole-quantity"]);
    expect(brokenRules(limitBuy({ quantity: 2.5 }), snapshot({ buyingPower: 100 }))).toEqual([
      "positive-whole-quantity",
    ]);
  });

  it("lists every broken Rule on an Order", () => {
    // Below the Price Band, and 2 x 8999 = 17998 is more than Buying Power.
    const order = limitBuy({ quantity: 2, limitPrice: 8999 });
    expect(new Set(brokenRules(order, snapshot({ buyingPower: 100 })))).toEqual(
      new Set(["price-band", "buying-power"]),
    );
  });
});
