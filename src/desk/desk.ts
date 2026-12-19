import { isMarketHours, openTimeBetween } from "../market-hours/market-hours.js";
import type { Side } from "../rules/judge-order.js";
import { restingPrice, type BookOrder } from "./book-order-generator.js";
import { bestAsk, bestBid, createOrderBook, levels, rest, removeLeft, take, type OrderBook, type PriceLevel } from "./order-book.js";
import { SYMBOLS } from "./symbols.js";

export { SYMBOLS } from "./symbols.js";

/** A resting Book Order at an exact price, for scripted sources in tests ("10 shares asked at $100.00 at 09:31"). */
export type PricedBookOrder = {
  symbol: string;
  /** Arrival, in open time (milliseconds of Market Hours since the desk's startAt). */
  at: number;
  side: Side;
  quantity: number;
  type: "resting";
  /** Whole cents. Moved back if it would cross the opposite best price. */
  price: number;
  /** How long it waits, in milliseconds of open time. */
  lifetime: number;
};

/** Anything a Book Order source can hand the desk: the generator's Book Orders, or exact-price ones. */
export type ScriptedBookOrder = BookOrder | PricedBookOrder;

/**
 * Where Book Orders come from (ADR 0006): the seeded generator in the server, a scripted list in tests.
 * It counts open time from the desk's startAt (0); Book Orders at 0 make the book at the first open.
 */
export type BookOrderSource = {
  /** Every Book Order after the last read, up to and including `openTime`, in arrival order. */
  readUntil(openTime: number): readonly ScriptedBookOrder[];
};

/** A Book Order source that hands out a fixed list (sorted by arrival, ties kept in list order). */
export function scriptedBookOrders(list: readonly ScriptedBookOrder[]): BookOrderSource {
  const queue = [...list].sort((a, b) => a.at - b.at);
  return {
    readUntil(openTime) {
      let n = 0;
      while (n < queue.length && queue[n]!.at <= openTime) n++;
      return queue.splice(0, n);
    },
  };
}

/** One Symbol's Order Book as the page shows it. */
export type SymbolView = {
  symbol: string;
  name: string;
  lastPrice: number;
  bestBid: number | null;
  bestAsk: number | null;
  /** Best first, at most five. */
  bids: PriceLevel[];
  /** Best first, at most five. */
  asks: PriceLevel[];
};

export type DeskOptions = { startAt: number; bookOrders: BookOrderSource };

/** Plain, ordered data for the page. Money is whole cents; time is UTC epoch milliseconds. */
export type DeskView = {
  marketClock: number;
  marketOpen: boolean;
  cash: number;
  heldForWaitingBuys: number;
  buyingPower: number;
  /** One per Symbol, in the fixed Symbol order. */
  symbols: SymbolView[];
};

export type Desk = {
  /** Runs the market up to toMarketTime. The Market Clock only moves forward. */
  advance(toMarketTime: number): void;
  /** Puts money in at the desk's current Market Clock time. Throws unless cents is a whole number above 0. */
  deposit(cents: number): void;
  view(): DeskView;
};

/** One line in the Ledger. Fills join Deposits in a later ticket. */
type LedgerEntry = { kind: "deposit"; at: number; cents: number };

export function createDesk({ startAt, bookOrders }: DeskOptions): Desk {
  let marketClock = startAt;
  /** Open time at marketClock: milliseconds of Market Hours since startAt. */
  let openTime = 0;
  const books = new Map<string, OrderBook>(SYMBOLS.map((s) => [s.symbol, createOrderBook(s.startPrice)]));
  const bookOf = (symbol: string) => {
    const book = books.get(symbol);
    if (!book) throw new Error(`A Book Order came for ${symbol}, which is not a known Symbol.`);
    return book;
  };

  function arrive(order: ScriptedBookOrder) {
    const book = bookOf(order.symbol);
    // Departures at the same moment come before the arrival.
    removeLeft(book, order.at);
    // A marketable Book Order never waits: whatever it can't fill is dropped.
    if (order.type === "marketable") {
      take(book, order.side, order.quantity);
      return;
    }
    const price = "price" in order ? uncrossed(order.side, order.price, book) : restingPrice(order, { lastPrice: book.lastPrice, bestBid: bestBid(book), bestAsk: bestAsk(book) });
    rest(book, order.side, { price, quantity: order.quantity, leavesAt: order.at + order.lifetime });
  }

  /**
   * Applies every Book Order event up to the current Market Clock time. An event at open time t
   * happens at the first moment of Market Hours with that much open time behind it, so one that
   * falls exactly at the close happens at the next open; that is why a closed target reads to just before.
   */
  let readTo = 0;
  function catchUp() {
    const target = isMarketHours(marketClock) ? openTime : openTime - 1;
    if (target <= readTo) return;
    for (const order of bookOrders.readUntil(target)) arrive(order);
    for (const book of books.values()) removeLeft(book, target);
    readTo = target;
  }

  // The book at the first open: Book Orders at open time 0.
  for (const order of bookOrders.readUntil(0)) arrive(order);

  const ledger: LedgerEntry[] = [];
  // Cash is worked out from the Ledger, never stored (ADR 0001).
  const cash = () => ledger.reduce((sum, entry) => sum + entry.cents, 0);
  return {
    advance(toMarketTime) {
      if (toMarketTime < marketClock) {
        throw new Error(
          `The Market Clock only moves forward: it is at ${new Date(marketClock).toISOString()}, so it can't go to ${new Date(toMarketTime).toISOString()}.`,
        );
      }
      openTime += openTimeBetween(marketClock, toMarketTime);
      marketClock = toMarketTime;
      catchUp();
    },

    deposit(cents) {
      if (!Number.isInteger(cents) || cents <= 0) {
        throw new Error(`A Deposit must be a whole number of cents above 0, but it was ${cents} cents.`);
      }
      ledger.push({ kind: "deposit", at: marketClock, cents });
    },
    view() {
      const heldForWaitingBuys = 0;
      return {
        marketClock,
        marketOpen: isMarketHours(marketClock),
        cash: cash(),
        heldForWaitingBuys,
        buyingPower: cash() - heldForWaitingBuys,
        symbols: SYMBOLS.map(({ symbol, name }) => {
          const book = bookOf(symbol);
          return {
            symbol,
            name,
            lastPrice: book.lastPrice,
            bestBid: bestBid(book),
            bestAsk: bestAsk(book),
            bids: levels(book.bids, 5),
            asks: levels(book.asks, 5),
          };
        }),
      };
    },
  };
}

/** A resting price never crosses the opposite best price, and is never below 1 cent. */
function uncrossed(side: Side, price: number, book: OrderBook): number {
  const ask = bestAsk(book);
  const bid = bestBid(book);
  if (side === "buy" && ask !== null) price = Math.min(price, ask - 1);
  if (side === "sell" && bid !== null) price = Math.max(price, bid + 1);
  return Math.max(1, price);
}
