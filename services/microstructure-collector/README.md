# WhaleGlass Microstructure Collector

Standalone, research-only collector for Binance USDⓈ-M Futures diff-depth events. It is intentionally not a Vercel Function: the WebSocket process must remain alive and reconnect independently.

## Scope

- Default symbols: BTCUSDT and ETHUSDT.
- Stream: `<symbol>@depth@100ms` on `wss://fstream.binance.com`.
- Snapshot: `GET https://fapi.binance.com/fapi/v1/depth`.
- Reconstructs a local book and validates Futures update continuity using `pu`.
- Archives raw depth events as daily gzip-compressed NDJSON files on a persistent worker volume.
- Stores periodic book snapshots and per-symbol validity status in isolated `micro_*` tables.
- Replays archived events deterministically into event-level OFI and top-of-book features.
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

## Replay and features

After raw archives and valid database snapshots exist, replay a time range using Unix epoch milliseconds:

```bash
npm run replay:microstructure -- --symbol BTCUSDT --from 1794700800000 --to 1794704400000 --window-ms 60000
```

The replay chooses the latest valid local-book snapshot at or before `--from`, then applies archived depth events in receive-time order. A sequence gap stops the replay; it is never patched or interpolated. The output is newline-delimited JSON with one row per applied depth event.

Feature definitions:

- `bidFlow` and `askFlow`: best-queue event contributions using the Cont-Kukanov-Stoikov OFI event definition.
- `ofi = bidFlow + askFlow`.
- `mid = (bestBid + bestAsk) / 2`.
- `imbalance = (bestBidQty - bestAskQty) / (bestBidQty + bestAskQty)`.
- `microPrice = (bestAsk * bestBidQty + bestBid * bestAskQty) / (bestBidQty + bestAskQty)`. This is a weighted-mid baseline, not the full predictive Micro-Price model from Stoikov (2018).
- `normalizedOfi = rollingSumOfi / rollingMeanTopDepth`, with event-level mean top depth over `--window-ms`. This is an explicit research normalization choice, not a universal OFI standard.

The replay emits feature rows only. A separate label-builder creates forward-return targets without adding future values to the feature fields. It selects the first valid observation at or after `receivedAt + horizon`; if that observation arrives later than `--max-lag-ms`, the label is null rather than interpolated or silently stretched. The default horizon is 300,000 ms and default maximum observation lag is 1,000 ms. This is an observed-quote label, not a guaranteed executable fill price. Transaction-cost-adjusted returns, fitted predictions, and backtest statistics remain separate stages.

## Five-minute forward labels

After replay creates a feature NDJSON file, generate labels separately:

```bash
npm run label:microstructure -- --input ./data/microstructure/features-BTCUSDT.ndjson --output ./data/microstructure/labels-BTCUSDT-5m.ndjson --horizon-ms 300000 --max-lag-ms 1000
```

For each feature row at receive time `t`, the target is:

```
target_time = t + 300000
forward_return = ln(mid_at_first_observation_at_or_after_target_time / mid_at_t)
```

The first valid observation at or after the target is accepted only when its delay is at most `max-lag-ms`. Otherwise `forwardReturn` is `null`. The output retains the original feature columns and adds label metadata; future mid/return values are target fields only and must never be fed into model inputs. Rows must be sorted by `receivedAt`. The default 1,000 ms tolerance is a configurable data-quality gate, not a claim that every market has adequate quote density. The label is a future observed mid-price, not a tradable fill.

## Chronological dataset split

After labels are generated, split by elapsed time rather than random row shuffling:

```bash
npm run split:microstructure -- --input ./data/microstructure/labels-BTCUSDT-5m.ndjson --output ./data/microstructure/split-BTCUSDT-5m.ndjson --train-fraction 0.6 --validation-fraction 0.2 --embargo-ms 300000
```

The default is chronological 60/20/20. Training rows are purged when their forward target time reaches the validation boundary; validation rows are purged when their target reaches the test boundary. A 300,000 ms embargo after each boundary is applied by default. Rows with null or invalid labels are excluded from a split and counted. The output records each row's split or purge reason and prints counts. This is a dataset-preparation step only; it does not fit a model or report predictive performance.

## Cost-aware model duel

The replay feature stream now includes two past-only inputs for Model D:

- `momentum60s`: log return from the latest observed mid at or before the trailing 60-second anchor to the current mid.
- `volatility60s`: square root of the sum of squared event-to-event log returns inside the trailing window. This is event-sampled realized volatility and is sensitive to update intensity; retain event-rate context and do not compare blindly across feeds.

Run the four-model comparison after labels and chronological splits:

