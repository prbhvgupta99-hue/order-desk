import { afterOpenTime, closeOf, isMarketHours, openTimeBetween } from "../market-hours/market-hours.js";
import { judgeOrder, type Snapshot } from "../rules/judge-order.js";
import { targetPrice } from "./book-order-generator.js";
import type { BookOrderSource, ScriptedBookOrder } from "./lib/book-order-source.js";
import {
  DESK_SAVE_VERSION,
  type ApprovedRecord,
  type Desk,
  type DeskOptions,
  type LedgerEntry,
  type OrderRecord,
  type SavedDesk,
} from "./lib/desk-types.js";
import {
  bestAsk,
  bestBid,
  createOrderBook,
  levels,
  removeDeparted,
  removeOrder,
  rest,
  restoreBook,
  saveBook,
  take,
  uncrossed,
  type OrderBook,
  type Trade,
} from "./lib/order-book.js";
import { copyOrder, depositRefusal, isWaiting, notWaiting, sharesIn } from "./lib/order-records.js";
import { SYMBOLS } from "./lib/symbols.js";

export { SYMBOLS } from "./lib/symbols.js";
export type { SavedBook, SavedResting } from "./lib/order-book.js";
export {
  scriptedBookOrders,
  type BookOrderSource,
  type PricedBookOrder,
  type ScriptedBookOrder,
} from "./lib/book-order-source.js";
export {
  DESK_SAVE_VERSION,
  type Desk,
  type DeskOptions,
  type DeskView,
  type Fill,
  type LedgerEntry,
  type OrderRecord,
  type OrderStatus,
  type SavedDesk,
  type SymbolView,
} from "./lib/desk-types.js";
export { depositRefusal, isWaiting } from "./lib/order-records.js";

