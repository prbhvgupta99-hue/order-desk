import { afterOpenTime, closeOf, isMarketHours, openTimeBetween } from "../market-hours/market-hours.js";
import { judgeOrder, type Order, type Side, type Snapshot, type Violation } from "../rules/judge-order.js";
import { restingPrice, type BookOrder } from "./book-order-generator.js";
import { bestAsk, bestBid, createOrderBook, levels, removeOrder, rest, removeLeft, take, type OrderBook, type PriceLevel, type Trade } from "./order-book.js";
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

export type OrderStatus = "Open" | "Partially Filled" | "Filled" | "Cancelled" | "Expired";

/** One execution of part of an Order, at one price. */
export type Fill = { at: number; quantity: number; price: number };

/** An Order as Order History keeps it. */
export type OrderRecord = {
  /** Sequential, from 1. */
  id: number;
  submittedAt: number;
  symbol: string;
  side: Side;
  orderType: "market" | "limit";
  quantity: number;
  /** Limit Orders only. */
  limitPrice?: number;
  /** The Last Price the Order was judged against; null for an unknown Symbol. */
  lastPrice: number | null;
} & (
  | { verdict: "Blocked"; violations: Violation[] }
  | { verdict: "Approved"; status: OrderStatus; filledQuantity: number; remainingQuantity: number; fills: Fill[] }
);

/** Plain, ordered data for the page. Money is whole cents; time is UTC epoch milliseconds. */
export type DeskView = {
  marketClock: number;
  marketOpen: boolean;
  cash: number;
  heldForWaitingBuys: number;
  buyingPower: number;
  /** Every Symbol the Trader owns, in Symbol order, valued at its Last Price. */
  holdings: { symbol: string; quantity: number; value: number }[];
  holdingsTotal: number;
  /** One per Symbol, in the fixed Symbol order. */
  symbols: SymbolView[];
  /** Order History, newest first. */
  orders: OrderRecord[];
};

export type Desk = {
  /** Runs the market up to toMarketTime. The Market Clock only moves forward. */
  advance(toMarketTime: number): void;
  /** Puts money in at the desk's current Market Clock time. Throws unless cents is a whole number above 0. */
  deposit(cents: number): void;
  /** Judges the Order by the Rules at the desk's current Market Clock time and keeps it in Order History. */
  submitOrder(order: Order): OrderRecord;
  /**
   * Stops what is still waiting of an Open or Partially Filled Order, at the desk's current Market Clock time:
   * it becomes Cancelled, keeps its earlier Fills and releases its holds. Throws for any other Order.
   */
  cancel(orderId: number): OrderRecord;
  view(): DeskView;
};

/** One line in the Ledger: a Deposit or a Fill of one of the Trader's Orders. */
type LedgerEntry =
  | { kind: "deposit"; at: number; cents: number }
  | { kind: "fill"; at: number; orderId: number; symbol: string; side: Side; quantity: number; price: number };

