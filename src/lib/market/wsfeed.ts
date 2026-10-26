/**
 * wsfeed — WebSocket Binance Futures (wss://fstream.binance.com):
 * - aggTrade per koin watchlist  → deteksi CETAKAN WHALE (block trade USD)
 * - !forceOrder@arr              → LIKUIDASI real-time semua pasar
 *
 * Stream WS TIDAK kena rate-limit REST, jadi data real-time tetap mengalir
 * bahkan saat IP kena cooldown — mematikan masalah ban untuk sinyal real-time.
 * Tidak menggunakan @ts-ignore; payload diparse aman sebagai record umum.
 */
import { emitAlert, memCool } from "./alerts";
import { getAggTrades } from "./binance";
import {
  LIQ_ALERT_USD,
  LIQ_RECORD_USD,
  PRINT_ALERT_USD,
  PRINT_RECORD_USD,
  SEED,
  TAPE_WINDOW_MS,
} from "./constants";
import { fmtPrice, fmtUsd } from "./format";
import { type AlertItem } from "./store";

export interface TapePrint {
  symbol: string;
  t: number; // ms epoch
  side: "buy" | "sell"; // arah taker
  usd: number;
  price: number;
}

export interface TapeLiq {
  symbol: string;
  t: number;
  side: "long" | "short"; // posisi yang dilikuidasi
  usd: number;
  price: number;
}

interface TapeState {
  started: boolean;
  version?: number; // guard wiring saat modul hot-reload (state global lama)
  ws?: WebSocket;
  status: "connecting" | "open" | "closed";
  openedAt: number;
  msgs: number;
  attempt: number;
  lastMsgAt: number;
  mode: "ws" | "rest" | "off"; // sumber data aktif untuk tape
  restBlockedUntil?: number; // fallback REST gagal ban → jeda 10 mnt sebelum coba lagi
  lastRestAt?: number; // throttle langkah REST request-driven (serverless)
  cursor: number; // round-robin watchlist utk fallback REST
  lastId: Map<string, number>; // aggTrade id terproses per simbol (anti duplikat REST)
  prints: Map<string, TapePrint[]>; // per simbol, jendela 30 mnt
  recent: TapePrint[]; // cetakan terbaru lintas koin (max 60)
  liqs: TapeLiq[]; // likuidasi terbaru (max 100)
}

const g = globalThis as unknown as { __wg_tape4?: TapeState };

const WSFEED_VERSION = 4;

function tape(): TapeState {
  if (!g.__wg_tape4) {
    g.__wg_tape4 = {
      started: false,
      status: "closed",
      openedAt: 0,
      msgs: 0,
      attempt: 0,
      lastMsgAt: 0,
      mode: "off",
      cursor: 0,
      lastId: new Map(),
      prints: new Map(),
      recent: [],
      liqs: [],
    };
  }
  const st = g.__wg_tape4;
  // migrasi state global yang dibuat modul versi lama (hot reload)
  if (!st.lastId) st.lastId = new Map();
  if (!st.prints) st.prints = new Map();
  if (!st.recent) st.recent = [];
  if (!st.liqs) st.liqs = [];
  if (!st.mode) st.mode = "off";
  if (!st.cursor) st.cursor = 0;
  if (!st.lastMsgAt) st.lastMsgAt = 0;
  if (!st.lastRestAt) st.lastRestAt = 0;
  return st;
}

function recordPrint(p: TapePrint) {
  const st = tape();
  const arr = st.prints.get(p.symbol) ?? [];
  arr.push(p);
  const cut = p.t - TAPE_WINDOW_MS;
  while (arr.length && arr[0].t < cut) arr.shift();
  st.prints.set(p.symbol, arr);
  st.recent.unshift(p);
  if (st.recent.length > 60) st.recent.length = 60;
}

function alertPrint(p: TapePrint) {
  const a: Omit<AlertItem, "id"> = {
    symbol: p.symbol,
    type: "whale_print",
    side: p.side === "buy" ? "long" : "short",
    usd: Math.round(p.usd),
    price: p.price,
    ts: Math.floor(p.t / 1000),
    text: `Cetakan whale ${p.side === "buy" ? "BELI" : "JUAL"} ${fmtUsd(p.usd)} sekali eksekusi @ ${fmtPrice(p.price)}`,
  };
  emitAlert(a, `${p.symbol}:whale_print:${p.t}`, { cooldownSec: 0 }).catch(() => {});
}

