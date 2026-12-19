# Is `node:sqlite` usable on Node 22+?

Research for issue #4. Checked on 2026-12-19. Sources: nodejs.org docs and the
Node.js changelogs (the changelogs live in the nodejs/node repo under
`doc/changelogs/`). Docs read: latest (v26.15.1), latest-v24.x (v24.24.0) and
latest-v22.x (v22.24.0).

## Short answer

- **Usable without a flag on Node 22.13.0+, 23.4.0+, and all of 24, 25, 26.**
  On Node 22.5.0 to 22.12.x it needs `--experimental-sqlite`. Before 22.5.0 it
  does not exist. Our `package.json` says `"engines": { "node": ">=22" }`, so
  that range includes versions where it is flagged or missing.
- **It is not stable (index 2) on any version.** Today it is **Stability 1.2,
  Release candidate** (v25.7.0, v24.15.0 and later). On the v22 line it is still
  **1.1, Active development**.
- **The API is synchronous.** One connection object, prepared statements, no
  transaction helper (you write `BEGIN` / `COMMIT` yourself), and an
  `isTransaction` flag.
- **In this environment** (`node --version` gives v26.14.0),
  `require('node:sqlite')` works with no flag and no warning.

## Timeline (with sources)

| Version | What changed | Source |
| --- | --- | --- |
| v22.5.0 | Module added, behind `--experimental-sqlite` | [docs v22: "Added in: v22.5.0"](https://nodejs.org/docs/latest-v22.x/api/sqlite.html), [v22.5.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V22.md#22.5.0) |
| v23.4.0 | "sqlite: unflag `node:sqlite` module" (#55890) | [v23.4.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V23.md#23.4.0), [docs history](https://nodejs.org/api/sqlite.html) |
| v22.13.0 | Backport: "unflag sqlite module" (#55890) | [v22.13.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V22.md#22.13.0) |
| v24.15.0 | "sqlite: mark as release candidate" (#61262) | [v24.15.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V24.md#24.15.0), [docs v24: Stability 1.2](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) |
| v25.7.0 | "sqlite: mark as release candidate" (#61262) | [v25.7.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V25.md#25.7.0), [docs history: "v25.7.0 SQLite is now a release candidate"](https://nodejs.org/api/sqlite.html) |
| v26.11.0 | `DatabaseSync` / `StatementSync` renamed to `Database` / `Statement` (#65988). The old names stay as documentation-only deprecated aliases (DEP0210, DEP0211) | [v26.11.0 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V26.md#26.11.0), [DEP0210](https://nodejs.org/api/deprecations.html#DEP0210) |

The docs history entry for the unflag says: "SQLite is no longer behind
`--experimental-sqlite` but still experimental" ([docs](https://nodejs.org/api/sqlite.html)). The v22 docs
still show "Stability: 1.1 - Active development" ([docs v22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)).

What Release candidate means ([stability index](https://nodejs.org/api/documentation.html#stability-index)): features
"hopefully ready to become stable. No further breaking changes are anticipated
but may still occur in response to user feedback". So a breaking change is
still allowed. The v26.11.0 class rename is an example of churn in the RC
period, although it kept the old names as aliases.

Not checked: whether Node 22.13+ prints an `ExperimentalWarning` on load. The
docs pages do not mention one, and I had no Node 22 binary to test with.

## API

All facts from [the latest docs](https://nodejs.org/api/sqlite.html) unless a version link is given.

### Sync or async

"All APIs exposed by this class execute synchronously" is said for
`Database`, `Statement` and the tag store. There is no async class. Every
query blocks the event loop while it runs.

### Opening and closing a file

- `new Database(path[, options])` (named `DatabaseSync` before v26.11.0, and
  on v22/v24 only `DatabaseSync` is documented, see [docs v22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)). `path`
  is a string, Buffer or file URL; `':memory:'` gives an in-memory database.
- Options include `open` (default `true`; if `false`, call
  `database.open()` later), `readOnly` (default `false`), `timeout` (busy
  timeout in ms, default `0`, added v24.0.0 / v22.16.0),
  `enableForeignKeyConstraints` (default `true`), `readBigInts`,
  `returnArrays`, `allowExtension`, `defensive` (on by default since
  v25.5.0 / v24.14.0).
- `database.close()` closes it and throws if it is not open.
  `database[Symbol.dispose]()` (v23.11.0 / v22.15.0) closes it and is a no-op if
  already closed, so `using db = new Database(...)` works.
  `database.isOpen` tells you the state. `database.location()` returns the file
  path (null for `:memory:`).

### Prepared statements

- `database.prepare(sql[, options])` returns a `Statement` (old name
  `StatementSync`).
- `statement.run(...params)` returns `{ changes, lastInsertRowid }`;
  `get()` returns the first row or `undefined`; `all()` returns an array;
  `iterate()` returns an iterator.
- Parameters: positional `?` / `?NNN`, or named `$a` / `:a` / `@a` bound from
  an object (bare names like `{ a: 1 }` allowed by default).
- `database.exec(sql)` runs one or more statements with no result.
- `database.createTagStore()` (v24.9.0) gives an LRU cache of prepared
  statements used with tagged templates.

### Types: a trap for money

"A `number` is always written as `REAL`, even when it has no fractional
part, because every JavaScript `number` is a double. Use a `bigint` to write
`INTEGER`" ([docs, Writing numbers and BigInts](https://nodejs.org/api/sqlite.html)). Reading an integer
too big for a safe `number` throws `ERR_OUT_OF_RANGE` unless `readBigInts` is
on. Locally I inserted `5` and `SELECT typeof(n)` returned `'real'`. For Cash
in integer cents, bind `BigInt` values (or store as TEXT) if the column must be
INTEGER.

### Transactions

There is **no transaction helper** (no equivalent of a `db.transaction(fn)`
wrapper) in the docs. There is `database.isTransaction`, "a wrapper around
`sqlite3_get_autocommit()`" ([docs](https://nodejs.org/api/sqlite.html)). You run `BEGIN`, `COMMIT` and
`ROLLBACK` with `exec()` and write your own try/catch wrapper. Because the
API is synchronous, a `BEGIN ... COMMIT` block with no `await` inside cannot
interleave with other JavaScript in the same process.

### Other features

User functions `function()` (v23.5.0 / v22.13.0), `aggregate()` (v24.0.0 /
v22.16.0), `sqlite.backup(sourceDb, path)` (v23.8.0 / v22.16.0), sessions and
changesets (v23.3.0 / v22.12.0), `loadExtension()` (needs `allowExtension`),
`setAuthorizer()` (v24.10.0), `serialize()` / `deserialize()` (v26.1.0),
`createModule()` virtual tables (v26.11.0). The many `vX / v22.Y` pairs show
that features land on 22 later than on Current, and some (`serialize`,
`createTagStore`, `createModule`) are not documented on v22 at all — check
[docs v22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html) before using one.

## Run in this environment

```
$ node --version
v26.14.0

$ node -e "const s=require('node:sqlite'); ..."
exports: Database, DatabaseSync, Statement, StatementSync, Session, constants, backup
Database === DatabaseSync  -> true
file DB: BEGIN -> isTransaction true; run() -> { changes: 1, lastInsertRowid: 1 }; COMMIT
typeof(5) stored -> 'real'
isOpen true, close(), isOpen false
process.versions.sqlite -> 3.54.1
```

No flag was needed and nothing was printed to stderr (no `ExperimentalWarning`).

## Compared with better-sqlite3 and an atomic JSON file

The question asked for nodejs.org sources only, so better-sqlite3 is **not**
checked against its own docs here. The points below about it are general
knowledge, marked *(unsourced)*; read its README before relying on them.

| | `node:sqlite` | better-sqlite3 | JSON file, write temp then rename |
| --- | --- | --- | --- |
| Install | Built in, nothing to install ([docs](https://nodejs.org/api/sqlite.html)) | npm package with a native addon, needs a prebuilt binary or a compiler *(unsourced)* | Built in (`node:fs`) |
| Status | Stability 1.2 RC (1.1 on v22) ([docs](https://nodejs.org/api/sqlite.html), [docs v22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)) | Mature, widely used *(unsourced)* | `fs` is stable |
| Node range | Flagged on 22.5–22.12, unflagged 22.13+ | Any supported Node with a binary *(unsourced)* | Any |
| Sync/async | Sync | Sync *(unsourced)* | Either (`fs` has both) |
| Transactions | Manual `BEGIN`/`COMMIT` + `isTransaction` | Has a `db.transaction(fn)` helper *(unsourced)* | Whole file is replaced at once; no partial updates |
| Queries | SQL, indexes | SQL, indexes | Load all into memory, filter in JS |
| Write cost | Only changed rows | Only changed rows | Rewrite the whole file each save |
| Crash safety | SQLite's journal | SQLite's journal | Depends on rename. Node docs only say `rename` "Renames the file" and point to POSIX rename(2) ([fs docs](https://nodejs.org/api/fs.html#fsrenamesyncoldpath-newpath)); Node does not itself promise atomicity or `fsync`. You must `fsync` the temp file yourself for durability |
| Typings | `@types/node` must match; our repo pins `@types/node ^22`, which will only know the v22 names (`DatabaseSync`) *(not verified)* | Own types package *(unsourced)* | None needed |

### What this means for Order Desk

- If we pick `node:sqlite`, raise `engines` to `>=22.13` (or `>=24`) so no
  supported version needs the flag, and use the `DatabaseSync` /
  `StatementSync` names, which work on every version (aliases on 26.11+), until
  we drop older versions.
- Our data is small: one trader, a Ledger of Deposits and Fills, Order History.
  An atomic JSON file is enough if we save the whole state after each change.
  SQLite pays off if we want to append Ledger Entries without rewriting
  everything, or query history with SQL.
- Store money as integers via `BigInt` binding (or TEXT) to avoid the REAL
  default.

## Open questions

- Does Node 22.13+ print an `ExperimentalWarning` when `node:sqlite` loads?
  (Not tested: no Node 22 here.)
- Does Vitest (our test runner) load `node:sqlite` without extra config? Not
  tested in this research.
- better-sqlite3 claims above need checking against its own docs if it stays a
  candidate.
