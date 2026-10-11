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
  getKlines,
  getOiHist,
  getPerpSymbols,
  getTicker,
  getWhaleRatio,
  isBanned,
  probeBinance,
} from "./binance";
import { pushAlert, pushPump, pushSnap, store, type AlertItem, type Snap } from "./store";

const g = globalThis as unknown as {
  __wg_scanner?: { started: boolean; timer?: NodeJS.Timeout };
  __wg_alertCool?: Map<string, number>;
};

// ---- alerts: whale flips, sharp moves, whale entries (the app-wide timeline) ----
const ALERT_COOLDOWN_MS = 4 * 3600_000; // 1 alert per symbol per jenis per 4 jam

function coolMap(): Map<string, number> {
  if (!g.__wg_alertCool) g.__wg_alertCool = new Map();
  return g.__wg_alertCool;
}

function memCool(key: string): boolean {
  const m = coolMap();
  const last = m.get(key) ?? 0;
  if (Date.now() - last < ALERT_COOLDOWN_MS) return false;
  m.set(key, Date.now());
  return true;
}

async function emitAlert(a: Omit<AlertItem, "id">, dedupe: string) {
  try {
    const dup = await db.alert.findFirst({ where: { dedupe } });
    if (dup) return;
    const row = await db.alert.create({ data: { ...a, dedupe } });
    pushAlert({ ...a, id: row.id });
  } catch {
    pushAlert({ ...a, id: `${a.symbol}-${a.ts}-${Math.random().toString(36).slice(2, 7)}` });
  }
}

async function evalAlerts(snap: Snap) {
  const st = store();
  const h = st.hist.get(snap.symbol);
  if (h && h.length >= 2) {
    const prev = h[h.length - 2];
    if (prev && prev.ts !== snap.ts) {
      const flip = prev.wl < 50 && snap.wl >= 50;
      const flipS = prev.wl >= 50 && snap.wl < 50;
      if ((flip || flipS) && memCool(`${snap.symbol}:flip`)) {
        await emitAlert(
          {
            symbol: snap.symbol,
            type: flip ? "whale_flip_long" : "whale_flip_short",
            side: flip ? "long" : "short",
            usd: null,
            price: snap.price,
            ts: snap.ts,
            text: flip
              ? `Whale berbalik LONG — ${snap.wl}% posisi long (sebelumnya ${prev.wl}%)`
              : `Whale berbalik SHORT — hanya ${snap.wl}% long (sebelumnya ${prev.wl}%)`,
          },
          `${snap.symbol}:${flip ? "whale_flip_long" : "whale_flip_short"}:${snap.ts}`
        );
      }
      const d = Math.round((snap.wl - prev.wl) * 10) / 10;
      if (Math.abs(d) >= 8 && memCool(`${snap.symbol}:move`)) {
        const add = d > 0;
        await emitAlert(
          {
            symbol: snap.symbol,
            type: add ? "whale_add" : "whale_cut",
            side: add ? "long" : "short",
            usd: null,
            price: snap.price,
            ts: snap.ts,
            text: add
              ? `Whale tambah long tajam +${d.toFixed(1)} poin → ${snap.wl}% long${snap.oiChg > 0 ? " · OI ikut naik" : ""}`
              : `Whale pangkas long tajam ${d.toFixed(1)} poin → ${snap.wl}% long`,
          },
          `${snap.symbol}:${add ? "whale_add" : "whale_cut"}:${snap.ts}`
        );
      }
    }
  }

  // Whale entry: outlier taker-delta pada candle 15m TERAKHIR yang sudah tutup.
  // Sama seperti deriveEntries (PoC stand-in untuk klasifikasi proprietary PumpGlass).
  try {
    const { klines } = await getKlines(snap.symbol, "15m", 96);
    if (klines.length >= 12) {
      const k = klines[klines.length - 2]; // elemen terakhir = candle berjalan
      const now = Math.floor(Date.now() / 1000);
      if (k && now - k.time < 2 * 3600) {
        const delta = 2 * k.takerBuyBase - k.volume;
        const dominance = Math.abs(delta) / Math.max(k.volume, 1e-9);
        const usd = Math.abs(delta) * k.close;
        const usds = klines
          .map((x) => Math.abs(2 * x.takerBuyBase - x.volume) * x.close)
          .sort((a, b) => a - b);
        const med = usds[Math.floor(usds.length / 2)] || 1;
        if (dominance >= 0.25 && usd >= med * 2.5 && usd >= 500_000) {
          await emitAlert(
            {
              symbol: snap.symbol,
              type: "whale_entry",
              side: delta > 0 ? "long" : "short",
              usd: Math.round(usd),
              price: k.close,
              ts: k.time,
              text: `Whale entry ${delta > 0 ? "LONG" : "SHORT"} terdeteksi (delta taker 15 menit)`,
            },
            `${snap.symbol}:whale_entry:${k.time}`
          );
        }
      }
    }
  } catch {
    /* klines tak tersedia (mis. rate-limit) — lewati cek entry */
  }
}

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

    // Alerts: whale flip / sharp move / whale entry (fire-and-forget)
    evalAlerts(snap).catch(() => {});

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
