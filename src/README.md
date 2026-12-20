# Packages

Each folder in `src/` is a package, and each package is a **deep module**: a lot of behaviour behind a small interface.
`npm run lint:boundaries` (part of `npm run check`) enforces the rules below with dependency-cruiser (`.dependency-cruiser.cjs`).

## Layout

```
src/
  <name>/
    <name>.ts        ← an entry point (public). Other packages import this.
    other-entry.ts   ← another entry point. A package may have several.
    <name>.test.ts   ← tests, next to the code. They import entry points only.
    lib/             ← implementation: private to the package.
```

Copy `src/example/` to start a new package, or delete it once you don't need it.
`src/desk/` is a real one: `desk.ts`, `open-desk.ts` and `book-order-generator.ts` are entry points, and its internals (the per-Symbol book, the desk's types, the Order record helpers) are hidden in `desk/lib/`. The desk's tests share helpers from `desk/tests/fixtures.ts`.

## The rules

**Entry points only.** Code outside a package imports only the files at its root, never anything in a subfolder. Any subfolder is private, not just `lib/`, so a new folder needs no config change.

**Freedom inside.** A package's own files import each other freely, including its `lib/`.

**Tests through the entry points.** A test (`*.test.ts`, or anything in a `tests/` folder) imports packages through their entry points only, even its own package. A test that needs a `lib/` file is a sign the entry point is the wrong shape (ADR 0006).

**No cycles.** No import cycles between files.

**Plain TypeScript in the domain.** Only `server/` and `store/` import Node built-ins or npm packages (ADR 0004). Tests may import `vitest` and `node:*`.

## No barrel files

Don't make one `index.ts` that re-exports a whole package. Give the package several small entry points, each exporting only what callers need.
Adding an entry point is just adding a file at the package root.
