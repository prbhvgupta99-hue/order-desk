# Orders fill against a simulated Order Book

The first brief said an Approved Order fills instantly and in full, at the Last Price or the Limit Price. We dropped that: Orders now match against a simulated Order Book per Symbol, so they can wait, fill partially, and fill at several prices. One trader has no real counterparty, so the rest of the book is made up.

## Considered Options

- **Instant full fill** (the first brief): simple, but no partial fills or waiting, and limit orders filled at prices worse than the market.
- **Price-crossing model**: a Limit Order fills when the Last Price reaches it. No book, but partial fills would need an invented "volume per price move" with nothing to justify it.
- **Real market feed**: out of scope for a practice project.