function alertLiq(l: TapeLiq) {
  const a: Omit<AlertItem, "id"> = {
    symbol: l.symbol,
    type: "whale_liq",
    side: l.side,
    usd: Math.round(l.usd),
    price: l.price,
    ts: Math.floor(l.t / 1000),
    text: `Likuidasi ${l.side === "long" ? "LONG" : "SHORT"} ${fmtUsd(l.usd)} @ ${fmtPrice(l.price)}`,
  };
  // side pada alert ini berarti posisi yang dilikuidasi, bukan arah trade.
  emitAlert(a, `${l.symbol}:whale_liq:${l.t}`, { cooldownSec: 0 }).catch(() => {});
}

function handleAggTrade(d: Record<string, unknown>) {
  const symbol = String(d.s ?? "");
  if (!symbol) return;
  const price = parseFloat(String(d.p ?? "0"));
  const qty = parseFloat(String(d.q ?? "0"));
  if (!isFinite(price) || !isFinite(qty)) return;
  const usd = price * qty;
  if (usd < PRINT_RECORD_USD) return;
  const p: TapePrint = {
    symbol,
    t: Number(d.T ?? Date.now()),
    side: d.m === true ? "sell" : "buy", // m=true → taker jual
    usd,
    price,
  };
  recordPrint(p);
  if (usd >= PRINT_ALERT_USD && memCool(`${symbol}:print`, 3 * 60_000)) {
    alertPrint(p);
  }
}

function handleForceOrder(d: Record<string, unknown>) {
  const o = d.o as Record<string, unknown> | undefined;
  if (!o) return;
  const symbol = String(o.s ?? "");
  const price = parseFloat(String(o.ap ?? o.p ?? "0"));
  const qty = parseFloat(String(o.z ?? o.q ?? "0"));
  if (!symbol || !isFinite(price) || !isFinite(qty)) return;
  const usd = price * qty;
  if (usd < LIQ_RECORD_USD) return;
  const l: TapeLiq = {
    symbol,
    t: Number(o.T ?? Date.now()),
    side: o.S === "SELL" ? "long" : "short", // order likuidasi SELL = posisi long yang dilikuidasi
    usd,
    price,
  };
  const st = tape();
  st.liqs.unshift(l);
  if (st.liqs.length > 100) st.liqs.length = 100;
  if (usd >= LIQ_ALERT_USD && memCool(`${symbol}:liq`, 5 * 60_000)) {
    alertLiq(l);
  }
}

function connect() {
  const st = tape();
  if (st.ws && (st.ws.readyState === 0 || st.ws.readyState === 1)) return;
  const streams = SEED.map((s) => `${s.toLowerCase()}@aggTrade`).join("/");
  const url = `wss://fstream.binance.com/stream?streams=${streams}/!forceOrder@arr`;
  st.status = "connecting";
  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch {
    st.status = "closed";
    scheduleReconnect();
    return;
  }
  st.ws = ws;

  ws.onopen = () => {
    st.status = "open";
    st.openedAt = Date.now();
    st.attempt = 0;
  };
  ws.onmessage = (ev: MessageEvent) => {
    st.msgs += 1;
    st.lastMsgAt = Date.now();
    st.mode = "ws";
    try {
      const msg = JSON.parse(String(ev.data)) as {
        stream?: string;
        data?: Record<string, unknown>;
      };
      if (!msg.stream || !msg.data) return;
      if (msg.stream.endsWith("@aggTrade")) handleAggTrade(msg.data);
      else if (msg.stream.startsWith("!forceOrder")) handleForceOrder(msg.data);
    } catch {
      /* frame rusak — abaikan */
    }
  };
  ws.onclose = () => {
    st.status = "closed";
    scheduleReconnect();
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  };
}

function scheduleReconnect() {
  const st = tape();
  const delay = Math.min(60_000, 5_000 * Math.max(1, st.attempt + 1));
  st.attempt += 1;
  setTimeout(() => {
    try {
      connect();
    } catch {
      /* coba lagi pada close berikutnya */
    }
  }, delay);
}