/** An Approved Order's record, as the desk keeps and changes it. */
type ApprovedRecord = Extract<OrderRecord, { verdict: "Approved" }>;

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

  const ledger: LedgerEntry[] = [];
  const orders: OrderRecord[] = [];

  function arrive(order: ScriptedBookOrder) {
    const book = bookOf(order.symbol);
    // Departures at the same moment come before the arrival.
    removeLeft(book, order.at);
    // A marketable Book Order never waits: whatever it can't fill is dropped.
    if (order.type === "marketable") {
      recordTrades(take(book, order.side, order.quantity), null, arrivalTime(order.at));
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
  /** The Market Clock time and open time before the latest advance, to time Book Order arrivals from. */
  let from = { marketClock, openTime };
  const arrivalTime = (at: number) => afterOpenTime(from.marketClock, at - from.openTime);
  function catchUp() {
    const target = isMarketHours(marketClock) ? openTime : openTime - 1;
    if (target <= readTo) return;
    for (const order of bookOrders.readUntil(target)) arrive(order);
    for (const book of books.values()) removeLeft(book, target);
    readTo = target;
  }

  // The book at the first open: Book Orders at open time 0.
  for (const order of bookOrders.readUntil(0)) arrive(order);


  /** What the Rules see at Submitted At. */
  function snapshot(): Snapshot {
    return {
      lastPrices: new Map([...books].map(([symbol, book]) => [symbol, book.lastPrice])),
      buyingPower: cash() - heldForWaitingBuys(),
      availableQuantity: availableQuantity(),
      holdings: holdings(),
      asks: new Map([...books].map(([symbol, book]) => [symbol, book.asks.map(({ price, quantity }) => ({ price, quantity }))])),
      marketOpen: isMarketHours(marketClock),
    };
  }
  // Cash and Holdings are worked out from the Ledger, never stored (ADR 0001).
  const cash = () =>
    ledger.reduce((sum, e) => {
      if (e.kind === "deposit") return sum + e.cents;
      return sum + (e.side === "sell" ? 1 : -1) * e.quantity * e.price;
    }, 0);
  /** The Trader's Orders still waiting in a book. */
  const waitingOrders = () =>
    orders.filter((o): o is ApprovedRecord => o.verdict === "Approved" && (o.status === "Open" || o.status === "Partially Filled"));
  /** Each waiting buy holds back Remaining Quantity × Limit Price from Buying Power. */
  const heldForWaitingBuys = () =>
    waitingOrders().reduce((sum, o) => (o.side === "buy" ? sum + o.remainingQuantity * (o.limitPrice ?? 0) : sum), 0);
  /** Each Holding minus the Remaining Quantity of its waiting sells. */
  function availableQuantity(): Map<string, number> {
    const available = holdings();
    for (const o of waitingOrders()) {
      if (o.side === "sell") available.set(o.symbol, (available.get(o.symbol) ?? 0) - o.remainingQuantity);
    }
    return available;
  }
  /** Holdings above 0, in Symbol order. */
  function holdings(): Map<string, number> {
    const owned = new Map<string, number>();
    for (const e of ledger) {
      if (e.kind === "fill") owned.set(e.symbol, (owned.get(e.symbol) ?? 0) + (e.side === "buy" ? e.quantity : -e.quantity));
    }
    return new Map(SYMBOLS.map(({ symbol }) => [symbol, owned.get(symbol) ?? 0] as const).filter(([, quantity]) => quantity > 0));
  }

  /** A Fill is recorded on its Order and written to the Ledger together, so they always agree. */
  function recordFill(order: ApprovedRecord, quantity: number, price: number, at = marketClock) {
    order.fills.push({ at, quantity, price });
    order.filledQuantity += quantity;
    order.remainingQuantity -= quantity;
    order.status = order.remainingQuantity === 0 ? "Filled" : "Partially Filled";
    ledger.push({ kind: "fill", at, orderId: order.id, symbol: order.symbol, side: order.side, quantity, price });
  }

  /**
   * Records each trade as a Fill on the Trader's Orders on either side of it: the waiting side (when it is
   * the Trader's) and the taking side (when `taker` is the Trader's Order, not a Book Order).
   */
  function recordTrades(trades: readonly Trade[], taker: ApprovedRecord | null, at = marketClock) {
    for (const trade of trades) {
      if (trade.orderId !== undefined) recordFill(waitingOrder(trade.orderId), trade.quantity, trade.price, at);
      if (taker) recordFill(taker, trade.quantity, trade.price, at);
    }
  }

  /** One of the Trader's Orders waiting in a book. */
  function waitingOrder(orderId: number): ApprovedRecord {
    const order = orders[orderId - 1];
    if (order?.verdict !== "Approved") throw new Error(`Order ${orderId} is waiting in a book, but it is not an Approved Order.`);
    return order;
  }

  /** A Market Order fills at once, walking the book; whatever it can't fill Expires at once. */
  function fillMarketOrder(order: ApprovedRecord) {
    recordTrades(take(bookOf(order.symbol), order.side, order.quantity), order);
    order.status = order.remainingQuantity === 0 ? "Filled" : "Expired";
  }
  /** A Limit Order fills at once as far as it crosses the book; the rest waits at its Limit Price. */
  function placeLimitOrder(order: ApprovedRecord, limitPrice: number) {
    const book = bookOf(order.symbol);
    recordTrades(take(book, order.side, order.quantity, limitPrice), order);
    if (order.remainingQuantity > 0) {
      rest(book, order.side, { price: limitPrice, quantity: order.remainingQuantity, leavesAt: Infinity, orderId: order.id });
    }
  }
  /** Ends a waiting Order (Cancelled or Expired): it leaves its book, keeping its Fills, so its holds go. */
  function stopWaiting(order: ApprovedRecord, status: "Cancelled" | "Expired") {
    removeOrder(bookOf(order.symbol), order.id);
    order.status = status;
  }

  /** Moves the Market Clock to `to` and runs the Book Orders up to it. */
  function moveTo(to: number) {
    from = { marketClock, openTime };
    openTime += openTimeBetween(marketClock, to);
    marketClock = to;
    catchUp();
  }
  /** The earliest close at which a waiting Order Expires: 16:00:00 on the day it was submitted. */
  function nextExpiry(): number | null {
    const closes = waitingOrders().map((o) => closeOf(o.submittedAt));
    return closes.length === 0 ? null : Math.min(...closes);
  }

  return {
    advance(toMarketTime) {
      if (toMarketTime < marketClock) {
        throw new Error(
          `The Market Clock only moves forward: it is at ${new Date(marketClock).toISOString()}, so it can't go to ${new Date(toMarketTime).toISOString()}.`,
        );
      }
      // Stop at each close where Orders expire, so no Book Order from a later day can fill them.
      for (;;) {
        const close = nextExpiry();
        if (close === null || close > toMarketTime) break;
        moveTo(close);
        for (const order of waitingOrders()) if (closeOf(order.submittedAt) <= close) stopWaiting(order, "Expired");
      }
      moveTo(toMarketTime);
    },

    deposit(cents) {
      if (!Number.isInteger(cents) || cents <= 0) {
        throw new Error(`A Deposit must be a whole number of cents above 0, but it was ${cents} cents.`);
      }
      ledger.push({ kind: "deposit", at: marketClock, cents });
    },

    submitOrder(order) {
      const verdict = judgeOrder(order, snapshot());
      const record: OrderRecord = {
        id: orders.length + 1,
        submittedAt: marketClock,
        symbol: order.symbol,
        side: order.side,
        orderType: order.orderType,
        quantity: order.quantity,
        ...(order.orderType === "limit" ? { limitPrice: order.limitPrice } : {}),
        lastPrice: books.get(order.symbol)?.lastPrice ?? null,
        ...(verdict.verdict === "Blocked"
          ? { verdict: "Blocked" as const, violations: verdict.violations }
          : { verdict: "Approved" as const, status: "Open" as const, filledQuantity: 0, remainingQuantity: order.quantity, fills: [] }),
      };
      orders.push(record);
      if (record.verdict === "Approved") {
        if (order.orderType === "market") fillMarketOrder(record);
        else placeLimitOrder(record, order.limitPrice);
      }
      return copyOrder(record);
    },
    cancel(orderId) {
      const order = orders[orderId - 1];
      if (!order) throw new Error(`There is no Order ${orderId}.`);
      const why = notWaiting(order);
      if (why !== null) throw new Error(`Order ${orderId} can't be cancelled: ${why}`);
      stopWaiting(order as ApprovedRecord, "Cancelled");
      return copyOrder(order);
    },

    view() {
      const held = heldForWaitingBuys();
      const holdingsView = [...holdings()].map(([symbol, quantity]) => ({ symbol, quantity, value: quantity * bookOf(symbol).lastPrice }));
      return {
        marketClock,
        marketOpen: isMarketHours(marketClock),
        cash: cash(),
        heldForWaitingBuys: held,
        buyingPower: cash() - held,
        holdings: holdingsView,
        holdingsTotal: holdingsView.reduce((sum, h) => sum + h.value, 0),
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
        orders: orders.map(copyOrder).reverse(),
      };
    },
  };
}

/** Why an Order is not waiting, in plain words; null while it is Open or Partially Filled. */
function notWaiting(order: OrderRecord): string | null {
  if (order.verdict === "Blocked") return "it was Blocked, so it never waited.";
  switch (order.status) {
    case "Open":
    case "Partially Filled":
      return null;
    case "Filled":
      return "it has already filled, so nothing is waiting.";
    case "Cancelled":
      return "it was already cancelled.";
    case "Expired":
      return "it has already expired.";
  }
}

/** A copy, so the view never shares the desk's own records. */
function copyOrder(order: OrderRecord): OrderRecord {
  if (order.verdict === "Blocked") return { ...order, violations: order.violations.map((v) => ({ ...v })) };
  return { ...order, fills: order.fills.map((f) => ({ ...f })) };
}

/** A resting price never crosses the opposite best price, and is never below 1 cent. */
function uncrossed(side: Side, price: number, book: OrderBook): number {
  const ask = bestAsk(book);
  const bid = bestBid(book);
  if (side === "buy" && ask !== null) price = Math.min(price, ask - 1);
  if (side === "sell" && bid !== null) price = Math.max(price, bid + 1);
  return Math.max(1, price);
}
