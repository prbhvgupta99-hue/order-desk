import { describe, expect, it } from "vitest";
import { createBookOrderGenerator } from "./book-order-generator.js";
import { createDesk, SYMBOLS } from "./desk.js";
import { openDesk, SavedDeskError } from "./open-desk.js";

const MINUTE = 60_000;
const open = Date.parse("2026-12-16T14:30:00Z");

/** A desk with a Deposit, a Filled Market Order, a waiting Limit Order (Order 2) and a Blocked Order, as JSON would bring it back. */
function busySnapshot() {
  const { desk } = openDesk(null, { seed: 7, startAt: open });
  desk.deposit(1_000_000);
  desk.advance(open + 5 * MINUTE);
  desk.submitOrder({ symbol: "AAPL", side: "buy", orderType: "market", quantity: 3 });
  const lastPrice = desk.view().symbols[0]!.lastPrice;
  desk.submitOrder({
    symbol: "AAPL",
    side: "buy",
    orderType: "limit",
    quantity: 2,
    limitPrice: Math.ceil(lastPrice * 0.91),
  });
  desk.submitOrder({ symbol: "ZZZ", side: "sell", orderType: "market", quantity: 1 });
  desk.advance(open + 20 * MINUTE);
  expect(desk.view().orders.map((o) => (o.verdict === "Approved" ? o.status : o.verdict))).toEqual([
    "Blocked",
    "Open",
    "Filled",
  ]);
  return { desk, saved: JSON.parse(JSON.stringify(desk.toSaved())) };
}

describe("openDesk", () => {
  it("with no save file, makes a new desk at startAt with Book Orders from the seed", () => {
    const opened = openDesk(null, { seed: 42, startAt: open });
    const expected = createDesk({
      startAt: open,
      bookOrders: createBookOrderGenerator({ seed: 42, symbols: SYMBOLS.map((s) => s.symbol) }),
    });
    expect(opened).toMatchObject({ seed: 42, isNew: true });
    expect(opened.desk.view()).toEqual(expected.view());
  });

  it("restores a saved desk with its own seed, ignoring the seed and startAt passed in, and it carries on the same market", () => {
    const { desk, saved } = busySnapshot();
    const opened = openDesk(saved, { seed: 99, startAt: 0 });
    expect(opened).toMatchObject({ seed: 7, isNew: false });
    expect(opened.desk.view()).toEqual(desk.view());
    for (const t of [open + 30 * MINUTE, open + 7 * 60 * MINUTE]) {
      desk.advance(t);
      opened.desk.advance(t);
      expect(opened.desk.view()).toEqual(desk.view());
    }
  });

  type Snapshot = any;
  const waitingEntry = (s: Snapshot) => s.books[0].bids.findIndex((e: Snapshot) => e.orderId === 2);
  const firstFill = (s: Snapshot) => s.ledger.findIndex((e: Snapshot) => e.kind === "fill");

  it("refuses a snapshot that is not an object", () => {
    expect(() => openDesk([], { seed: 1, startAt: open })).toThrow(
      new SavedDeskError("The snapshot must be an object, but it is []."),
    );
  });

  // Each change edits the snapshot in place.
  it.each<[string, (s: Snapshot) => unknown, string | RegExp]>([
    ["is another version", (s) => (s.version = 1), "version must be 2, but it is 1."],
    ["has no Market Clock", (s) => delete s.marketClock, "marketClock must be a whole number, but it is missing."],
    [
      "has read Book Orders past its open time",
      (s) => (s.readTo = s.openTime + 1),
      /^readTo must be a whole number from 0 to \d+/,
    ],
    ["has the books out of Symbol order", (s) => s.books.reverse(), 'books[0].symbol must be "AAPL", but it is "F".'],
    ["has a book missing", (s) => s.books.pop(), "books must hold one book per Symbol (5), but it holds 4."],
    [
      "has bids that are not best first",
      (s) => s.books[1].bids.reverse(),
      "books[1].bids must be best first: highest price first.",
    ],
    [
      "has a crossed book",
      (s) => (s.books[1].bids[0].price = s.books[1].asks[0].price),
      /^books\[1\]\.bids must be best first|^books\[1\] is crossed/,
    ],
    [
      "has a resting price that is not whole cents",
      (s) => (s.books[2].asks[0].price = 100.5),
      "books[2].asks[0].price must be a whole number of at least 1, but it is 100.5.",
    ],
    ["has Order ids out of sequence", (s) => (s.orders[1].id = 5), "orders[1].id must be 2, but it is 5."],
    [
      "has an Order whose quantities don't add up",
      (s) => (s.orders[0].filledQuantity += 1),
      /^orders\[0\]: filledQuantity and remainingQuantity must add up/,
    ],
    ["has an Order whose Fills don't add up", (s) => s.orders[0].fills.pop(), /^orders\[0\]: its fills must add up/],
    [
      "has a Status that doesn't fit the quantities",
      (s) => (s.orders[1].status = "Filled"),
      "orders[1]: a limit Order with 0 filled and 2 remaining can't be Filled.",
    ],
    [
      "has a Market Order with a Limit Price",
      (s) => (s.orders[0].limitPrice = 19_000),
      "orders[0] is a Market Order, so it can't have a limitPrice.",
    ],
    [
      "has a waiting Order missing from its book",
      (s) => s.books[0].bids.splice(waitingEntry(s), 1),
      "Order 2 is waiting, but it is not in its book.",
    ],
    [
      "has a book entry for an Order that is not waiting",
      (s) => (s.books[0].bids[waitingEntry(s)].orderId = 1),
      /^books\[0\]\.bids\[\d+\] is Order 1, but that is not a waiting buy Order/,
    ],
    [
      "has a ledger Fill for a Blocked Order",
      (s) => (s.ledger[firstFill(s)].orderId = 3),
      /is a Fill of Order 3, which is not an Approved Order/,
    ],
    [
      "has a ledger that disagrees with an Order's Fills",
      (s) => (s.ledger[firstFill(s)].quantity += 1),
      /^The ledger has \d+ shares filled for Order 1, but the Order says 3\.$/,
    ],
    [
      "has a Deposit that is not a number",
      (s) => (s.ledger[0].cents = "100"),
      'ledger[0].cents must be a whole number of at least 1, but it is "100".',
    ],
    [
      "has a generator that read to another time than the desk",
      (s) => (s.bookOrders.readTo += 1),
      /^bookOrders\.readTo must be \d+, but it is \d+\.$/,
    ],
    [
      "has a generator stream with nothing queued",
      (s) => (s.bookOrders.symbols[0].queue = []),
      "bookOrders.symbols[0].queue must hold the next arrival, but it is empty.",
    ],
    [
      "has a queued Book Order already read",
      (s) => (s.bookOrders.symbols[0].queue[0].at = s.readTo),
      /^bookOrders\.symbols\[0\]\.queue\[0\] must arrive after what has been read/,
    ],
  ])("refuses a snapshot that %s, saying what is wrong", (_, change, message) => {
    const { saved } = busySnapshot();
    change(saved);
    let thrown: unknown;
    try {
      openDesk(saved, { seed: 1, startAt: open });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SavedDeskError);
    if (typeof message === "string") expect((thrown as Error).message).toBe(message);
    else expect((thrown as Error).message).toMatch(message);
  });
});
