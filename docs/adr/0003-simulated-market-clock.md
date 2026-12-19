# Time comes from a simulated Market Clock

Order Desk does not use the real time. It keeps its own Market Clock, which says what time it is in America/New_York. The clock only moves forward, stands still while Order Desk is closed, and starts at the next open after the real time on first use. The Trader speeds it up during Market Hours and jumps it to the next open while the market is closed. Jumps only ever skip closed time, when the Order Book is frozen. We picked this because Market Hours fall at 20:00–02:30 for a Trader in India, and because watching expiry at 16:00 or a whole trading day should take minutes, not a day. A clock that never runs backwards keeps the Ledger and Order History in order, and a clock that stands still while Order Desk is closed means a restart never has to catch up on missed time.

## Considered Options

- **Real America/New_York clock**: honest, but the market is only open at night for this Trader, and expiry can only be seen once a day.
- **Real clock plus a debug override**: two meanings of "now", and the override would leak into tests and the page.
- **Jumping across open Market Hours**: would mean simulating hours of book activity in one step. Speeding up covers it instead.
