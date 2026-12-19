import { describe, expect, it } from "vitest";
import { createBookOrderGenerator, restoreBookOrderGenerator, restingPrice, type BookOrder } from "./book-order-generator.js";

const MINUTE = 60_000;
const SYMBOLS = ["AAPL", "MSFT", "NVDA", "KO", "F"];

function readAll(target: number, seed = 42, symbols = SYMBOLS): BookOrder[] {
  return createBookOrderGenerator({ seed, symbols }).readUntil(target);
}

describe("the same seed", () => {
  it("gives the same Book Orders", () => {
    const first = readAll(10 * MINUTE);
    expect(first.length).toBeGreaterThan(0);
    expect(readAll(10 * MINUTE)).toEqual(first);
  });

  it("gives different Book Orders from a different seed", () => {
    expect(readAll(10 * MINUTE, 7)).not.toEqual(readAll(10 * MINUTE, 42));
  });
});

describe("reading up to a target", () => {
  it("gives the same Book Orders in one step as in many small steps", () => {
    const oneStep = readAll(6.5 * 60 * MINUTE);
    const stepped = createBookOrderGenerator({ seed: 42, symbols: SYMBOLS });
    const pieces: BookOrder[] = [];
    for (let t = 0; t <= 6.5 * 60 * MINUTE; t += 777) pieces.push(...stepped.readUntil(t));
    pieces.push(...stepped.readUntil(6.5 * 60 * MINUTE));
    expect(pieces).toEqual(oneStep);
  });

  it("gives each Book Order once, arriving after the last read and up to and including the target", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL"] });
    const first = generator.readUntil(MINUTE);
    const second = generator.readUntil(2 * MINUTE);
    expect(first.every((o) => o.at >= 0 && o.at <= MINUTE)).toBe(true);
    expect(second.every((o) => o.at > MINUTE && o.at <= 2 * MINUTE)).toBe(true);
    expect(generator.readUntil(2 * MINUTE)).toEqual([]);
  });

  it("gives Book Orders in arrival order", () => {
    const ats = readAll(30 * MINUTE).map((o) => o.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
  });

  it("refuses to read backwards", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL"] });
    generator.readUntil(MINUTE);
    expect(() => generator.readUntil(MINUTE - 1)).toThrow(RangeError);
  });
});

describe("open time", () => {
  it("gives nothing between reads that pass no open time, so a closed market stays frozen", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: SYMBOLS });
    generator.readUntil(6.5 * 60 * MINUTE); // the close of the first day
    // Overnight the desk passes no open time, so the generator is read at the same target.
    expect(generator.readUntil(6.5 * 60 * MINUTE)).toEqual([]);
  });

  it("starts each Symbol's book with 100 resting Book Orders per side at the first open", () => {
    const atOpen = readAll(0, 42, ["KO"]);
    expect(atOpen.filter((o) => o.type === "resting" && o.side === "buy")).toHaveLength(100);
    expect(atOpen.filter((o) => o.type === "resting" && o.side === "sell")).toHaveLength(100);
    expect(atOpen).toHaveLength(200);
  });

  it("gives resting Book Orders a lifetime in whole milliseconds of open time, at least one second", () => {
    const lifetimes = readAll(60 * MINUTE).flatMap((o) => (o.type === "resting" ? [o.lifetime] : []));
    expect(lifetimes.every((l) => Number.isInteger(l) && l >= 1000)).toBe(true);
  });
});

const DAY = 6.5 * 60 * MINUTE;

describe("Symbols", () => {
  it("each draw from their own stream, so adding or removing a Symbol changes nothing for the others", () => {
    const alone = readAll(30 * MINUTE, 42, ["AAPL"]);
    const together = readAll(30 * MINUTE, 42, SYMBOLS).filter((o) => o.symbol === "AAPL");
    expect(together).toEqual(alone);
  });

  it("don't move together: their Crowd Moods are unrelated", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL", "MSFT"] });
    const moods: Record<string, number[]> = { AAPL: [], MSFT: [] };
    for (let t = 10 * MINUTE; t <= 5 * DAY; t += 10 * MINUTE) {
      const latest: Record<string, number> = {};
      for (const o of generator.readUntil(t)) if (o.type === "resting") latest[o.symbol] = o.moodShiftPct;
      moods.AAPL!.push(latest.AAPL!);
      moods.MSFT!.push(latest.MSFT!);
    }
    expect(Math.abs(correlation(moods.AAPL!, moods.MSFT!))).toBeLessThan(0.5);
    expect(moods.AAPL).not.toEqual(moods.MSFT);
  });
});

