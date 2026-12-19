import { afterOpenTime, closeOf, isMarketHours, openTimeBetween } from "../market-hours/market-hours.js";
import { judgeOrder, type Order, type Side, type Snapshot, type Violation } from "../rules/judge-order.js";
import { restingPrice, type BookOrder } from "./book-order-generator.js";
import { bestAsk, bestBid, createOrderBook, levels, removeOrder, rest, removeLeft, take, type OrderBook, type PriceLevel, type Resting, type Trade } from "./order-book.js";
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
  /** The source's own state as plain JSON-safe data, saved inside the desk's snapshot. */
  toSaved(): unknown;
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
    toSaved: () => structuredClone(queue),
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
  /** The Last Price the Order was judged against; null for an unknown Symbol. */
  lastPrice: number | null;
} & (
  | {
      verdict: "Blocked";
      /** As submitted: null when none was entered. */
      quantity: number | null;
      /** Limit Orders only, as submitted: null when none was entered. */
      limitPrice?: number | null;
      violations: Violation[];
    }
  | {
      verdict: "Approved";
      quantity: number;
      /** Limit Orders only. */
      limitPrice?: number;
      status: OrderStatus;
      filledQuantity: number;
      remainingQuantity: number;
      fills: Fill[];
    }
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
  /** Plain, JSON-safe facts only (ADR 0007); everything worked out from them is worked out again on restore. */
  toSaved(): SavedDesk;
};

/** Bumped whenever SavedDesk changes shape. A snapshot of another version is refused (no migrations). */
export const DESK_SAVE_VERSION = 1;

/** Something waiting in a saved book, in book order: a Book Order with what is left of its lifetime, or a Trader's Order. */
export type SavedResting =
  | { price: number; quantity: number; remainingLifetime: number }
  | { price: number; quantity: number; orderId: number };

/** The desk's whole state as facts (ADR 0007): no Cash, Holdings, Buying Power, Available Quantity, Best Bid or Best Ask. */
export type SavedDesk = {
  version: number;
  marketClock: number;
  /** Open time at marketClock, and how far Book Orders have been read (open time). */
  openTime: number;
  readTo: number;
  /** The Market Clock and open time before the latest advance, that Book Order arrivals are timed from. */
  from: { marketClock: number; openTime: number };
  /** The Book Order source's own state (for the generator: the seed, random state and each Symbol's Crowd Mood). */
  bookOrders: unknown;
  /** One per Symbol, in Symbol order, best first on each side. */
  books: { symbol: string; lastPrice: number; bids: SavedResting[]; asks: SavedResting[] }[];
  /** Order History, oldest first. */
  orders: OrderRecord[];
  ledger: LedgerEntry[];
};

/** One line in the Ledger: a Deposit or a Fill of one of the Trader's Orders. */
export type LedgerEntry =
  | { kind: "deposit"; at: number; cents: number }
  | { kind: "fill"; at: number; orderId: number; symbol: string; side: Side; quantity: number; price: number };

/** An Approved Order's record, as the desk keeps and changes it. */
type ApprovedRecord = Extract<OrderRecord, { verdict: "Approved" }>;

export function createDesk({ startAt, bookOrders }: DeskOptions): Desk {
  const desk = buildDesk(
    {
      marketClock: startAt,
      openTime: 0,
      readTo: 0,
      from: { marketClock: startAt, openTime: 0 },
      books: new Map(SYMBOLS.map((s) => [s.symbol, createOrderBook(s.startPrice)])),
      orders: [],
      ledger: [],
    },
    bookOrders,
  );
  // The book at the first open: Book Orders at open time 0.
  desk.readFirstOpen();
  return desk.desk;
}

/**
 * Rebuilds a desk from its saved facts. `bookOrders` must be the source restored from `saved.bookOrders`.
 * Throws for a snapshot of another version.
 */
