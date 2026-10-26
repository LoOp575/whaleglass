/**
 * In-memory market store (global singleton across dev-server module reloads).
 * Holds latest board snapshots + short history per symbol + pump signals.
 */
import type { Ticker24 } from "./binance";

export interface Snap {
  symbol: string;
  price: number;
  ch24: number;
  wl: number; // whale (top-trader position) long %, 0-100
  cr: number; // crowd long %, 0-100
  gap: number; // |wl - cr|
  oi: number; // base units
  oiChg: number; // % change vs previous reading
  ts: number;
}

export interface PumpSig {
  symbol: string;
  risePct: number;
  price: number;
  low24: number;
  high24: number;
  ts: number;
  source: string; // catcher (3%, semua koin) | gate (2%, koin lolos gate)
}

export interface TrackEvt {
  name: string;
  meta: string;
  path: string;
  ts: number;
}

export interface AlertItem {
  id: string;
  symbol: string;
  type:
    | "whale_flip_long"
    | "whale_flip_short"
    | "whale_add"
    | "whale_cut"
    | "whale_entry"
    | "whale_print" // cetakan besar dari stream aggTrade (WS)
    | "whale_liq" // likuidasi dari !forceOrder (WS)
    | "whale_extreme_long" // z-score wl vs kebiasaan koin
    | "whale_extreme_short";
  text: string;
  side: "long" | "short" | "";
  usd: number | null; // nominal USD (print/liq/entry)
  price: number;
  ts: number;
}

interface Store {
  snaps: Map<string, Snap>;
  hist: Map<string, Snap[]>; // capped per-symbol history
  ticker: Map<string, Ticker24>;
  pump: PumpSig[];
  events: TrackEvt[];
  alerts: AlertItem[];
  symbols: string[];
  startedAt: number;
  scans: number;
  errs: number;
  lastTick: number;
  sweeping: boolean;
}

const g = globalThis as unknown as { __wg_store?: Store };

export function store(): Store {
  if (!g.__wg_store) {
    g.__wg_store = {
      snaps: new Map(),
      hist: new Map(),
      ticker: new Map(),
      pump: [],
      events: [],
      alerts: [],
      symbols: [],
      startedAt: Date.now(),
      scans: 0,
      errs: 0,
      lastTick: 0,
      sweeping: false,
    };
  }
  const st = g.__wg_store;
  // migrate stores created by older module versions (hot reload keeps globalThis)
  if (!st.alerts) st.alerts = [];
  if (!st.events) st.events = [];
  if (!st.pump) st.pump = [];
  // hot-reload migration: PumpSig lama tanpa source → catcher
  for (const p of st.pump) if (!p.source) p.source = "catcher";
  if (!st.snaps) st.snaps = new Map();
  if (!st.hist) st.hist = new Map();
  if (!st.ticker) st.ticker = new Map();
  if (!st.symbols) st.symbols = [];
  return st;
}

const HIST_MAX = 400;

export function pushSnap(s: Snap) {
  const st = store();
  const current = st.snaps.get(s.symbol);
  if (!current || s.ts >= current.ts) st.snaps.set(s.symbol, s);
  const h = st.hist.get(s.symbol) ?? [];
  const existingIdx = h.findIndex((x) => x.ts === s.ts);
  if (existingIdx >= 0) h[existingIdx] = s;
  else h.push(s);
  h.sort((a, b) => a.ts - b.ts);
  if (h.length > HIST_MAX) h.splice(0, h.length - HIST_MAX);
  st.hist.set(s.symbol, h);
  st.scans += 1;
}

/**
 * Gabungkan snapshot historis dari DB ke memory tanpa menghitungnya sebagai
 * scan baru. Dipakai instance dingin agar prev/z-score tidak mulai dari nol
 * dan tidak bergantung pada instance serverless yang kebetulan menjawab.
 */
export function mergeSnapHistory(symbol: string, rows: Snap[]) {
  if (!rows.length) return;
  const st = store();
  const byTs = new Map<number, Snap>();
  for (const row of rows) if (row.symbol === symbol) byTs.set(row.ts, row);
  for (const row of st.hist.get(symbol) ?? []) byTs.set(row.ts, row);
  const merged = [...byTs.values()].sort((a, b) => a.ts - b.ts).slice(-HIST_MAX);
  st.hist.set(symbol, merged);
  const latest = merged[merged.length - 1];
  const current = st.snaps.get(symbol);
  if (latest && (!current || latest.ts > current.ts)) st.snaps.set(symbol, latest);
}

/** Snapshot closest to 24h ago (for the "24h ago" board column). */
export function snap24hAgo(symbol: string): Snap | null {
  const h = store().hist.get(symbol);
  if (!h || h.length < 2) return null;
  const target = Date.now() / 1000 - 86400;
  let best: Snap | null = null;
  let bestDiff = Infinity;
  for (const s of h) {
    const d = Math.abs(s.ts - target);
    if (d < bestDiff) {
      bestDiff = d;
      best = s;
    }
  }
  return bestDiff < 3600 * 3 ? best : null;
}

export function pushPump(sig: PumpSig, opts?: { force?: boolean }) {
  const st = store();
  // dedupe memory 4j per (simbol, sumber) — kini hanya pengaman sekunder (mode
  // db-down / proses lama). Polisi utama anti-duplikat = episode guard DB
  // (episode.ts): keputusan final diteruskan dengan {force:true} agar
  // re-entry legit tidak tertelan. Catcher & gate = lintasan independen.
  if (!opts?.force) {
    const last = st.pump.find((p) => p.symbol === sig.symbol && p.source === sig.source);
    if (last && sig.ts - last.ts < 4 * 3600) return false;
  }
  st.pump.unshift(sig);
  if (st.pump.length > 300) st.pump.length = 300;
  return true;
}

/** Cabut sinyal memory yang ternyata kalah balapan/gagal dipersist. */
export function removePump(sig: PumpSig): boolean {
  const st = store();
  const idx = st.pump.findIndex(
    (p) =>
      p === sig ||
      (p.symbol === sig.symbol &&
        p.source === sig.source &&
        p.ts === sig.ts &&
        p.price === sig.price)
  );
  if (idx < 0) return false;
  st.pump.splice(idx, 1);
  return true;
}

export function pushEvent(e: TrackEvt) {
  const st = store();
  st.events.unshift(e);
  if (st.events.length > 200) st.events.length = 200;
}

export function pushAlert(a: AlertItem) {
  const st = store();
  st.alerts.unshift(a);
  if (st.alerts.length > 200) st.alerts.length = 200;
}

export function boardRows(): Snap[] {
  return [...store().snaps.values()];
}
