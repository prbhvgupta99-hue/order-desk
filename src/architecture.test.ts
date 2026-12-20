import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Rules from the ADRs that a text scan can check, so no reviewer has to.
// Rules about imports (package entry points, tests through the seam, no Node code in the domain)
// live in .dependency-cruiser.cjs and run as `npm run lint:boundaries`.

const SRC = new URL(".", import.meta.url).pathname;
const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.split("\\").join("/")).sort();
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

});
