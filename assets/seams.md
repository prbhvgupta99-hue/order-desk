# Seams in Order Desk

A **seam** is a place where you can swap what the code talks to, without editing the code itself.
Production plugs in the **real adapter**. Tests plug in a **test adapter** they control.

Last checked against commit `938ef3e` on `spec-11`.

## The seams

| #   | Seam (where)                                                   | What it hides                                   | Real adapter (production)                                                                                        | Test adapter (tests)                                                                                                                                                                               |
| --- | -------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `BookOrderSource`, passed to the desk (`src/desk/desk.ts`)     | Where Book Orders come from                     | The seeded generator: `createBookOrderGenerator({ seed, symbols })`                                              | A fixed list: `scriptedBookOrders([{ symbol: "AAPL", at: 0, side: "sell", quantity: 10, type: "resting", price: 19_010, lifetime: 600 * 60_000 }])` gives "10 shares asked at $190.10 at the open" |
| 2   | `now`, passed to `createHandler` and `startServer`             | Real time                                       | `now: () => Date.now()` (`src/server/main.ts`)                                                                   | `now: () => 0` (time stands still), or `minuteSteps()` (each read is one minute later)                                                                                                             |
| 3   | `save`, passed to `createHandler` and `startServer`            | Writing the desk to disk                        | `save: () => store.save(desk.toSaved())`                                                                         | Remember what was saved: `save: () => { saves.push(desk.view().cash); }`. Or fail: `save: () => { throw new Error("ENOSPC: no space left on device"); }`                                           |
| 4   | `onSaveFailed`, passed to `createHandler`                      | What happens after a save fails                 | Logs the error, then stops Order Desk 2.5 s later                                                                | Collects the messages: `onSaveFailed: (error) => void failures.push(error.message)`                                                                                                                |
| 5   | `handle(request)` (`src/http/handle.ts`)                       | Every HTTP route, as a plain function           | `src/server/server.ts` turns each node:http request into `handle({ method, path, body })`                        | The test calls it directly, no port: `await handle({ method: "POST", path: "/api/deposits", body: JSON.stringify({ cents: 250_000 }) })`                                                           |
| 6   | `desk`, passed to `createClockDriver`                          | Moving the Market Clock                         | The real desk                                                                                                    | The real desk, or a wrapper that records every move: `desk: { advance: (to) => (targets.push(to), desk.advance(to)) }`                                                                             |
| 7   | `openDesk(saved, { seed, startAt })` (`src/desk/open-desk.ts`) | Starting a new desk, or restoring the saved one | `openDesk(store.saved, { seed: envSeed ?? Math.floor(Math.random() * 2 ** 32), startAt: nextOpen(Date.now()) })` | Fixed numbers: `openDesk(null, { seed: 42, startAt: open })`. Or a broken snapshot: set `s.orders[1].id = 5`, and expect "orders[1].id must be 2, but it is 5."                                    |
| 8   | `openSaveFile(path, { version })` (`src/store/save-file.ts`)   | Which file holds the desk                       | `data/desk.json`, or the file named by `ORDER_DESK_SAVE_FILE`                                                    | A new temp folder for each test: `mkdtempSync(join(tmpdir(), "order-desk-store-"))`                                                                                                                |
| 9   | The functions in `src/page/view.ts`                            | Turning a snapshot into HTML                    | `src/page/page.ts` puts it on the page: `el("book").innerHTML = bookHtml(symbol)`                                | Plain Node, no browser: `expect(money(-250)).toBe("-$2.50")`. The time zone is passed in: `timeFormats("America/New_York")`                                                                        |
| 10  | `port`, passed to `startServer`                                | Which port the server listens on                | 3000, or the `PORT` env var                                                                                      | `port: 0` picks any free port                                                                                                                                                                      |

Seams 1 to 5 are real seams: each one has two different adapters.
Seams 6 to 10 are mostly values passed in, so a test can pick them.

## Not seams, on purpose

| Module                                               | Why it has no seam                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Per-Symbol book (`src/desk/lib/order-book.ts`)       | Private to the desk, in its `lib/` folder. Tested only through the desk (ADR 0006), so it can change freely. `npm run lint:boundaries` stops anything else importing it. |
| The Rules: `judgeOrder` (`src/rules/judge-order.ts`) | A pure function: Order and Snapshot in, Verdict out. Nothing outside to swap.                                                                                            |
| Market Hours (`src/market-hours/market-hours.ts`)    | A pure function of a time. Nothing outside to swap.                                                                                                                      |

## Still hard-wired (no seam yet)

| Kind       | Where                    | Example                                                                                                                             | Tested?                         |
| ---------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Real time  | `src/server/main.ts`     | `setInterval(() => server.tick(), 250)` drives the clock. `setTimeout` stops Order Desk 2.5 s after a failed save.                  | No                              |
| Real time  | `src/page/page.ts`       | `setInterval(() => void poll(), 1000)` asks the server for a new snapshot every second                                              | No                              |
| Randomness | `src/server/main.ts`     | `Math.random()` picks the first seed. Fine: everything after it is seeded and can be repeated.                                      | Not needed                      |
| Files      | `src/store/save-file.ts` | `node:fs` writes the save file and its lock file. The lock uses `process.pid` and `process.kill`. Fine: this file _is_ the adapter. | Yes, against real temp files    |
| Files      | `src/server/server.ts`   | Reads `index.html` and `page.css` from disk, and builds `page.ts` with esbuild                                                      | Smoke test only                 |
| Network    | `src/server/server.ts`   | `node:http` listens on 127.0.0.1                                                                                                    | Smoke test only, on a real port |
| Network    | `src/page/page.ts`       | Calls the global `fetch` and the DOM (`document.getElementById`) directly                                                           | No                              |
| Process    | `src/server/main.ts`     | Reads env vars, calls `process.exit`, listens for SIGINT and SIGTERM                                                                | No                              |

**The gaps that matter:** `page.ts` (fetch, timers, DOM), and the timers and process code left in `main.ts`.
