/**
 * The seeded Book Order generator (ADR 0005). Port of the model on the
 * `prototype/order-book` branch.
 *
 * It counts open time: milliseconds of Market Hours only, starting at 0 at the
 * first open. The desk turns open time into Market Clock time, so arrivals never
 * fall in closed time and lifetimes count only Market Hours. Each Book Order is
 * drawn whole, ahead of its arrival, so what comes out depends only on the seed,
 * never on how reading is split up.
 */
import type { Side } from "../rules/judge-order.js";

const MINUTE = 60_000;

/** The numbers tuned in #6 (see ADR 0005). */
const MODEL = {
  /** Book Orders arriving per minute of Market Hours, per Symbol. */
  perMinute: 20,
  /** Share of Book Orders that trade at once instead of resting. */
  marketableShare: 0.33,
  /** Resting distance behind the Last Price on its own side, in percent: average, and the most. */
  distanceMeanPct: 0.03,
  distanceMaxPct: 1,
  /** Quantity 1..100, skewed small (about 25 on average). */
  quantityMax: 100,
  quantitySkew: 3,
  /** Resting Book Orders leave after this many minutes of Market Hours on average, and never sooner than 1 s. */
  lifetimeMeanMinutes: 30,
  lifetimeMin: 1000,
  /** Resting Book Orders per side at the first open. */
  startDepth: 100,
  /** Crowd Mood: how far it moves per arrival, how fast it calms, how far it can lean. */
  moodStep: 0.02,
  moodCalm: 0.0005,
  moodMax: 0.25,
  /** At full Crowd Mood, resting Book Orders sit this far above (or below) the Last Price, in percent. */
  moodShiftMaxPct: 0.5,
} as const;

type BookOrderBase = {
  symbol: string;
  /** Arrival, in open time (milliseconds of Market Hours since the first open). */
  at: number;
  side: Side;
  /** Whole shares, 1 to 100. */
  quantity: number;
};

/** Waits on its own side until it fills or its lifetime runs out. */
export type RestingBookOrder = BookOrderBase & {
  type: "resting";
  /** How far behind the Last Price it waits on its own side, in percent (0 to 1). */
  distancePct: number;
  /** Where the Crowd Mood moves both sides, in percent of the Last Price (-0.5 to 0.5, positive is higher). */
  moodShiftPct: number;
  /** How long it waits, in milliseconds of open time. */
  lifetime: number;
};

/** Takes from the opposite side at once; whatever it can't fill is dropped. */
export type MarketableBookOrder = BookOrderBase & { type: "marketable" };

export type BookOrder = RestingBookOrder | MarketableBookOrder;

/** The generator's whole state, as plain JSON-safe data. */
export type SavedBookOrderGenerator = {
  /** The seed every Symbol's stream was taken from, kept so a run can be repeated. */
  seed: number;
  readTo: number;
  symbols: {
    symbol: string;
    rngState: number;
    crowdMood: number;
    /** Drawn but not yet read, oldest first. */
    queue: BookOrder[];
  }[];
};

export type BookOrderGenerator = {
  /** Every Book Order arriving after the last read, up to and including `openTime`, in arrival order. */
  readUntil(openTime: number): BookOrder[];
  toSaved(): SavedBookOrderGenerator;
};

type SymbolStream = SavedBookOrderGenerator["symbols"][number];

export function createBookOrderGenerator(options: { seed: number; symbols: readonly string[] }): BookOrderGenerator {
  const streams = options.symbols.map((symbol) => startStream(symbol, streamSeed(options.seed, symbol)));
  return generator({ seed: options.seed, readTo: 0, symbols: streams });
}

export function restoreBookOrderGenerator(saved: SavedBookOrderGenerator): BookOrderGenerator {
  return generator(structuredCopy(saved));
}

/**
 * The resting price of a Book Order in whole cents: its distance behind the
 * Last Price as moved by the Crowd Mood, never crossing the opposite best
 * price, never below 1 cent.
 */
export function restingPrice(
  order: RestingBookOrder,
  book: { lastPrice: number; bestBid: number | null; bestAsk: number | null },
): number {
  const shifted = book.lastPrice * (1 + order.moodShiftPct / 100);
  let price =
    order.side === "buy"
      ? Math.round(shifted * (1 - order.distancePct / 100))
      : Math.round(shifted * (1 + order.distancePct / 100));
  if (order.side === "buy" && book.bestAsk !== null) price = Math.min(price, book.bestAsk - 1);
  if (order.side === "sell" && book.bestBid !== null) price = Math.max(price, book.bestBid + 1);
  return Math.max(1, price);
}