/** Idempotent — dipanggil dari ensureScanner / /api/tape. */
export function ensureWsFeed() {
  const st = tape();
  if (st.started && st.version === WSFEED_VERSION) return;
  st.started = true;
  st.version = WSFEED_VERSION;
  if (process.env.VERCEL && process.env.WG_WS !== "1") {
    // Vercel serverless default: tanpa WS (menghindari instance selalu-on
    // untuk koneksi terbuka) — tape digerakkan REST via tapeRestStep().
    // Set env WG_WS=1 utk memaksa WS aktif (Pro/fluid selalu-warm).
    st.mode = "off";
    return;
  }
  connect();
  // Fallback REST: jika WS sunyi >60 dtk (mis. sandbox memblokir fstream),
  // potong aggTrades via REST round-robin 2 simbol/30 dtk. Self-probing:
  // coba langsung; kalau kena 418/429 baru jeda 10 mnt (aggTrades sering
  // tetap hidup walau endpoint /futures/data dibanned).
  setInterval(() => {
    const s = tape();
    if (s.mode === "ws" && s.status === "open" && Date.now() - s.lastMsgAt < 60_000) return;
    if (Date.now() < (s.restBlockedUntil ?? 0)) return;
    restTick().catch(() => {});
  }, 30_000);
  // cek pertama setelah 20 dtk (beri waktu WS mencoba dulu)
  setTimeout(() => {
    const s = tape();
    if (s.msgs === 0 && s.mode !== "ws") restTick().catch(() => {});
  }, 20_000);
}

async function restTick() {
  const st = tape();
  const batch = 2;
  for (let i = 0; i < batch; i++) {
    const symbol = SEED[st.cursor % SEED.length];
    st.cursor = (st.cursor + 1) % SEED.length;
    try {
      const trades = await getAggTrades(symbol, 500);
      const seen = st.lastId.get(symbol) ?? 0;
      let maxId = seen;
      for (const tr of trades) {
        if (tr.id <= seen) continue;
        if (tr.id > maxId) maxId = tr.id;
        const usd = tr.price * tr.qty;
        if (usd < PRINT_RECORD_USD) continue;
        const p: TapePrint = {
          symbol,
          t: tr.t,
          side: tr.takerBuyer ? "buy" : "sell",
          usd,
          price: tr.price,
        };
        recordPrint(p);
        if (usd >= PRINT_ALERT_USD && memCool(`${symbol}:print`, 3 * 60_000)) alertPrint(p);
      }
      st.lastId.set(symbol, maxId);
      st.mode = "rest";
      st.lastMsgAt = Date.now();
    } catch {
      /* gagal (mis. 418) — jeda 10 mnt, lalu probing lagi */
      st.restBlockedUntil = Date.now() + 10 * 60_000;
      st.mode = "off";
      return;
    }
  }
}

/** Satu langkah REST round-robin (request-driven — utk serverless Vercel). */
export async function tapeRestStep() {
  const st = tape();
  if (st.mode === "ws" && st.status === "open" && Date.now() - st.lastMsgAt < 60_000) return;
  if (Date.now() < (st.restBlockedUntil ?? 0)) return;
  if (Date.now() - (st.lastRestAt ?? 0) < 20_000) return;
  st.lastRestAt = Date.now();
  await restTick();
}

/** Snapshot agregat untuk UI: flow 30 mnt, cetakan & likuidasi terbaru, status WS. */
export function tapeSnapshot() {
  ensureWsFeed();
  const st = tape();
  const cut = Date.now() - TAPE_WINDOW_MS;
  let buy = 0;
  let sell = 0;
  let count = 0;
  for (const arr of st.prints.values()) {
    for (const p of arr) {
      if (p.t >= cut) {
        count += 1;
        if (p.side === "buy") buy += p.usd;
        else sell += p.usd;
      }
    }
  }
  const prints = [...st.recent].sort((a, b) => b.usd - a.usd).slice(0, 12);
  return {
    ws: {
      connected: st.status === "open",
      status: st.status,
      attempt: st.attempt,
      since: st.openedAt ? Math.floor(st.openedAt / 1000) : 0,
      msgs: st.msgs,
      symbols: SEED.length,
      src: st.mode,
    },
    flow30: { buy: Math.round(buy), sell: Math.round(sell), net: Math.round(buy - sell), count },
    prints,
    liqs: st.liqs.slice(0, 12),
  };
}
