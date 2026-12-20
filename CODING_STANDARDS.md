# Coding standards

Read at review time. Every rule here is a judgement call. Rules a script can check run in `npm run check`, so review skips them. Text scans live in `src/architecture.test.ts`; import rules live in `.dependency-cruiser.cjs` (see `src/README.md`):

- only Market Hours names America/New_York (ADR 0006)
- only `server/main.ts` reads `Date.now` or `Math.random` (ADR 0004)
- only `server/` and `store/` import Node built-ins or packages (ADR 0004; `.dependency-cruiser.cjs`)
- `src/` holds TypeScript, no JavaScript
- other packages and all tests import a package only through its root files, so no test reaches the per-Symbol book in `desk/lib/` (ADR 0006; `.dependency-cruiser.cjs`)
- no import cycles (`.dependency-cruiser.cjs`)

A new rule that is a fixed pattern (a name, an import, a file location) becomes a check in one of those two files, not a line here.

The ADRs in `docs/adr/` and the terms in `GLOSSARY.md` are standards too. Cite them by number or term.

## Outside input is checked at the boundary

TypeScript types don't protect against JSON. `src/http/handle.ts` and `src/desk/open-desk.ts` (the save file) check every field they read: present, the right type, and consistent with the other fields. A field that contradicts the rest is refused, not ignored. Example: a Market Order that sends a Limit Price. Past the boundary, code trusts its types.

## Every number in the spec is pinned by a test

A limit, rate, price or time that the spec or an ADR states has a test that fails when the code drifts from it. A test that only checks "it moves" or "it stays positive" is not enough. Example: Crowd Mood "moves by up to 0.02 per arrival" needs a test that bounds each step at 0.02.

## Tests go through the seam

Tests for matching, Fills, Order Status, cancel and expiry drive the desk's surface (ADR 0006). Production code exports nothing that only tests use, and has no branch that only tests reach.

## Names and messages speak the Glossary

Code, tests and messages use `GLOSSARY.md` terms and none of its _Avoid_ words, unless the word is used in its plain sense the way an ADR uses it (Book Orders that trade with each other). Each name keeps one meaning across the codebase. Rule Violations and refusals tell the Trader what to change, in plain words.

## Derived numbers stay derived

Cash, Holdings, Buying Power and Available Quantity are worked out from the Ledger and the waiting Orders, never stored (ADR 0001). The save file holds facts only (ADR 0007).
