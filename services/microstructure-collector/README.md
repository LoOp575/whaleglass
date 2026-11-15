# WhaleGlass Microstructure Collector

Standalone, research-only collector for Binance USDⓈ-M Futures diff-depth events. It is intentionally not a Vercel Function: the WebSocket process must remain alive and reconnect independently.

## Scope

- Default symbols: BTCUSDT and ETHUSDT.
- Stream: `<symbol>@depth@100ms` on `wss://fstream.binance.com`.
- Snapshot: `GET https://fapi.binance.com/fapi/v1/depth`.
- Reconstructs a local book and validates Futures update continuity using `pu`.
- Archives raw depth events as daily gzip-compressed NDJSON files on a persistent worker volume.
- Stores periodic book snapshots and per-symbol validity status in isolated `micro_*` tables.
- Does not place orders and does not produce trading signals.

## Run

Run this worker with Node.js 22.4 or newer (the collector uses the native WebSocket client). Install the root project dependencies, then set:

```bash
MICRO_SYMBOLS=BTCUSDT,ETHUSDT
MICRO_DB_URL=file:./microstructure-lab.db
MICRO_HEALTH_PORT=8787
MICRO_HEALTH_HOST=127.0.0.1
```

For persistent status storage, explicitly set `MICRO_DB_URL` to a **dedicated** libSQL/Turso database URL and `MICRO_DB_AUTH_TOKEN` to its token. The collector does not fall back to WhaleGlass's existing `TURSO_DATABASE_URL`, preventing accidental writes into the current application database. Raw gzip files are written under `MICRO_DATA_DIR` and **must be placed on a persistent volume** in production. Do not use an ephemeral serverless filesystem for research archives.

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
- Raw events are queued and appended in bounded gzip-compressed NDJSON chunks. If the queue reaches its hard limit, the service invalidates the book instead of silently dropping data.

## Known limits before research use

- Snapshot depth is capped at 1,000 levels per side by this first implementation. Levels outside the snapshot are not known until they change.
- Daily gzip archives grow continuously. Add retention, backup, free-disk monitoring, and archive upload/rotation policy before running long-term.
- Gzip files contain concatenated gzip members with newline-delimited JSON records; use a multi-member gzip reader when replaying them.
- The current service records order-book updates but does not yet compute OFI, Micro-Price, labels, or 5-minute entry outcomes.
- The HTTP status endpoint binds to `127.0.0.1` by default. Only change `MICRO_HEALTH_HOST` to a private interface when needed; do not expose it publicly without authentication.
- This code has not yet been run against live Binance streams or a configured database. Treat it as an implementation draft until tests and a paper-data soak test pass.
