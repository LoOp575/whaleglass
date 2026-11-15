import { createClient } from '@libsql/client';
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, mkdir } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { createBookState, loadSnapshot, applyFuturesDepthEvent } from './book.mjs';
import { bestBidAsk } from './book.mjs';
import { createOfiWindow, topOfBookFeatures, eventOfi, pushOfiWindow } from './ofi.mjs';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const symbol = String(arg('symbol', 'BTCUSDT')).toUpperCase();
const from = Number(arg('from'));
const to = Number(arg('to'));
const windowMs = Number(arg('window-ms', '60000'));
const dataDir = process.env.MICRO_DATA_DIR || './data/microstructure';
const dbUrl = process.env.MICRO_DB_URL || 'file:./microstructure-lab.db';
const dbToken = process.env.MICRO_DB_AUTH_TOKEN;
const outPath = arg('out', join(dataDir, `features-${symbol}-${from}-${to}.ndjson`));

if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= from) {
  throw new Error('Provide --from and --to as Unix epoch milliseconds, with to > from');
}
if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('--window-ms must be positive');

const db = createClient({ url: dbUrl, ...(dbToken ? { authToken: dbToken } : {}) });
const snapshotResult = await db.execute({
  sql: `SELECT last_update_id, received_at_ms, bids_json, asks_json
        FROM micro_book_snapshots
        WHERE symbol = ? AND valid = 1 AND received_at_ms <= ?
        ORDER BY received_at_ms DESC LIMIT 1`,
  args: [symbol, from],
});
const snapshotRow = snapshotResult.rows[0];
if (!snapshotRow) throw new Error(`No valid snapshot for ${symbol} at or before requested start time`);

const book = createBookState(symbol);
loadSnapshot(book, {
  lastUpdateId: Number(snapshotRow.last_update_id),
  bids: JSON.parse(String(snapshotRow.bids_json)),
  asks: JSON.parse(String(snapshotRow.asks_json)),
}, Number(snapshotRow.received_at_ms));
book.state = 'valid';
book.reason = null;

const window = createOfiWindow(windowMs);
const startDay = new Date(Number(snapshotRow.received_at_ms)).toISOString().slice(0, 10);
const endDay = new Date(to).toISOString().slice(0, 10);
await mkdir(dataDir, { recursive: true });
const dayFiles = (await readdir(dataDir))
  .filter((name) => /^depth-events-[0-9]{4}-[0-9]{2}-[0-9]{2}\.ndjson\.gz$/.test(name))
  .filter((name) => {
    const day = name.slice('depth-events-'.length, 'depth-events-'.length + 10);
    return day >= startDay && day <= endDay;
  })
  .sort();

await mkdir(dataDir, { recursive: true });
const output = createWriteStream(outPath, { flags: 'w' });
let seen = 0, emitted = 0, ignored = 0;
const history = [];
let previousReceivedAt = Number(snapshotRow.received_at_ms);

for (const filename of dayFiles) {
  const input = createInterface({
    input: createReadStream(join(dataDir, filename)).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  for await (const line of input) {
    if (!line) continue;
    const record = JSON.parse(line);
    if (record.symbol !== symbol) continue;
    const receivedAt = Number(record.receivedAt);
    if (receivedAt <= Number(snapshotRow.received_at_ms) || receivedAt > to) continue;
    if (receivedAt < previousReceivedAt) throw new Error('Raw archive timestamps are not monotonic');
    previousReceivedAt = receivedAt;
    seen += 1;

    const event = record.event;
    const previous = bestBidAsk(book);
    const applied = applyFuturesDepthEvent(book, event, receivedAt);
    if (applied.invalid) {
      throw new Error(`Replay stopped at update ${event.u}: ${applied.reason}. Data segment is invalid; do not bridge over it.`);
    }
    if (applied.ignored) {
      ignored += 1;
      continue;
    }
    const current = bestBidAsk(book);
    const flow = eventOfi(previous, current);
    const after = topOfBookFeatures(book);
    const rolling = pushOfiWindow(window, receivedAt, flow.ofi, after.topDepth);

    // Past-only 60-second features. Realized volatility is event-sampled
    // and therefore must be interpreted with event-rate context.
    const previousMid = history.length ? history[history.length - 1].mid : after.mid;
    const eventReturn = Math.log(after.mid / previousMid);
    history.push({ receivedAt, mid: after.mid, eventReturn });
    const cutoff60s = receivedAt - 60000;
    while (history.length > 1 && history[1].receivedAt <= cutoff60s) history.shift();
    const anchor = history[0];
    const momentum60s = anchor && anchor.receivedAt < receivedAt
      ? Math.log(after.mid / anchor.mid)
      : 0;
    const volatility60s = Math.sqrt(history.slice(1).reduce((sum, item) => sum + item.eventReturn * item.eventReturn, 0));

    if (receivedAt >= from) {
      const row = {
        symbol,
        eventTime: Number(event.E) || null,
        transactionTime: Number(event.T) || null,
        receivedAt,
        updateId: Number(event.u),
        ...after,
        momentum60s,
        volatility60s,
        bidFlow: flow.bidFlow,
        askFlow: flow.askFlow,
        ofi: flow.ofi,
        ...rolling,
      };
      if (!output.write(JSON.stringify(row) + String.fromCharCode(10))) {
        await new Promise((resolve) => output.once('drain', resolve));
      }
      emitted += 1;
    }
  }
}
await new Promise((resolve, reject) => output.end(resolve).on('error', reject));
await db.close();
console.log(JSON.stringify({
  symbol, from, to, windowMs, snapshotUpdateId: Number(snapshotRow.last_update_id),
  snapshotReceivedAt: Number(snapshotRow.received_at_ms), files: dayFiles.length,
  rawEventsReplayed: seen, ignoredEvents: ignored, featureRowsWritten: emitted,
  output: outPath,
}));
