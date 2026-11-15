import { createClient } from '@libsql/client';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createBookState, loadSnapshot, applyFuturesDepthEvent, bookSummary } from './book.mjs';

const SYMBOLS = (process.env.MICRO_SYMBOLS || 'BTCUSDT,ETHUSDT')
  .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const WS_URL = 'wss://fstream.binance.com/stream?streams=' +
  SYMBOLS.map((s) => s.toLowerCase() + '@depth@100ms').join('/');
const REST_BASE = process.env.BINANCE_FUTURES_REST_URL || 'https://fapi.binance.com';
const SNAPSHOT_LIMIT = Math.min(1000, Math.max(100, Number(process.env.MICRO_SNAPSHOT_LIMIT || 1000)));
const HEALTH_PORT = Number(process.env.MICRO_HEALTH_PORT || 8787);
const HEALTH_HOST = process.env.MICRO_HEALTH_HOST || '127.0.0.1';
const FLUSH_INTERVAL_MS = 500;
const MAX_PENDING_EVENTS = 25000;
const SNAPSHOT_INTERVAL_MS = 60000;
const DATA_DIR = process.env.MICRO_DATA_DIR || './data/microstructure';
const STALE_AFTER_MS = 3000;

const dbUrl = process.env.MICRO_DB_URL || 'file:./microstructure-lab.db';
const dbToken = process.env.MICRO_DB_AUTH_TOKEN;
const db = createClient({ url: dbUrl, ...(dbToken ? { authToken: dbToken } : {}) });

const books = new Map(SYMBOLS.map((symbol) => [symbol, createBookState(symbol)]));
const buffers = new Map(SYMBOLS.map((symbol) => [symbol, []]));
const pendingEvents = [];
const lastPersistedSnapshot = new Map();
let ws;
let shuttingDown = false;
let reconnectAttempt = 0;
let flushRunning = false;
const syncInFlight = new Set();

const now = () => Date.now();
const log = (level, message, extra = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), level, message, ...extra }));

async function initDatabase() {
  await mkdir(DATA_DIR, { recursive: true });
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
    await db.execute(statement);
  }
}

async function fetchSnapshot(symbol) {
  const url = new URL('/fapi/v1/depth', REST_BASE);
  url.searchParams.set('symbol', symbol);
  url.searchParams.set('limit', String(SNAPSHOT_LIMIT));
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Snapshot HTTP ' + response.status + ' for ' + symbol);
  return response.json();
}

function queueEvent(symbol, event, receivedAt) {
  if (pendingEvents.length >= MAX_PENDING_EVENTS) {
    const book = books.get(symbol);
    book.state = 'invalid';
    book.reason = 'STORAGE_BACKPRESSURE';
    book.gapCount += 1;
    void persistStatus(book).catch((error) => log('error', 'status_persist_failed', { error: String(error) }));
    throw new Error('Storage queue limit reached; refusing to silently drop depth events');
  }
  pendingEvents.push({
    symbol,
    U: Number(event.U),
    u: Number(event.u),
    pu: Number(event.pu),
    E: Number(event.E) || null,
    T: Number(event.T) || null,
    receivedAt,
    payload: JSON.stringify(event),
  });
}

function setInvalid(book, reason) {
  book.state = 'invalid';
  book.reason = reason;
  book.gapCount += 1;
  void persistStatus(book).catch((error) => log('error', 'status_persist_failed', { error: String(error) }));
}

async function persistStatus(book) {
  const s = bookSummary(book);
  await db.execute({
    sql: `INSERT INTO micro_book_status (
      symbol,state,reason,last_update_id,last_event_time_ms,last_transaction_time_ms,
      last_received_at_ms,snapshot_at_ms,best_bid,best_bid_qty,best_ask,best_ask_qty,
      spread,applied_events,gap_count,updated_at_ms
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(symbol) DO UPDATE SET
      state=excluded.state, reason=excluded.reason, last_update_id=excluded.last_update_id,
      last_event_time_ms=excluded.last_event_time_ms,
      last_transaction_time_ms=excluded.last_transaction_time_ms,
      last_received_at_ms=excluded.last_received_at_ms, snapshot_at_ms=excluded.snapshot_at_ms,
      best_bid=excluded.best_bid, best_bid_qty=excluded.best_bid_qty,
      best_ask=excluded.best_ask, best_ask_qty=excluded.best_ask_qty, spread=excluded.spread,
      applied_events=excluded.applied_events, gap_count=excluded.gap_count,
      updated_at_ms=excluded.updated_at_ms`,
    args: [s.symbol,s.state,s.reason,s.lastUpdateId,s.lastEventTime,s.lastTransactionTime,
      s.lastReceivedAt,s.snapshotAt,s.bestBid,s.bestBidQty,s.bestAsk,s.bestAskQty,
      s.spread === null ? null : String(s.spread),s.appliedEvents,s.gapCount,now()],
  });
}

