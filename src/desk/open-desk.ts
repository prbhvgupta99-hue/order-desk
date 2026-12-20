/**
 * Opening the desk at start-up: a new one, or the one in the save file (ADR 0007).
 * The save file is outside input, so every field is checked here before the desk trusts it:
 * present, the right type, and consistent with the other fields.
 */
import {
  createBookOrderGenerator,
  restoreBookOrderGenerator,
  type BookOrder,
  type SavedBookOrderGenerator,
} from "./book-order-generator.js";
import {
  createDesk,
  DESK_SAVE_VERSION,
  isWaiting,
  restoreDesk,
  SYMBOLS,
  type Desk,
  type Fill,
  type LedgerEntry,
  type OrderRecord,
  type SavedDesk,
  type SavedResting,
} from "./desk.js";

export type OpenedDesk = {
  desk: Desk;
  /** The seed behind every Book Order: the one passed in for a new desk, the saved one otherwise. */
  seed: number;
  /** True when there was no save file, so a new desk was made. */
  isNew: boolean;
};

/** Why a save file holds no desk that can be restored. The message names the field and what is wrong with it. */
export class SavedDeskError extends Error {}

/**
 * A new desk when `saved` is null, starting at `startAt` with Book Orders from `seed`.
 * Otherwise the saved desk, after checking every field; `seed` and `startAt` are then not used.
 * Throws a SavedDeskError for a snapshot that is not a desk this version can restore.
 */
export function openDesk(saved: unknown, { seed, startAt }: { seed: number; startAt: number }): OpenedDesk {
  if (saved === null) {
    const bookOrders = createBookOrderGenerator({ seed, symbols: SYMBOLS.map((s) => s.symbol) });
    return { desk: createDesk({ startAt, bookOrders }), seed, isNew: true };
  }
  const desk = checkSavedDesk(saved);
  const bookOrders = desk.bookOrders as SavedBookOrderGenerator;
  return {
    desk: restoreDesk(desk, { bookOrders: restoreBookOrderGenerator(bookOrders) }),
    seed: bookOrders.seed,
    isNew: false,
  };
}

// --- Checks ---

const SIDES = ["buy", "sell"] as const;
const STATUSES = ["Open", "Partially Filled", "Filled", "Cancelled", "Expired"] as const;
const UINT32_MAX = 2 ** 32 - 1;

function fail(path: string, what: string, value?: unknown): never {
  const shown = value === undefined ? "missing" : JSON.stringify(value);
  throw new SavedDeskError(`${path} must be ${what}, but it is ${shown}.`);
}
function broken(message: string): never {
  throw new SavedDeskError(message);
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "an object", value);
  return value as Record<string, unknown>;
}
function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, "a list", value);
  return value;
}
function int(value: unknown, path: string, { min = -Infinity, max = Infinity } = {}): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    if (min === max) fail(path, String(min), value);
    const range =
      min === -Infinity
        ? max === Infinity
          ? ""
          : ` of at most ${max}`
        : max === Infinity
          ? ` of at least ${min}`
          : ` from ${min} to ${max}`;
    fail(path, `a whole number${range}`, value);
  }
  return value as number;
}
function finite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "a number", value);
  return value;
}
function oneOf<T extends string>(value: unknown, path: string, choices: readonly T[]): T {
  if (!choices.includes(value as T)) fail(path, `one of ${choices.map((c) => JSON.stringify(c)).join(", ")}`, value);
  return value as T;
}
function string(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "text", value);
  return value;
}
const positive = { min: 1 };
const notNegative = { min: 0 };

function checkSavedDesk(value: unknown): SavedDesk {
  const saved = object(value, "The snapshot");
  if (saved.version !== DESK_SAVE_VERSION) fail("version", `${DESK_SAVE_VERSION}`, saved.version);
  const marketClock = int(saved.marketClock, "marketClock");
  const openTime = int(saved.openTime, "openTime", notNegative);
  const readTo = int(saved.readTo, "readTo", { min: 0, max: openTime });
  const from = object(saved.arrivalsFrom, "arrivalsFrom");
  int(from.marketClock, "arrivalsFrom.marketClock", { max: marketClock });
  int(from.openTime, "arrivalsFrom.openTime", { min: 0, max: openTime });

  const orders = array(saved.orders, "orders").map((o, i) => checkOrder(o, i));
  checkBooks(array(saved.books, "books"), orders);
  checkLedger(array(saved.ledger, "ledger"), orders);
  checkGenerator(saved.bookOrders, readTo);
  return saved as SavedDesk;
}

