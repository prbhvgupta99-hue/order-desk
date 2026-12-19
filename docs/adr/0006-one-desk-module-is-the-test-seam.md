# One desk module is the simulation's test seam

The Market Clock time, the Order Books, the Ledger and Order History live behind one module, the desk. Its whole surface is `advance(toMarketTime)`, `deposit`, `submitOrder`, `cancel`, `view` and a plain-data save and restore. Trader actions happen at the desk's current Market Clock time, never at a time passed in. Tests for matching, partial Fills, Order Status, cancel and expiry go through that surface. The per-Symbol book and the Ledger code have no tests of their own, so they can change freely. The source of Book Orders is passed into the desk: a seeded generator in production, a scripted list in tests. It counts **open time** (Market Hours only) and is read up to a time target, so a book frozen overnight, lifetimes that count only Market Hours, and results that don't depend on how `advance` is split all come from its shape. Only four parts have contracts of their own and their own tests: the Rules (`judgeOrder`, which gets a `marketOpen` flag in its Snapshot), Market Hours and next open (the only code that knows America/New_York; time is UTC epoch milliseconds everywhere else), the seeded generator, and the clock driver that turns a passed-in `now()` × speed into `advance` steps.

## Considered Options

- **Separate Clock, Book and Ledger modules joined in the server**: more seams, but each is shallow, and the rules that cross them (Buying Power holds, a Fill writing a Ledger Entry, expiry at 16:00) would sit untested in glue code.
- **Getting a book into a known state by seed alone**: no extra seam, but a scenario like "10 shares asked at $100.00" can only be found by trial, and every retune of the numbers breaks it.
- **A test-only back door to place Book Orders**: quick to write, but tests would reach around the surface the server uses.
- **A generator that counts Market Clock time**: simpler to write, but every lifetime and arrival would need to skip closed hours by hand.