async function persistSnapshot(book, force = false) {
  if (book.lastUpdateId === null) return;
  const last = lastPersistedSnapshot.get(book.symbol) || 0;
  if (!force && now() - last < SNAPSHOT_INTERVAL_MS) return;
  const valid = book.state === 'valid';
  const bids = [...book.bids.entries()];
  const asks = [...book.asks.entries()];
  await db.execute({
    sql: `INSERT INTO micro_book_snapshots
      (symbol,last_update_id,event_time_ms,received_at_ms,bids_json,asks_json,valid,reason)
      VALUES (?,?,?,?,?,?,?,?)`,
    args: [book.symbol,book.lastUpdateId,book.lastEventTime,book.lastReceivedAt ?? now(),
      JSON.stringify(bids),JSON.stringify(asks),valid ? 1 : 0,book.reason],
  });
  lastPersistedSnapshot.set(book.symbol, now());
}

async function flushEvents() {
  if (flushRunning || pendingEvents.length === 0) return;
  flushRunning = true;
  const batch = pendingEvents.splice(0, 1000);
  try {
    const byDay = new Map();
    for (const event of batch) {
      const day = new Date(event.receivedAt).toISOString().slice(0, 10);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(event);
    }
    const groups = [...byDay.entries()];
    for (let i = 0; i < groups.length; i += 1) {
      const [day, events] = groups[i];
      const lines = events.map((e) => JSON.stringify({
        symbol: e.symbol, U: e.U, u: e.u, pu: e.pu, E: e.E, T: e.T,
        receivedAt: e.receivedAt, event: JSON.parse(e.payload),
      })).join('\n') + '\n';
      const filePath = join(DATA_DIR, `depth-events-${day}.ndjson.gz`);
      // Each group is appended once. If a later day fails, only uncommitted groups are re-queued.
      try {
        await appendFile(filePath, gzipSync(Buffer.from(lines)));
      } catch (error) {
        pendingEvents.unshift(...groups.slice(i).flatMap(([, remaining]) => remaining));
        throw error;
      }
    }
  } catch (error) {
    pendingEvents.unshift(...batch);
    log('error', 'event_persist_failed', { error: String(error), pending: pendingEvents.length });
  } finally {
    flushRunning = false;
  }
}

async function syncBook(symbol) {
  const book = books.get(symbol);
  const buffer = buffers.get(symbol);
  book.state = 'warming';
  book.reason = 'FETCHING_SNAPSHOT';
  await persistStatus(book);
  const snapshot = await fetchSnapshot(symbol);
  loadSnapshot(book, snapshot, now());

  // Futures streams expose pu. The first usable update must bridge the snapshot
  // (U <= snapshot ID <= u); subsequent events are chained by pu.
  let start = buffer.findIndex((event) => {
    const U = Number(event.U), u = Number(event.u), pu = Number(event.pu);
    return u > book.lastUpdateId && U <= book.lastUpdateId;
  });

  if (start < 0) {
    const newest = buffer.at(-1);
    if (!newest || Number(newest.U) <= book.lastUpdateId) {
      book.reason = 'WAITING_FOR_BRIDGING_EVENT';
      await persistStatus(book);
      return false;
    }
    book.reason = 'SNAPSHOT_TOO_OLD_RETRY';
    await persistStatus(book);
    return false;
  }

  const replay = buffer.splice(start);
  for (const event of replay) {
    const result = applyFuturesDepthEvent(book, event, event.__receivedAt || now());
    if (result.invalid) {
      setInvalid(book, result.reason);
      buffer.length = 0;
      buffer.push(...replay.slice(-1000));
      log('warn', 'book_resync_required', { symbol, reason: result.reason, updateId: book.lastUpdateId });
      return false;
    }
  }
  book.state = 'valid';
  book.reason = null;
  await persistSnapshot(book, true);
  await persistStatus(book);
  log('info', 'book_synchronized', { symbol, updateId: book.lastUpdateId, levels: { bids: book.bids.size, asks: book.asks.size } });
  return true;
}

function requestSync(symbol) {
  if (syncInFlight.has(symbol) || shuttingDown) return;
  syncInFlight.add(symbol);
  void syncBook(symbol)
    .catch((error) => {
      const book = books.get(symbol);
      book.state = 'invalid';
      book.reason = 'SNAPSHOT_FETCH_FAILED';
      void persistStatus(book).catch((persistError) => log('error', 'status_persist_failed', { error: String(persistError) }));
      log('error', 'resync_failed', { symbol, error: String(error) });
    })
    .finally(() => syncInFlight.delete(symbol));
}