```bash
npm run duel:microstructure -- \
  --input ./data/microstructure/split-BTCUSDT-5m.ndjson \
  --output ./data/microstructure/model-duel-BTCUSDT.json \
  --fee-bps-per-side 0 \
  --slippage-bps-per-side 0 \
  --spread-bps-round-trip 0 \
  --impact-bps-round-trip 0 \
  --min-edge-bps 0 \
  --min-trade-gap-ms 300000
```

**The zero values above are placeholders for command syntax only, not recommended fee assumptions.** Replace every cost with measured exchange/account values or a documented conservative estimate before interpreting results. The CLI refuses to run if any cost field is omitted. Define slippage excluding separately entered spread and impact, and define impact excluding any amount already included in slippage, otherwise costs will be double-counted. Round-trip modeled cost is:

```
cost_bps = 2 * fee_per_side + 2 * slippage_per_side + spread_round_trip + impact_round_trip
```

The harness fits four OLS models with ridge regularization: A (normalized OFI), B (relative weighted-mid gap), C (A+B), and D (C+60-second momentum+60-second realized volatility). Feature scaling and coefficients are fitted on Train only. Validation and Test are held out. The entry proxy trades only when absolute predicted return exceeds modeled round-trip costs plus `min-edge-bps`. A per-symbol minimum entry gap defaults to 300,000 ms to avoid overlapping five-minute outcome windows.

The JSON report includes MAE, RMSE, directional accuracy, R-squared, trade count, coverage, net win rate, mean/total gross and net bps, profit factor, and maximum drawdown. This is still a research proxy: labels use observed mid prices, not executable fills; the OLS output is not a probability; spread/slippage/impact are user-supplied assumptions; and event-sampled volatility depends on feed event rate. It does not simulate queue position, partial fills, funding, latency, or market impact beyond the explicit configured cost terms. Do not treat results as live PnL.


## Quote-side execution replay

The replay output already contains `bestBid` and `bestAsk` for each depth event. The execution simulator consumes a **scored quote NDJSON** file with those fields plus a `signal` field (`LONG`, `SHORT`, positive numeric prediction, or negative numeric prediction). It deliberately does not invent or fit a signal: create the scored file from an out-of-sample model prediction or an explicitly defined research rule.

Example:

```bash
npm run execution:microstructure -- \
  --input ./data/microstructure/scored-BTCUSDT.ndjson \
  --output ./data/microstructure/execution-BTCUSDT.json \
  --signal-field signal \
  --horizon-ms 300000 \
  --latency-ms 100 \
  --max-entry-lag-ms 1000 \
  --max-exit-lag-ms 1000 \
  --fee-bps-per-side 0 \
  --slippage-bps-per-side 0 \
  --min-trade-gap-ms 300000
```

The zero cost values are syntax placeholders only. Supply the actual account fee tier and conservative, separately measured additional slippage before interpreting the output. The simulator uses the first quote at or after signal time plus configured latency. LONG enters at ask and exits at bid; SHORT enters at bid and exits at ask. The holding horizon begins at the observed entry quote, then the first quote at or after entry plus horizon is selected within the exit-lag tolerance.

Because the simulator crosses the bid/ask on both sides, **spread is already included in the gross return**. Do not subtract a separate spread cost again. Net return subtracts two fee sides and two additional slippage sides. Market impact is not independently modeled and must not be hidden inside a second cost term if it already appears in slippage.

The simulator reports each trade's signal/entry/exit timestamps, quote prices, quote lags, gross bps, fee, slippage, and net bps, plus skipped-signal reasons and summary metrics. It applies a one-position-at-a-time filter. This is still an optimistic top-of-book touch proxy, not a guaranteed fill: queue position, available executable size, partial fills, order-book walking, funding, and market impact are not modeled. It also does not yet consume Model Duel's fitted predictions automatically; the `signal` column must be supplied in the scored input file. No real-data execution result is claimed until the collector has run and the scored quote file has been generated and audited.

Unit tests for LONG/SHORT quote-side selection, fees, missing quotes, and spread double-counting are included in `npm run test:microstructure`.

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
- The collector records raw order-book updates. Offline replay computes event-level OFI, weighted-mid baseline, and past-only 60-second momentum/realized-volatility features. Separate CLIs create forward labels, chronological splits, four-model cost-aware research reports, and a quote-side execution replay. Full predictive Micro-Price estimation and live trading remain out of scope.
- The HTTP status endpoint binds to `127.0.0.1` by default. Only change `MICRO_HEALTH_HOST` to a private interface when needed; do not expose it publicly without authentication.
- This code has not yet been run against live Binance streams or a configured database. Treat it as an implementation draft until tests and a paper-data soak test pass.
