import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSaveFile, type SaveFile } from "./save-file.js";

let dir: string;
let path: string;
const opened: SaveFile[] = [];
const open = (p = path) => {
  const file = openSaveFile(p, { version: 3 });
  opened.push(file);
  return file;
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "order-desk-store-"));
  path = join(dir, "data", "desk.json");
});
afterEach(() => {
  for (const file of opened.splice(0)) file.release();
  rmSync(dir, { recursive: true, force: true });
});

describe("the save file store", () => {
  it("has nothing saved when the file does not exist yet", () => {
    expect(open().saved).toBeNull();
  });

  it("gives back what was saved, after a restart", () => {
    const first = open();
    first.save({ version: 3, marketClock: 1_000, orders: [{ id: 1 }] });
    first.release();
    expect(open().saved).toEqual({ version: 3, marketClock: 1_000, orders: [{ id: 1 }] });
  });

  it("refuses a file that is not JSON, naming the file, and never overwrites it", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(path, '{"version": 3, "marketCl');
    expect(() => open()).toThrow(path);
    expect(() => open()).toThrow(/can't be read/);
    expect(readFileSync(path, "utf8")).toBe('{"version": 3, "marketCl');
  });

  it("refuses a file of another version, naming the file, and never overwrites it", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(path, JSON.stringify({ version: 2, marketClock: 5 }));
    expect(() => open()).toThrow(path);
    expect(() => open()).toThrow(/version 2/);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 2, marketClock: 5 });
  });

  it("a lock file next to the save file stops a second opener, until the first lets go", () => {
    const first = open();
    expect(existsSync(`${path}.lock`)).toBe(true);
    expect(() => openSaveFile(path, { version: 3 })).toThrow(/already using/);
    expect(() => openSaveFile(path, { version: 3 })).toThrow(path);
    first.release();
    expect(existsSync(`${path}.lock`)).toBe(false);
    expect(() => open()).not.toThrow();
  });

  it("takes over a lock file left by a process that is no longer running", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(`${path}.lock`, "999999999");
    expect(() => open()).not.toThrow();
  });

  it("lets go of the lock when it refuses a file", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(path, "not json");
    expect(() => open()).toThrow(/can't be read/);
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  it("saves through a temporary file and a rename, leaving no temporary file behind", () => {
    const file = open();
    file.save({ version: 3, n: 1 });
    file.save({ version: 3, n: 2 });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 3, n: 2 });
    expect(readdirSync(join(dir, "data")).sort()).toEqual(["desk.json", "desk.json.lock"]);
  });

  it("a save that can't write its temporary file throws and leaves the old snapshot whole", () => {
    const file = open();
    file.save({ version: 3, n: 1 });
    mkdirSync(`${path}.tmp`); // the temporary file can't be written now
    expect(() => file.save({ version: 3, n: 2 })).toThrow();
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 3, n: 1 });
  });

  it("refuses a file with no version", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(path, "[1, 2]");
    expect(() => open()).toThrow(path);
  });
});