function handleDepthEvent(event) {
  const symbol = String(event.s || '').toUpperCase();
  const book = books.get(symbol);
  if (!book) return;
  const receivedAt = now();
  queueEvent(symbol, event, receivedAt);

  if (book.state !== 'valid') {
    const buffer = buffers.get(symbol);
    event.__receivedAt = receivedAt;
    buffer.push(event);
    if (buffer.length > 5000) buffer.splice(0, buffer.length - 5000);
    if (book.state === 'stale' || book.state === 'invalid') requestSync(symbol);
    return;
  }

  const result = applyFuturesDepthEvent(book, event, receivedAt);
  if (result.invalid) {
    setInvalid(book, result.reason);
    const buffer = buffers.get(symbol);
    buffer.length = 0;
    event.__receivedAt = receivedAt;
    buffer.push(event);
    log('warn', 'book_invalidated', { symbol, reason: result.reason, updateId: book.lastUpdateId });
    requestSync(symbol);
  }
}

function connect() {
  if (shuttingDown) return;
  if (!globalThis.WebSocket) throw new Error('Node.js 22.4+ with native WebSocket is required');
  ws = new globalThis.WebSocket(WS_URL);
  ws.addEventListener('open', () => {
    reconnectAttempt = 0;
    log('info', 'websocket_connected', { symbols: SYMBOLS, streams: WS_URL });
    for (const symbol of SYMBOLS) requestSync(symbol);
  });
  ws.addEventListener('message', (messageEvent) => {
    try {
      const message = JSON.parse(String(messageEvent.data));
      const event = message.data || message;
      if (event.e === 'depthUpdate') handleDepthEvent(event);
    } catch (error) {
      log('error', 'websocket_message_error', { error: String(error) });
    }
  });
  ws.addEventListener('error', (error) => log('error', 'websocket_error', { error: String(error.message || error) }));
  ws.addEventListener('close', (closeEvent) => {
    log('warn', 'websocket_closed', { code: closeEvent.code, reason: closeEvent.reason });
    for (const book of books.values()) {
      book.state = 'invalid';
      book.reason = 'WEBSOCKET_DISCONNECTED';
      buffers.get(book.symbol).length = 0;
      void persistStatus(book).catch((error) => log('error', 'status_persist_failed', { error: String(error) }));
    }
    if (!shuttingDown) {
      const delay = Math.min(30000, 1000 * (2 ** Math.min(reconnectAttempt++, 5)));
      setTimeout(connect, delay);
    }
  });
}

function startHealthServer() {
  const server = createServer((req, res) => {
    if (req.url !== '/health' && req.url !== '/status') {
      res.writeHead(404).end('not found');
      return;
    }
    const payload = {
      service: 'whaleglass-microstructure-collector',
      status: [...books.values()].every((b) => b.state === 'valid') ? 'healthy' : 'degraded',
      pendingEvents: pendingEvents.length,
      symbols: [...books.values()].map(bookSummary),
    };
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  });
  server.listen(HEALTH_PORT, HEALTH_HOST, () => log('info', 'health_server_listening', { host: HEALTH_HOST, port: HEALTH_PORT }));
  return server;
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'shutdown', { signal });
  if (ws && ws.readyState === globalThis.WebSocket.OPEN) ws.close();
  const deadline = Date.now() + 5000;
  while (pendingEvents.length && Date.now() < deadline) {
    await flushEvents();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const book of books.values()) {
    try { await persistSnapshot(book, true); await persistStatus(book); } catch (error) {
      log('error', 'shutdown_persist_failed', { symbol: book.symbol, error: String(error) });
    }
  }
  await db.close();
  process.exit(0);
}

async function main() {
  if (!SYMBOLS.length) throw new Error('MICRO_SYMBOLS must contain at least one symbol');
  await initDatabase();
  startHealthServer();
  setInterval(() => void flushEvents(), FLUSH_INTERVAL_MS);
  setInterval(() => {
    for (const book of books.values()) {
      if (book.state !== 'valid' && buffers.get(book.symbol).length > 0) requestSync(book.symbol);
      if (book.state === 'valid' && book.lastReceivedAt && now() - book.lastReceivedAt > STALE_AFTER_MS) {
        book.state = 'stale';
        book.reason = 'DEPTH_STREAM_STALE';
        void persistStatus(book).catch((error) => log('error', 'status_persist_failed', { error: String(error) }));
      } else if (book.state === 'valid') {
        void persistSnapshot(book).catch((error) => log('error', 'snapshot_persist_failed', { error: String(error) }));
        void persistStatus(book).catch((error) => log('error', 'status_persist_failed', { error: String(error) }));
      }
    }
  }, 1000);
  connect();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

main().catch((error) => {
  log('fatal', 'collector_start_failed', { error: String(error) });
  process.exit(1);
});
