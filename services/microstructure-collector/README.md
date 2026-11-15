# WhaleGlass Microstructure Collector

Standalone, research-only collector for Binance USDⓈ-M Futures diff-depth events. It is intentionally not a Vercel Function: the WebSocket process must remain alive and reconnect independently.

## Scope

- Default symbols: BTCUSDT and ETHUSDT.
- Stream: `<symbol>@depth@100ms` on `wss://fstream.binance.com`.
- Snapshot: `GET https://fapi.binance.com/fapi/v1/depth`.
- Reconstructs a local book and validates Futures update continuity using `pu`.
- Stores raw depth events, periodic book snapshots, and per-symbol validity status in isolated `micro_*` tables.
- Does not place orders and does not produce trading signals.

## Run

Install the root project dependencies, then set:

```bash
MICRO_SYMBOLS=BTCUSDT,ETHUSDT
MICRO_DB_URL=file:./db/microstructure-lab.db
MICRO_HEALTH_PORT=8787
```

For persistent shared storage, set `MICRO_DB_URL` to the dedicated libSQL/Turso database URL and `MICRO_DB_AUTH_TOKEN` to its token. The collector accepts the existing `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` names as fallbacks, but a separate database is recommended for production isolation.

Start with:

```bash
npm run collector:microstructure
```

Health/status: `GET /health` or `GET /status` on the configured health port.

## Data integrity rules

- A book starts as `warming` and cannot be used for research features until a snapshot is bridged by a valid depth event.
- Futures updates are accepted only when the first event bridges the snapshot and subsequent `pu` equals the previous applied `u`.
- A sequence gap, malformed update, crossed/locked book, stale stream, or storage backpressure invalidates the book.
- Quantity is an absolute level quantity; zero removes a price level.
- Price and quantity are retained as decimal strings in the book map and persisted payload. Numeric conversion is used only for comparisons and display checks, not to rewrite stored values.
- Raw events are queued and batch-written. If the queue reaches its hard limit, the service invalidates the book instead of silently dropping data.

## Known limits before research use

- Snapshot depth is capped at 1,000 levels per side by this first implementation. Levels outside the snapshot are not known until they change.
- The raw event table grows continuously. Add retention/partitioning and storage monitoring before running long-term.
- The current service records order-book updates but does not yet compute OFI, Micro-Price, labels, or 5-minute entry outcomes.
- The HTTP status endpoint is intended for a private network or authenticated proxy. Do not expose it publicly without access control.
- This code has not yet been run against live Binance streams or a configured database. Treat it as an implementation draft until tests and a paper-data soak test pass.
