import { describe, expect, it } from "vitest";
import {
  at,
  open,
  MINUTE,
  ask,
  bid,
  marketable,
  deskWith,
  aapl,
  limitBuy,
  limitSell,
  emptyBooks,
} from "./tests/fixtures.js";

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
    expect(desk.view()).toMatchObject({
      cash: 905_050,
      holdings: [{ symbol: "AAPL", quantity: 5, value: 5 * 18_990 }],
    });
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
    expect(first).toMatchObject({
      status: "Partially Filled",
      fills: [{ at: open + 3 * MINUTE, quantity: 2, price: 18_990 }],
    });
    expect(second).toMatchObject({ status: "Open", fills: [] });
    desk.advance(open + 4 * MINUTE);
    const [secondLater, firstLater] = desk.view().orders;
    expect(firstLater).toMatchObject({ status: "Filled", filledQuantity: 5, remainingQuantity: 0 });
    expect(secondLater).toMatchObject({
      status: "Partially Filled",
      filledQuantity: 3,
      remainingQuantity: 2,
      fills: [{ at: open + 4 * MINUTE, quantity: 3, price: 18_980 }],
    });
    expect(aapl(desk)?.bids).toEqual([{ price: 18_980, quantity: 6 }]);
  });

  it("the Trader's own Orders match each other like any other Orders", () => {
    const desk = deskWith([ask(10, 19_010)]);
    desk.deposit(1_000_000);
    desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 10 }); // −$1,901.00
    const sell = desk.submitOrder(limitSell(4, 19_100));
    const buy = desk.submitOrder(limitBuy(6, 19_200));
    // The buy pays the sell's price, since the sell was waiting first; the rest of the buy waits.
    expect(buy).toMatchObject({
      status: "Partially Filled",
      fills: [{ at: open, quantity: 4, price: 19_100 }],
      remainingQuantity: 2,
    });
    expect(desk.view().orders.find((o) => o.id === sell.id)).toMatchObject({
      status: "Filled",
      fills: [{ at: open, quantity: 4, price: 19_100 }],
    });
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
      violations: [
        { rule: "buying-power", reason: "This buy would cost $360.00, but you can spend only $280.00 right now." },
      ],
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
        {
          rule: "available-quantity",
          reason: "You own 10 AAPL, but 4 are already in waiting sell Orders, so you can sell at most 6 more.",
        },
      ],
    });
    desk.advance(open + MINUTE); // 3 of the waiting sell fill: 7 owned, 1 held
    expect(desk.view().holdings).toEqual([{ symbol: "AAPL", quantity: 7, value: 7 * 19_100 }]);
    expect(desk.submitOrder(limitSell(7, 19_100))).toMatchObject({
      verdict: "Blocked",
      violations: [
        {
          rule: "available-quantity",
          reason: "You own 7 AAPL, but 1 are already in waiting sell Orders, so you can sell at most 6 more.",
        },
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
      violations: [
        { rule: "buying-power", reason: "This buy would cost $200.00, but you can spend only $99.00 right now." },
      ],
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