export function restoreDesk(saved: SavedDesk, { bookOrders }: { bookOrders: BookOrderSource }): Desk {
  if (saved.version !== DESK_SAVE_VERSION) {
    throw new Error(`This snapshot is version ${saved.version}, but Order Desk reads only version ${DESK_SAVE_VERSION}.`);
  }
  const restoreSide = (list: readonly SavedResting[]): Resting[] =>
    list.map((e) =>
      "orderId" in e
        ? { price: e.price, quantity: e.quantity, leavesAt: Infinity, orderId: e.orderId }
        : { price: e.price, quantity: e.quantity, leavesAt: saved.openTime + e.remainingLifetime },
    );
  const books = new Map<string, OrderBook>(
    saved.books.map((b) => [b.symbol, { lastPrice: b.lastPrice, bids: restoreSide(b.bids), asks: restoreSide(b.asks) }]),
  );
  return buildDesk(
    {
      marketClock: saved.marketClock,
      openTime: saved.openTime,
      readTo: saved.readTo,
      from: { ...saved.from },
      books,
      orders: structuredClone(saved.orders),
      ledger: structuredClone(saved.ledger),
    },
    bookOrders,
  ).desk;
}

/** Everything the desk holds; the rest is worked out from it. */
type DeskState = {
  marketClock: number;
  openTime: number;
  readTo: number;
  from: { marketClock: number; openTime: number };
  books: Map<string, OrderBook>;
  orders: OrderRecord[];
  ledger: LedgerEntry[];
};

function buildDesk(state: DeskState, bookOrders: BookOrderSource): { desk: Desk; readFirstOpen(): void } {
  let { marketClock, openTime, readTo, from } = state;
  const { books, orders, ledger } = state;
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
  const arrivalTime = (at: number) => afterOpenTime(from.marketClock, at - from.openTime);
  function catchUp() {
    const target = isMarketHours(marketClock) ? openTime : openTime - 1;
    if (target <= readTo) return;
    for (const order of bookOrders.readUntil(target)) arrive(order);
    for (const book of books.values()) removeLeft(book, target);
    readTo = target;
  }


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

  const savedSide = (list: readonly Resting[]): SavedResting[] =>
    list.map((e) =>
      e.orderId === undefined
        ? { price: e.price, quantity: e.quantity, remainingLifetime: e.leavesAt - openTime }
        : { price: e.price, quantity: e.quantity, orderId: e.orderId },
    );

  const desk: Desk = {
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
      const submitted = {
        id: orders.length + 1,
        submittedAt: marketClock,
        symbol: order.symbol,
        side: order.side,
        orderType: order.orderType,
        lastPrice: books.get(order.symbol)?.lastPrice ?? null,
      };
      if (verdict.verdict === "Blocked") {
        const limitPrice = order.orderType === "limit" ? { limitPrice: order.limitPrice } : {};
        const record: OrderRecord = { ...submitted, quantity: order.quantity, ...limitPrice, verdict: "Blocked", violations: verdict.violations };
        orders.push(record);
        return copyOrder(record);
      }
      // Approved, so the Rules have checked the Quantity is a whole number above 0 and any Limit Price is in whole cents.
      const quantity = order.quantity!;
      const limitPrice = order.orderType === "limit" ? order.limitPrice! : null;
      const record: ApprovedRecord = {
        ...submitted,
        quantity,
        ...(limitPrice === null ? {} : { limitPrice }),
        verdict: "Approved",
        status: "Open",
        filledQuantity: 0,
        remainingQuantity: quantity,
        fills: [],
      };
      orders.push(record);
      if (limitPrice === null) fillMarketOrder(record);
      else placeLimitOrder(record, limitPrice);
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

    toSaved() {
      return {
        version: DESK_SAVE_VERSION,
        marketClock,
        openTime,
        readTo,
        from: { ...from },
        bookOrders: bookOrders.toSaved(),
        books: [...books].map(([symbol, book]) => ({ symbol, lastPrice: book.lastPrice, bids: savedSide(book.bids), asks: savedSide(book.asks) })),
        orders: orders.map(copyOrder),
        ledger: ledger.map((e) => ({ ...e })),
      };
    },
  };

  return {
    desk,
    readFirstOpen() {
      for (const order of bookOrders.readUntil(0)) arrive(order);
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