describe("saving", () => {
  it("takes out the random state as plain data, and the sequence carries on the same after putting it back", () => {
    const original = createBookOrderGenerator({ seed: 42, symbols: SYMBOLS });
    original.readUntil(45 * MINUTE + 123);
    const saved = JSON.parse(JSON.stringify(original.toSaved()));
    const restored = restoreBookOrderGenerator(saved);
    expect(restored.readUntil(3 * DAY)).toEqual(original.readUntil(3 * DAY));
  });

  it("holds the seed it started from, also after a restore", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL"] });
    generator.readUntil(DAY);
    expect(generator.toSaved().seed).toBe(42);
    expect(restoreBookOrderGenerator(JSON.parse(JSON.stringify(generator.toSaved()))).toSaved().seed).toBe(42);
  });

  it("holds each Symbol's Crowd Mood in the saved data", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL", "KO"] });
    generator.readUntil(DAY);
    const saved = generator.toSaved();
    expect(saved.symbols.map((s) => s.symbol)).toEqual(["AAPL", "KO"]);
    for (const s of saved.symbols) expect(Math.abs(s.crowdMood)).toBeLessThanOrEqual(0.25);
    expect(saved.symbols[0]!.crowdMood).not.toBe(0);
  });

  it("is not changed by reading after it was taken out", () => {
    const generator = createBookOrderGenerator({ seed: 42, symbols: ["AAPL"] });
    const saved = generator.toSaved();
    const copy = JSON.stringify(saved);
    generator.readUntil(DAY);
    expect(JSON.stringify(saved)).toBe(copy);
  });
});

describe("the Book Order model (ADR 0005)", () => {
  const orders = readAll(5 * DAY, 42, ["AAPL"]).filter((o) => o.at > 0);
  const resting = orders.flatMap((o) => (o.type === "resting" ? [o] : []));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  it("brings about 20 Book Orders per minute of Market Hours", () => {
    expect(orders.length / (5 * 390)).toBeGreaterThan(19);
    expect(orders.length / (5 * 390)).toBeLessThan(21);
  });

  it("makes about one third marketable", () => {
    const share = orders.filter((o) => o.type === "marketable").length / orders.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.36);
  });

  it("gives a whole Quantity from 1 to 100, skewed small (about 25 on average)", () => {
    const quantities = orders.map((o) => o.quantity);
    expect(quantities.every((q) => Number.isInteger(q) && q >= 1 && q <= 100)).toBe(true);
    expect(mean(quantities)).toBeGreaterThan(22);
    expect(mean(quantities)).toBeLessThan(28);
  });

  it("gives resting distances bunched near the market: 0.03% on average, at most 1%", () => {
    const distances = resting.map((o) => o.distancePct);
    expect(distances.every((d) => d >= 0 && d <= 1)).toBe(true);
    expect(mean(distances)).toBeGreaterThan(0.027);
    expect(mean(distances)).toBeLessThan(0.033);
  });

  it("gives lifetimes of about 30 minutes of Market Hours on average", () => {
    const minutes = mean(resting.map((o) => o.lifetime)) / MINUTE;
    expect(minutes).toBeGreaterThan(27);
    expect(minutes).toBeLessThan(33);
  });

  it("shifts resting Book Orders by the Crowd Mood, at most 0.5% either way, and the mood does wander", () => {
    const shifts = resting.map((o) => o.moodShiftPct);
    expect(shifts.every((s) => Math.abs(s) <= 0.5)).toBe(true);
    expect(Math.max(...shifts)).toBeGreaterThan(0.25);
    expect(Math.min(...shifts)).toBeLessThan(-0.25);
  });

  it("tilts marketable Book Orders toward the keener side", () => {
    let shift = 0;
    const keenBuyers: string[] = [];
    const keenSellers: string[] = [];
    for (const o of orders) {
      if (o.type === "resting") shift = o.moodShiftPct;
      else if (shift > 0.25) keenBuyers.push(o.side);
      else if (shift < -0.25) keenSellers.push(o.side);
    }
    const buyShare = (sides: string[]) => sides.filter((s) => s === "buy").length / sides.length;
    expect(buyShare(keenBuyers)).toBeGreaterThan(0.6);
    expect(buyShare(keenSellers)).toBeLessThan(0.4);
  });
});

describe("restingPrice", () => {
  function bookOrder(overrides: Partial<Extract<BookOrder, { type: "resting" }>> = {}) {
    return { symbol: "AAPL", at: 0, side: "buy", quantity: 1, type: "resting", distancePct: 0.1, moodShiftPct: 0, lifetime: MINUTE, ...overrides } as Extract<BookOrder, { type: "resting" }>;
  }
  const book = { lastPrice: 10000, bestBid: null, bestAsk: null };

  it("places a buy its distance below the Last Price, in whole cents", () => {
    expect(restingPrice(bookOrder(), book)).toBe(9990);
  });

  it("places a sell its distance above the Last Price", () => {
    expect(restingPrice(bookOrder({ side: "sell", distancePct: 0.2 }), book)).toBe(10020);
  });

  it("moves both sides with the Crowd Mood", () => {
    // $100.00 shifted up 0.5% is $100.50; 0.1% below that is $100.3995, rounded to $100.40.
    expect(restingPrice(bookOrder({ moodShiftPct: 0.5 }), book)).toBe(10040);
  });

  it("never crosses the opposite best price", () => {
    expect(restingPrice(bookOrder({ moodShiftPct: 0.5 }), { ...book, bestAsk: 10000 })).toBe(9999);
    expect(restingPrice(bookOrder({ side: "sell", distancePct: 0.2 }), { ...book, bestBid: 10030 })).toBe(10031);
  });

  it("never goes below 1 cent", () => {
    expect(restingPrice(bookOrder(), { lastPrice: 1, bestBid: null, bestAsk: 1 })).toBe(1);
  });
});

function correlation(xs: number[], ys: number[]): number {
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}