function checkOrder(value: unknown, index: number): OrderRecord {
  const path = `orders[${index}]`;
  const o = object(value, path);
  int(o.id, `${path}.id`, { min: index + 1, max: index + 1 });
  int(o.submittedAt, `${path}.submittedAt`);
  const symbol = string(o.symbol, `${path}.symbol`);
  oneOf(o.side, `${path}.side`, SIDES);
  const orderType = oneOf(o.orderType, `${path}.orderType`, ["market", "limit"]);
  if (o.lastPrice !== null) int(o.lastPrice, `${path}.lastPrice`, positive);
  const verdict = oneOf(o.verdict, `${path}.verdict`, ["Approved", "Blocked"]);

  if (verdict === "Blocked") {
    if (o.quantity !== null) finite(o.quantity, `${path}.quantity`);
    if (orderType === "limit" && o.limitPrice !== null) finite(o.limitPrice, `${path}.limitPrice`);
    array(o.violations, `${path}.violations`).forEach((v, j) => {
      const violation = object(v, `${path}.violations[${j}]`);
      string(violation.rule, `${path}.violations[${j}].rule`);
      string(violation.reason, `${path}.violations[${j}].reason`);
    });
  } else {
    if (!SYMBOLS.some((s) => s.symbol === symbol))
      fail(`${path}.symbol`, "a known Symbol for an Approved Order", symbol);
    const quantity = int(o.quantity, `${path}.quantity`, positive);
    if (orderType === "limit") int(o.limitPrice, `${path}.limitPrice`, positive);
    else if (o.limitPrice !== undefined) broken(`${path} is a Market Order, so it can't have a limitPrice.`);
    const status = oneOf(o.status, `${path}.status`, STATUSES);
    const filled = int(o.filledQuantity, `${path}.filledQuantity`, notNegative);
    const remaining = int(o.remainingQuantity, `${path}.remainingQuantity`, notNegative);
    if (filled + remaining !== quantity)
      broken(`${path}: filledQuantity and remainingQuantity must add up to its quantity, ${quantity}.`);
    const fills = array(o.fills, `${path}.fills`).map((f, j) => checkFill(f, `${path}.fills[${j}]`));
    if (fills.reduce((sum, f) => sum + f.quantity, 0) !== filled)
      broken(`${path}: its fills must add up to its filledQuantity, ${filled}.`);
    const fits =
      status === "Filled"
        ? remaining === 0
        : status === "Open"
          ? filled === 0 && orderType === "limit"
          : status === "Partially Filled"
            ? filled > 0 && remaining > 0 && orderType === "limit"
            : remaining > 0;
    if (!fits)
      broken(`${path}: a ${orderType} Order with ${filled} filled and ${remaining} remaining can't be ${status}.`);
  }
  return o as OrderRecord;
}

function checkFill(value: unknown, path: string): Fill {
  const f = object(value, path);
  int(f.at, `${path}.at`);
  int(f.quantity, `${path}.quantity`, positive);
  int(f.price, `${path}.price`, positive);
  return f as Fill;
}

/** One book per Symbol in Symbol order, best first, not crossed, and each waiting Order in its book exactly once. */
function checkBooks(books: unknown[], orders: OrderRecord[]) {
  if (books.length !== SYMBOLS.length)
    broken(`books must hold one book per Symbol (${SYMBOLS.length}), but it holds ${books.length}.`);
  const placed = new Set<number>();
  books.forEach((value, i) => {
    const path = `books[${i}]`;
    const book = object(value, path);
    const symbol = SYMBOLS[i]!.symbol;
    if (book.symbol !== symbol) fail(`${path}.symbol`, JSON.stringify(symbol), book.symbol);
    int(book.lastPrice, `${path}.lastPrice`, positive);
    const side = (list: "bids" | "asks") =>
      array(book[list], `${path}.${list}`).map((e, j) => {
        const entryPath = `${path}.${list}[${j}]`;
        const entry = checkResting(e, entryPath);
        if ("orderId" in entry) {
          const order = orders[entry.orderId - 1];
          const ok =
            order &&
            isWaiting(order) &&
            order.symbol === symbol &&
            order.side === (list === "bids" ? "buy" : "sell") &&
            order.limitPrice === entry.price &&
            order.remainingQuantity === entry.quantity &&
            !placed.has(entry.orderId);
          if (!ok)
            broken(
              `${entryPath} is Order ${entry.orderId}, but that is not a waiting ${list === "bids" ? "buy" : "sell"} Order in ${symbol} at that price and Remaining Quantity (or it is in the book twice).`,
            );
          placed.add(entry.orderId);
        }
        return entry.price;
      });
    const bids = side("bids");
    const asks = side("asks");
    if (bids.some((p, j) => j > 0 && p > bids[j - 1]!)) broken(`${path}.bids must be best first: highest price first.`);
    if (asks.some((p, j) => j > 0 && p < asks[j - 1]!)) broken(`${path}.asks must be best first: lowest price first.`);
    if (bids.length > 0 && asks.length > 0 && bids[0]! >= asks[0]!)
      broken(`${path} is crossed: its best bid is not below its best ask.`);
  });
  for (const order of orders) {
    if (isWaiting(order) && !placed.has(order.id)) broken(`Order ${order.id} is waiting, but it is not in its book.`);
  }
}

