import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Rules from the ADRs that a file scan can check, so no reviewer has to.

const SRC = new URL(".", import.meta.url).pathname;
const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.split("\\").join("/")).sort();
const tests = files.filter((f) => f.endsWith(".test.ts"));
const code = files.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const read = (f: string) => readFileSync(join(SRC, f), "utf8");
const filesWith = (pattern: RegExp, among: string[]) => among.filter((f) => pattern.test(read(f)));

describe("architecture (ADRs)", () => {
  it("only Market Hours names America/New_York (ADR 0006)", () => {
    expect(filesWith(/America\/New_York/, code)).toEqual(["market-hours/market-hours.ts"]);
  });

  it("only main.ts reads Date.now or Math.random (ADR 0004)", () => {
    expect(filesWith(/\bDate\.now\b|\bMath\.random\b/, code)).toEqual(["server/main.ts"]);
  });

  it("src holds TypeScript, not JavaScript (AGENTS.md)", () => {
    expect(files.filter((f) => /\.(c|m)?jsx?$/.test(f))).toEqual([]);
  });

  it("only the server and the store import Node built-ins or packages; the domain is plain TypeScript (ADR 0004)", () => {
    const outside = /from\s+["'](?![./])[^"']+["']/;
    expect(code.filter((f) => !/^(server|store)\//.test(f) && outside.test(read(f)))).toEqual([]);
  });

  it("the per-Symbol book has no tests of its own; tests go through the desk (ADR 0006)", () => {
    expect(existsSync(join(SRC, "desk/order-book.test.ts"))).toBe(false);
    expect(filesWith(/from\s+["'][^"']*order-book(\.js)?["']/, tests)).toEqual([]);
  });
});
