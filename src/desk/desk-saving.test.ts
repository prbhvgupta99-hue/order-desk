import { describe, expect, it } from "vitest";
import {
  createBookOrderGenerator,
  restoreBookOrderGenerator,
  type SavedBookOrderGenerator,
} from "./book-order-generator.js";
import {
  createDesk,
  DESK_SAVE_VERSION,
  restoreDesk,
  scriptedBookOrders,
  type SavedDesk,
  type ScriptedBookOrder,
} from "./desk.js";
import { at, open, MINUTE, ask, bid, marketable, deskWith, aapl, limitBuy, limitSell } from "./tests/fixtures.js";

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
    const restored = restoreDesk(saved, {
      bookOrders: restoreBookOrderGenerator(saved.bookOrders as SavedBookOrderGenerator),
    });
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
