# A Node server owns the simulation

Order Desk runs as one Node process that owns the Market Clock, the Order Books, the Ledger and saving. One static page, served by that process on `127.0.0.1`, only shows a snapshot it polls about once a second and sends what the Trader does as JSON over HTTP. We picked this so the domain is plain TypeScript that Vitest tests in Node, so saving can use the file system or `node:sqlite`, and so the simulation keeps running however many tabs are open, or none. Order Desk counts as closed only when the process is not running, which is when the Market Clock stands still. The domain moves only through an explicit step to a Market Clock time; a timer in the server is the only thing that turns real time into those steps.

## Considered Options

- **Everything in the browser**: no server or API, but storage is limited to localStorage or IndexedDB, the simulation stalls in background tabs, two tabs would run two Market Clocks, and tests need a browser or fakes.
- **A Node CLI or terminal UI**: conflicts with the one-page UI the Trader uses.
- **Push updates (Server-Sent Events or WebSocket)**: faster, but polling one snapshot is simpler to build, test and screenshot, and can be swapped later without touching the domain.
