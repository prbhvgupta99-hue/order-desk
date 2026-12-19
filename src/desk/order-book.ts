/**
 * One Symbol's Order Book, private to the desk (ADR 0006): no tests of its own, it is
 * tested through the desk. Prices are whole cents; times are open time.
 */
import type { Side } from "../rules/judge-order.js";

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

/** Puts an entry on its side behind everything at a better or equal price, so time priority holds. */
export function rest(book: OrderBook, side: Side, entry: Resting): void {
  const list = side === "buy" ? book.bids : book.asks;
  const better = side === "buy" ? (p: number) => p >= entry.price : (p: number) => p <= entry.price;
  let i = 0;
  while (i < list.length && better(list[i]!.price)) i++;
  list.splice(i, 0, entry);
}

/** A trade between two sides of the book, at the price of the side that was waiting; `orderId` when that side was the Trader's. */
export type Trade = { price: number; quantity: number; orderId?: number };

/**
 * Takes up to `quantity` from the side opposite `side` at once, best price first, then whoever
 * waited longer, never past `limitPrice` when one is given. Each trade is at the waiting side's
 * price and moves the Last Price. Returns the trades; whatever could not be filled is left to the caller.
 */
export function take(book: OrderBook, side: Side, quantity: number, limitPrice?: number): Trade[] {
  const list = side === "buy" ? book.asks : book.bids;
  const trades: Trade[] = [];
  let left = quantity;
  const crosses = (price: number) => limitPrice === undefined || (side === "buy" ? price <= limitPrice : price >= limitPrice);
  while (left > 0 && list.length > 0 && crosses(list[0]!.price)) {
    const best = list[0]!;
    const traded = Math.min(left, best.quantity);
    trades.push({ price: best.price, quantity: traded, ...(best.orderId === undefined ? {} : { orderId: best.orderId }) });
    book.lastPrice = best.price;
    best.quantity -= traded;
    left -= traded;
    if (best.quantity === 0) list.shift();
  }
  return trades;
}

/** Removes every entry whose lifetime has run out by `openTime`. */
export function removeLeft(book: OrderBook, openTime: number): void {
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
