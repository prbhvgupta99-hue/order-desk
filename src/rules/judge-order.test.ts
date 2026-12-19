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

describe("Rule: known Symbol", () => {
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

  it("blocks a Quantity of exactly 0", () => {
    expect(brokenRules(limitBuy({ quantity: 0 }))).toEqual(["positive-whole-quantity"]);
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

  it("approves a Limit buy whose Cost exactly equals Buying Power", () => {
    const order = limitBuy({ quantity: 2, limitPrice: 10000 });
    expect(brokenRules(order, snapshot({ buyingPower: 20000 }))).toEqual([]);
  });

  describe("a Market buy's Cost walks the Order Book, best price first", () => {
    const marketBuy = (quantity: number): Order => ({ symbol: "AAPL", side: "buy", orderType: "market", quantity });
    const asks = new Map([["AAPL", [{ price: 10000, quantity: 1 }, { price: 10100, quantity: 5 }]]]);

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

  it("blocks a sell of a Symbol with no Holding", () => {
    expect(brokenRules(limitSell({ symbol: "MSFT", limitPrice: 10005, quantity: 1 }))).toEqual(["available-quantity"]);
  });

  it("does not apply to a buy", () => {
    expect(brokenRules(limitBuy({ symbol: "MSFT", limitPrice: 10005, quantity: 1 }))).toEqual([]);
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
    expect(brokenRules(limitBuy({ quantity: 2.5 }), snapshot({ buyingPower: 100 }))).toEqual(["positive-whole-quantity"]);
  });

  it("lists every broken Rule on an Order", () => {
    // Below the Price Band, and 2 x 8999 = 17998 is more than Buying Power.
    const order = limitBuy({ quantity: 2, limitPrice: 8999 });
    expect(new Set(brokenRules(order, snapshot({ buyingPower: 100 })))).toEqual(new Set(["price-band", "buying-power"]));
  });
});