function generator(state: SavedBookOrderGenerator): BookOrderGenerator {
  return {
    readUntil(openTime) {
      if (!Number.isFinite(openTime) || openTime < state.readTo) {
        throw new RangeError(`Book Orders are read forward only: already read to ${state.readTo}, asked for ${openTime}`);
      }
      const out: BookOrder[] = [];
      for (const stream of state.symbols) {
        // The queue always holds the next arrival, so it is never empty.
        while (stream.queue[0]!.at <= openTime) {
          if (stream.queue.length === 1) drawNext(stream);
          out.push(stream.queue.shift()!);
        }
      }
      state.readTo = openTime;
      // Stable: Book Orders at the same moment keep Symbol order, then draw order.
      return out.sort((a, b) => a.at - b.at);
    },
    toSaved() {
      return structuredCopy(state);
    },
  };
}

function startStream(symbol: string, seed: number): SymbolStream {
  const stream: SymbolStream = { symbol, rngState: seed, crowdMood: 0, queue: [] };
  const random = rng(stream);
  for (let i = 0; i < MODEL.startDepth * 2; i++) {
    const d = draw(random, stream);
    stream.queue.push(resting(symbol, 0, i % 2 ? "sell" : "buy", d));
  }
  drawNext(stream, random);
  return stream;
}

/** Draws the arrival after the last one queued and queues it. */
function drawNext(stream: SymbolStream, random = rng(stream)): void {
  const previous = stream.queue[stream.queue.length - 1]?.at ?? 0;
  const d = draw(random, stream);
  const at = previous + d.gap;
  const order: BookOrder = d.marketable
    ? { symbol: stream.symbol, at, side: d.side, quantity: d.quantity, type: "marketable" }
    : resting(stream.symbol, at, d.side, d);
  stream.queue.push(order);
}

function resting(symbol: string, at: number, side: Side, d: Draw): RestingBookOrder {
  return {
    symbol,
    at,
    side,
    quantity: d.quantity,
    type: "resting",
    distancePct: d.distancePct,
    moodShiftPct: d.moodShiftPct,
    lifetime: d.lifetime,
  };
}

type Draw = ReturnType<typeof draw>;

/** Draws everything about one Book Order, and moves the Crowd Mood one step. */
function draw(random: () => number, stream: SymbolStream) {
  const noise = (random() + random() + random() - 1.5) * 2;
  stream.crowdMood = clamp(stream.crowdMood * (1 - MODEL.moodCalm) + MODEL.moodStep * noise, MODEL.moodMax);
  const u = random();
  const marketable = random() < MODEL.marketableShare;
  // The Crowd Mood tilts which side marketable Book Orders take; resting ones are even.
  const side: Side = u < 0.5 + (marketable ? stream.crowdMood : 0) ? "buy" : "sell";
  const distancePct = Math.min(MODEL.distanceMaxPct, exponential(random()) * MODEL.distanceMeanPct);
  const quantity = Math.max(1, Math.ceil(MODEL.quantityMax * random() ** MODEL.quantitySkew));
  const lifetime = Math.max(MODEL.lifetimeMin, Math.round(exponential(random()) * MODEL.lifetimeMeanMinutes * MINUTE));
  const gap = Math.max(1, Math.round((exponential(random()) * MINUTE) / MODEL.perMinute));
  const moodShiftPct = (stream.crowdMood / MODEL.moodMax) * MODEL.moodShiftMaxPct;
  return { side, marketable, distancePct, moodShiftPct, quantity, lifetime, gap };
}

/** mulberry32, reading and writing the stream's saved state. */
function rng(stream: SymbolStream): () => number {
  return () => {
    stream.rngState = (stream.rngState + 0x6d2b79f5) >>> 0;
    let t = stream.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One stream per Symbol, taken from the one seed: FNV-1a of the Symbol, mixed with the seed. */
function streamSeed(seed: number, symbol: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < symbol.length; i++) h = Math.imul(h ^ symbol.charCodeAt(i), 0x01000193);
  let x = (h ^ Math.imul(seed >>> 0, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function exponential(u: number): number {
  return -Math.log(1 - u);
}

function clamp(x: number, max: number): number {
  return Math.max(-max, Math.min(max, x));
}

function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
