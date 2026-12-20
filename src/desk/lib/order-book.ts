/**
 * One Symbol's Order Book, private to the desk (ADR 0006): no tests of its own, it is
 * tested through the desk. Prices are whole cents; times are open time.
 */
import type { Side } from "../../rules/judge-order.js";

/**
 * Something waiting in the book: a Book Order, or the waiting part of one of the Trader's Orders
 * (with its `orderId`). Book Orders leave at `leavesAt` (open time); the Trader's Orders wait with no end here.
 */
export type Resting = { price: number; quantity: number; leavesAt: number; orderId?: number };

export type PriceLevel = { price: number; quantity: number };

export type OrderBook = {
  lastPrice: number;
  /** Best first: highest price first, then whoever waited longer. */
  bids: Resting[];
  /** Best first: lowest price first, then whoever waited longer. */
  asks: Resting[];
};

export function createOrderBook(startPrice: number): OrderBook {
  return { lastPrice: startPrice, bids: [], asks: [] };
}

export const bestBid = (book: OrderBook): number | null => book.bids[0]?.price ?? null;
export const bestAsk = (book: OrderBook): number | null => book.asks[0]?.price ?? null;

/** The list an Order on `side` waits in, and the list it takes from. */
const ownList = (book: OrderBook, side: Side) => (side === "buy" ? book.bids : book.asks);
const oppositeList = (book: OrderBook, side: Side) => (side === "buy" ? book.asks : book.bids);
/** Whether `price` is at least as good as `than` for an Order on `side`: higher for a buy, lower for a sell. */
const atLeastAsGood = (side: Side, price: number, than: number) => (side === "buy" ? price >= than : price <= than);

/** Puts an entry on its side behind everything at a better or equal price, so time priority holds. */
export function rest(book: OrderBook, side: Side, entry: Resting): void {
  const list = ownList(book, side);
  let i = 0;
  while (i < list.length && atLeastAsGood(side, list[i]!.price, entry.price)) i++;
  list.splice(i, 0, entry);
}

/** A resting price moved back one cent behind the opposite best price if it would cross it, and never below 1 cent. */
export function uncrossed(book: OrderBook, side: Side, price: number): number {
  const opposite = oppositeList(book, side)[0]?.price;
  if (opposite !== undefined && atLeastAsGood(side, price, opposite))
    price = side === "buy" ? opposite - 1 : opposite + 1;
  return Math.max(1, price);
}

/** A trade between two sides of the book, at the price of the side that was waiting; `orderId` when that side was the Trader's. */
export type Trade = { price: number; quantity: number; orderId?: number };

/**
 * Takes up to `quantity` from the side opposite `side` at once, best price first, then whoever
 * waited longer, never past `limitPrice` when one is given. Each trade is at the waiting side's
 * price and moves the Last Price. Returns the trades; whatever could not be filled is left to the caller.
 */
export function take(book: OrderBook, side: Side, quantity: number, limitPrice?: number): Trade[] {
  const list = oppositeList(book, side);
  const trades: Trade[] = [];
  let remaining = quantity;
  const crosses = (price: number) => limitPrice === undefined || atLeastAsGood(side, limitPrice, price);
  while (remaining > 0 && list.length > 0 && crosses(list[0]!.price)) {
    const best = list[0]!;
    const traded = Math.min(remaining, best.quantity);
    trades.push({
      price: best.price,
      quantity: traded,
      ...(best.orderId === undefined ? {} : { orderId: best.orderId }),
    });
    book.lastPrice = best.price;
    best.quantity -= traded;
    remaining -= traded;
    if (best.quantity === 0) list.shift();
  }
  return trades;
}

/** Removes every Book Order whose lifetime has run out by `openTime`: they leave without filling. */
export function removeDeparted(book: OrderBook, openTime: number): void {
  book.bids = book.bids.filter((e) => e.leavesAt > openTime);
  book.asks = book.asks.filter((e) => e.leavesAt > openTime);
}

/** Takes the Trader's Order `orderId` out of the book, if it is waiting there. */
export function removeOrder(book: OrderBook, orderId: number): void {
  book.bids = book.bids.filter((e) => e.orderId !== orderId);
  book.asks = book.asks.filter((e) => e.orderId !== orderId);
}

/** Up to `count` price levels, best first, each with the total Quantity at that price. */
export function levels(list: readonly Resting[], count: number): PriceLevel[] {
  const out: PriceLevel[] = [];
  for (const entry of list) {
    const last = out[out.length - 1];
    if (last?.price === entry.price) last.quantity += entry.quantity;
    else if (out.length === count) break;
    else out.push({ price: entry.price, quantity: entry.quantity });
  }
  return out;
}

/** Something waiting in a saved book, in book order: a Book Order with what is left of its lifetime, or a Trader's Order. */
export type SavedResting =
  { price: number; quantity: number; remainingLifetime: number } | { price: number; quantity: number; orderId: number };

/** A book as plain JSON-safe facts (ADR 0007); Best Bid and Best Ask are worked out again on restore. */
export type SavedBook = { lastPrice: number; bids: SavedResting[]; asks: SavedResting[] };

/** The book's facts at open time `openTime`, which remaining lifetimes count from. */
export function saveBook(book: OrderBook, openTime: number): SavedBook {
  const saveList = (list: readonly Resting[]): SavedResting[] =>
    list.map((e) =>
      e.orderId === undefined
        ? { price: e.price, quantity: e.quantity, remainingLifetime: e.leavesAt - openTime }
        : { price: e.price, quantity: e.quantity, orderId: e.orderId },
    );
  return { lastPrice: book.lastPrice, bids: saveList(book.bids), asks: saveList(book.asks) };
}

/** Rebuilds a book saved by saveBook, at the same open time. */
export function restoreBook(saved: SavedBook, openTime: number): OrderBook {
  const restoreList = (list: readonly SavedResting[]): Resting[] =>
    list.map((e) =>
      "orderId" in e
        ? { price: e.price, quantity: e.quantity, leavesAt: Infinity, orderId: e.orderId }
        : { price: e.price, quantity: e.quantity, leavesAt: openTime + e.remainingLifetime },
    );
  return { lastPrice: saved.lastPrice, bids: restoreList(saved.bids), asks: restoreList(saved.asks) };
}
