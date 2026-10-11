/**
 * Background scanner: cycles through Binance USDT perps, fetches
 * whale (top-trader position) vs crowd ratios + OI, stores snapshots,
 * detects pumps (rise from rolling 24h low) and persists to SQLite.
 *
 * This mirrors the PumpGlass pipeline: "whale positions re-scanned every
 * few minutes, faster on active tokens" — we sweep every ~6-7 minutes
 * across all symbols, prioritizing high-volume ones.
 */
import { db } from "@/lib/db";
import {
  getCrowdRatio,
  getOiHist,
  getPerpSymbols,
  getTicker,
  getWhaleRatio,
  isBanned,
  probeBinance,
} from "./binance";
import { pushPump, pushSnap, store, type Snap } from "./store";

const g = globalThis as unknown as { __wg_scanner?: { started: boolean; timer?: NodeJS.Timeout } };

const TICK_MS = 30_000; // one tick every 30s (polite on /futures/data limits)
const BATCH = 6; // symbols per tick
const PUMP_THRESHOLD = 3; // % rise from 24h low
const SEED = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT",
  "ADAUSDT", "AVAXUSDT", "LINKUSDT", "TONUSDT", "TRXUSDT", "DOTUSDT",
  "NEARUSDT", "SUIUSDT", "APTUSDT", "ARBUSDT", "OPUSDT", "PEPEUSDT",
  "WIFUSDT", "HYPEUSDT", "LTCUSDT", "BCHUSDT", "FILUSDT", "INJUSDT",
  "SEIUSDT", "TIAUSDT", "STRKUSDT", "WLDUSDT", "ZECUSDT", "ETCUSDT",
  "1000SHIBUSDT", "1000FLOKIUSDT", "1000BONKUSDT", "1000SATSUSDT",
  "AAVEUSDT", "UNIUSDT", "ATOMUSDT", "XLMUSDT", "HBARUSDT", "CRVUSDT",
  "LDOUSDT", "ENAUSDT", "FETUSDT", "RENDERUSDT", "GRTUSDT", "ALGOUSDT",
  "VETUSDT", "ICPUSDT", "IMXUSDT", "MKRUSDT", "RUNEUSDT", "ORDIUSDT",
  "JUPUSDT", "PYTHUSDT", "ONDOUSDT", "JTOUSDT", "TAOUSDT", "ETHFIUSDT",
];

async function scanSymbol(symbol: string, pumpThreshold: number): Promise<boolean> {
  const st = store();
  try {
    const [tk, wr, crr, oi] = await Promise.all([
      getTicker(symbol),
      getWhaleRatio(symbol, "5m", 2),
      getCrowdRatio(symbol, "5m", 2),
      getOiHist(symbol, "5m", 2),
    ]);
    st.ticker.set(symbol, tk);
    if (!wr.length || !crr.length) return false;
    const wl = wr[wr.length - 1].longPct;
    const cr = crr[crr.length - 1].longPct;
    const prevOi = st.snaps.get(symbol)?.oi ?? oi[0]?.oi ?? 0;
    const oiNow = oi[oi.length - 1]?.oi ?? prevOi;
    const oiChg = prevOi > 0 ? ((oiNow - prevOi) / prevOi) * 100 : 0;
    const snap: Snap = {
      symbol,
      price: tk.price,
      ch24: tk.ch24,
      wl: Math.round(wl * 10) / 10,
      cr: Math.round(cr * 10) / 10,
      gap: Math.round(Math.abs(wl - cr) * 10) / 10,
      oi: oiNow,
      oiChg: Math.round(oiChg * 100) / 100,
      ts: Math.floor(Date.now() / 1000),
    };
    pushSnap(snap);

    // Pump Catcher: rise from rolling 24h low beyond threshold
    if (tk.low24 > 0) {
      const rise = ((tk.price - tk.low24) / tk.low24) * 100;
      if (rise >= pumpThreshold) {
        const sig = {
          symbol,
          risePct: Math.round(rise * 100) / 100,
          price: tk.price,
          low24: tk.low24,
          high24: tk.high24,
          ts: snap.ts,
        };
        if (pushPump(sig)) {
          db.pumpSignal.create({ data: sig }).catch(() => {});
        }
      }
    }
    return true;
  } catch {
    st.errs += 1;
    return false;
  }
}

async function tick() {
  const st = store();
  if (st.sweeping) return;
  if (isBanned()) {
    // sandbox egress IP rotates — probe occasionally so we recover
    // as soon as the ban no longer applies to the current egress
    const alive = await probeBinance();
    if (!alive) return;
  }
  st.sweeping = true;
  st.lastTick = Date.now();
  try {
    // rank: never-scanned first (seed order), then oldest scan
    const scored = st.symbols
      .map((s, i) => {
        const snap = st.snaps.get(s);
        const seedIdx = SEED.indexOf(s);
        const seedRank = seedIdx >= 0 ? seedIdx : SEED.length + i;
        return { s, ts: snap?.ts ?? 0, seedRank };
      })
      .sort((a, b) => a.ts - b.ts || a.seedRank - b.seedRank);

    const batch = scored.slice(0, BATCH).map((x) => x.s);
    const results: Snap[] = [];
    for (const s of batch) {
      const ok = await scanSymbol(s, PUMP_THRESHOLD);
      if (ok) {
        const snap = st.snaps.get(s);
        if (snap) results.push(snap);
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (results.length) {
      db.snapshot
        .createMany({ data: results.map((r) => ({ ...r })) })
        .catch(() => {});
    }
  } finally {
    st.sweeping = false;
  }
}

async function prune() {
  const cut = Math.floor(Date.now() / 1000) - 48 * 3600;
  try {
    await db.snapshot.deleteMany({ where: { ts: { lt: cut } } });
    await db.pumpSignal.deleteMany({ where: { ts: { lt: cut } } });
  } catch {
    /* ignore */
  }
}

/** Idempotent start — safe to call from every API route. */
export function ensureScanner() {
  if (g.__wg_scanner?.started) return;
  g.__wg_scanner = { started: true };
  const st = store();

  (async () => {
    try {
      const all = await getPerpSymbols();
      // seed first, then everything else (full coverage sweep)
      st.symbols = [...SEED.filter((s) => all.includes(s)), ...all.filter((s) => !SEED.includes(s))];
    } catch {
      st.symbols = [...SEED];
    }
  })();

  setInterval(tick, TICK_MS);
  setTimeout(tick, 1_500); // first tick quickly
  setInterval(prune, 10 * 60_000);
}
