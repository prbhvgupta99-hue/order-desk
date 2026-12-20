import { describe, expect, it } from "vitest";
import { at, open, MINUTE, ask, marketable, deskWith, aapl, limitBuy, limitSell } from "./tests/fixtures.js";

describe("Cancel", () => {
  it("stops a waiting Order: it is Cancelled, leaves the book and releases its hold on Buying Power", () => {
    const desk = deskWith([]);
    desk.deposit(100_000);
    const order = desk.submitOrder(limitBuy(4, 18_000));
    expect(desk.cancel(order.id)).toMatchObject({
      id: order.id,
      status: "Cancelled",
      filledQuantity: 0,
      remainingQuantity: 4,
      fills: [],
    });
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
    expect(() => desk.cancel(filled.id)).toThrow(
      "Order 1 can't be cancelled: it has already filled, so nothing is waiting.",
    );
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
    expect(desk.view().orders[0]).toMatchObject({
      status: "Expired",
      filledQuantity: 0,
      remainingQuantity: 4,
      fills: [],
    });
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