export function createDesk({ startAt, bookOrders }: DeskOptions): Desk {
  const desk = buildDesk(
    {
      marketClock: startAt,
      openTime: 0,
      readTo: 0,
      arrivalsFrom: { marketClock: startAt, openTime: 0 },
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
 * The save file store has already refused a snapshot of another version (ADR 0007).
 */
export function restoreDesk(saved: SavedDesk, { bookOrders }: { bookOrders: BookOrderSource }): Desk {
  return buildDesk(
    {
      marketClock: saved.marketClock,
      openTime: saved.openTime,
      readTo: saved.readTo,
      arrivalsFrom: { ...saved.arrivalsFrom },
      books: new Map(saved.books.map(({ symbol, ...book }) => [symbol, restoreBook(book, saved.openTime)])),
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
  arrivalsFrom: { marketClock: number; openTime: number };
  books: Map<string, OrderBook>;
  orders: OrderRecord[];
  ledger: LedgerEntry[];
};

function buildDesk(state: DeskState, bookOrders: BookOrderSource): { desk: Desk; readFirstOpen(): void } {
  let { marketClock, openTime, readTo, arrivalsFrom } = state;
  const { books, orders, ledger } = state;
  const bookOf = (symbol: string) => {
    const book = books.get(symbol);
    if (!book) throw new Error(`A Book Order came for ${symbol}, which is not a known Symbol.`);
    return book;
  };

  function arrive(order: ScriptedBookOrder) {
    const book = bookOf(order.symbol);
    // Departures at the same moment come before the arrival.
    removeDeparted(book, order.at);
    // A marketable Book Order never waits: whatever it can't fill is dropped.
    if (order.type === "marketable") {
      recordTrades(take(book, order.side, order.quantity), null, arrivalTime(order.at));
      return;
    }
    const target = "price" in order ? order.price : targetPrice(order, book.lastPrice);
    rest(book, order.side, {
      price: uncrossed(book, order.side, target),
      quantity: order.quantity,
      leavesAt: order.at + order.lifetime,
    });
  }

  /**
   * Applies every Book Order event up to the current Market Clock time. An event at open time t
   * happens at the first moment of Market Hours with that much open time behind it, so one that
   * falls exactly at the close happens at the next open; that is why a closed target reads to just before.
   */
  const arrivalTime = (at: number) => afterOpenTime(arrivalsFrom.marketClock, at - arrivalsFrom.openTime);
  function catchUp() {
    const target = isMarketHours(marketClock) ? openTime : openTime - 1;
    if (target <= readTo) return;
    for (const order of bookOrders.readUntil(target)) arrive(order);
    for (const book of books.values()) removeDeparted(book, target);
    readTo = target;
  }

  /** What the Rules see at Submitted At. */
  function snapshot(): Snapshot {
    return {
      lastPrices: new Map([...books].map(([symbol, book]) => [symbol, book.lastPrice])),
      buyingPower: buyingPower(),
      availableQuantity: availableQuantity(),
      holdings: holdings(),
      asks: new Map(
        [...books].map(([symbol, book]) => [symbol, book.asks.map(({ price, quantity }) => ({ price, quantity }))]),
      ),
      marketOpen: isMarketHours(marketClock),
    };
  }
  // Cash and Holdings are worked out from the Ledger, never stored (ADR 0001).
  // A buy Fill adds shares and takes Cash; a sell Fill does the opposite.
  const cash = () => ledger.reduce((sum, e) => (e.kind === "deposit" ? sum + e.cents : sum - sharesIn(e) * e.price), 0);
  const buyingPower = () => cash() - heldForWaitingBuys();
  /** The Trader's Orders still waiting in a book. */
  const waitingOrders = () => orders.filter(isWaiting);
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
      if (e.kind === "fill") owned.set(e.symbol, (owned.get(e.symbol) ?? 0) + sharesIn(e));
    }
    return new Map(
      SYMBOLS.map(({ symbol }) => [symbol, owned.get(symbol) ?? 0] as const).filter(([, quantity]) => quantity > 0),
    );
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
    if (order?.verdict !== "Approved")
      throw new Error(`Order ${orderId} is waiting in a book, but it is not an Approved Order.`);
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
      rest(book, order.side, {
        price: limitPrice,
        quantity: order.remainingQuantity,
        leavesAt: Infinity,
        orderId: order.id,
      });
    }
  }
  /** Ends a waiting Order (Cancelled or Expired): it leaves its book, keeping its Fills, so its holds go. */
  function stopWaiting(order: ApprovedRecord, status: "Cancelled" | "Expired") {
    removeOrder(bookOf(order.symbol), order.id);
    order.status = status;
  }

  /** Moves the Market Clock to `to` and runs the Book Orders up to it. */
  function moveTo(to: number) {
    arrivalsFrom = { marketClock, openTime };
    openTime += openTimeBetween(marketClock, to);
    marketClock = to;
    catchUp();
  }
  /** The earliest close at which a waiting Order Expires: 16:00:00 on the day it was submitted. */
  function nextExpiry(): number | null {
    const closes = waitingOrders().map((o) => closeOf(o.submittedAt));
    return closes.length === 0 ? null : Math.min(...closes);
  }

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
      if (!Number.isInteger(cents) || cents <= 0) throw new Error(depositRefusal(`${cents} cents`));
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
        const record: OrderRecord = {
          ...submitted,
          quantity: order.quantity,
          ...limitPrice,
          verdict: "Blocked",
          violations: verdict.violations,
        };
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
      stopWaiting(order as ApprovedRecord, "Cancelled"); // notWaiting returned null, so it is waiting
      return copyOrder(order);
    },

    view() {
      const holdingsView = [...holdings()].map(([symbol, quantity]) => ({
        symbol,
        quantity,
        value: quantity * bookOf(symbol).lastPrice,
      }));
      return {
        marketClock,
        marketOpen: isMarketHours(marketClock),
        cash: cash(),
        heldForWaitingBuys: heldForWaitingBuys(),
        buyingPower: buyingPower(),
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
        arrivalsFrom: { ...arrivalsFrom },
        bookOrders: bookOrders.toSaved(),
        books: [...books].map(([symbol, book]) => ({ symbol, ...saveBook(book, openTime) })),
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