function checkResting(value: unknown, path: string): SavedResting {
  const e = object(value, path);
  int(e.price, `${path}.price`, positive);
  int(e.quantity, `${path}.quantity`, positive);
  if ("orderId" in e) int(e.orderId, `${path}.orderId`, positive);
  else int(e.remainingLifetime, `${path}.remainingLifetime`, positive);
  return e as SavedResting;
}

/** Deposits, and Fills that match the Fills on the Trader's Orders. */
function checkLedger(ledger: unknown[], orders: OrderRecord[]) {
  const filledByOrder = new Map<number, number>();
  ledger.forEach((value, i) => {
    const path = `ledger[${i}]`;
    const e = object(value, path);
    const kind = oneOf(e.kind, `${path}.kind`, ["deposit", "fill"]);
    int(e.at, `${path}.at`);
    if (kind === "deposit") {
      int(e.cents, `${path}.cents`, positive);
      return;
    }
    const orderId = int(e.orderId, `${path}.orderId`, positive);
    const order = orders[orderId - 1];
    if (order?.verdict !== "Approved") broken(`${path} is a Fill of Order ${orderId}, which is not an Approved Order.`);
    if (e.symbol !== order.symbol || e.side !== order.side)
      broken(`${path} must have the Symbol and side of Order ${orderId}.`);
    const quantity = int(e.quantity, `${path}.quantity`, positive);
    int(e.price, `${path}.price`, positive);
    filledByOrder.set(orderId, (filledByOrder.get(orderId) ?? 0) + quantity);
  });
  for (const order of orders) {
    const inLedger = filledByOrder.get(order.id) ?? 0;
    const onOrder = order.verdict === "Approved" ? order.filledQuantity : 0;
    if (inLedger !== onOrder)
      broken(`The ledger has ${inLedger} shares filled for Order ${order.id}, but the Order says ${onOrder}.`);
  }
}

/** The seeded generator's state: one stream per Symbol in Symbol order, each with its next arrival queued. */
function checkGenerator(value: unknown, readTo: number) {
  const g = object(value, "bookOrders");
  int(g.seed, "bookOrders.seed", { min: 0, max: UINT32_MAX });
  int(g.readTo, "bookOrders.readTo", { min: readTo, max: readTo });
  const streams = array(g.symbols, "bookOrders.symbols");
  if (streams.length !== SYMBOLS.length)
    broken(`bookOrders.symbols must hold one stream per Symbol (${SYMBOLS.length}), but it holds ${streams.length}.`);
  streams.forEach((s, i) => {
    const path = `bookOrders.symbols[${i}]`;
    const stream = object(s, path);
    const symbol = SYMBOLS[i]!.symbol;
    if (stream.symbol !== symbol) fail(`${path}.symbol`, JSON.stringify(symbol), stream.symbol);
    int(stream.rngState, `${path}.rngState`, { min: 0, max: UINT32_MAX });
    finite(stream.crowdMood, `${path}.crowdMood`);
    const queue = array(stream.queue, `${path}.queue`);
    if (queue.length === 0) broken(`${path}.queue must hold the next arrival, but it is empty.`);
    // Each one still to come: after what has been read, and in arrival order.
    let last = readTo + 1;
    queue.forEach((o, j) => {
      const order = checkBookOrder(o, `${path}.queue[${j}]`, symbol);
      if (order.at < last)
        broken(
          `${path}.queue[${j}] must arrive after ${j === 0 ? `what has been read (${readTo})` : "the Book Order ahead of it"}, but it arrives at ${order.at}.`,
        );
      last = order.at;
    });
  });
}

function checkBookOrder(value: unknown, path: string, symbol: string): BookOrder {
  const o = object(value, path);
  if (o.symbol !== symbol) fail(`${path}.symbol`, JSON.stringify(symbol), o.symbol);
  int(o.at, `${path}.at`, notNegative);
  oneOf(o.side, `${path}.side`, SIDES);
  int(o.quantity, `${path}.quantity`, positive);
  const type = oneOf(o.type, `${path}.type`, ["resting", "marketable"]);
  if (type === "resting") {
    finite(o.distancePct, `${path}.distancePct`);
    finite(o.moodShiftPct, `${path}.moodShiftPct`);
    int(o.lifetime, `${path}.lifetime`, positive);
  }
  return o as BookOrder;
}
