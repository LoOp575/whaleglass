/**
 * Background scanner: cycles through Binance USDT perps, fetches
 * whale (top-trader position) vs crowd ratios + OI, stores snapshots,
 * detects pumps (rise from rolling 24h low) and persists to SQLite.
 *
 * This mirrors the PumpGlass pipeline: "whale positions re-scanned every
 * few minutes, faster on active tokens". Kecepatan ronda penuh dibatasi
 * batch, throttle, antrean serial Binance, dan seberapa sering cron/traffic
 * memanggil tick; health endpoint melaporkan cakupan aktualnya.
 */
import { db } from "@/lib/db";
import {
  bulkAt,
  getCrowdRatio,
  getExchangeMeta,
  getKlines,
  getOiHist,
  getPerpSymbols,
  getTickersBulk,
  getTicker,
  getWhaleRatio,
  isBanned,
  probeBinance,
  type BulkTicker,
} from "./binance";
import { emitAlert, memCool } from "./alerts";
import { GATE_MIN_AGE_DAYS, GATE_MIN_VOL24_USD, GATE_THRESHOLD_PCT, SEED } from "./constants";
import { ensureWsFeed, tapeRestStep } from "./wsfeed";
import {
  mergeSnapHistory,
  pushPump,
  pushSnap,
  removePump,
  store,
  type Snap,
} from "./store";
import { bornEpisode, canBorn, lifecycleStep, type LifecycleStepOptions } from "./episode";
import { tgFlush, tgQueueBorn, tgQueueSurvived } from "./telegram";
import { mfiShadowLog, moneyFlow15m } from "./mfi";
import { analyzeTakerFlow } from "./flow";
import { pumprateStep } from "./pumprate";
import { pumprateV2Step } from "./pumprate-v2";
import { gateFlowStep } from "./gateflow";
import { after } from "next/server";

/** Vercel serverless: tanpa interval — ticks digerakkan request via after(). */
const SERVERLESS = !!process.env.VERCEL;
const g = globalThis as unknown as {
  __wg_scanner?: { started: boolean; timer?: NodeJS.Timeout };
  __wg_boot?: Promise<void>;
  __wg_ticks?: number;
  __wg_scan_db?: {
    lastBySymbol: Map<string, number>;
    lastRefreshAt: number;
    refreshPromise?: Promise<void> | null;
    hydrated: Set<string>;
    lastHeartbeatAt: number;
    instanceId: string;
  };
};

function scanDbState() {
  return (g.__wg_scan_db ??= {
    lastBySymbol: new Map(),
    lastRefreshAt: 0,
    refreshPromise: null,
    hydrated: new Set(),
    lastHeartbeatAt: 0,
    instanceId: `${process.pid}-${Math.random().toString(36).slice(2, 9)}`,
  });
}

const SCANNER_LEASE_ID = "scanner";
const SCANNER_LEASE_TTL_SEC = 180;

/**
 * Lease global scanner: hanya satu instance serverless yang boleh menjalankan
 * tick pada satu waktu. Baris lease dibuat atomik lewat primary key; lease
 * kedaluwarsa dapat diambil alih dengan updateMany bersyarat. Bila tabel/DB
 * belum tersedia, fungsi fail-open agar scanner lama tidak mati sebelum
 * migrasi, tetapi lease aktif milik instance lain selalu dihormati.
 */
export async function acquireScannerLease(
  ttlSec = SCANNER_LEASE_TTL_SEC
): Promise<boolean> {
  const owner = scanDbState().instanceId;
  const now = Math.floor(Date.now() / 1000);
  const expiresTs = now + Math.max(15, ttlSec);

  try {
    // Jalur normal tidak mencoba create pada baris yang sudah ada; ini
    // menghindari log unique-violation yang memang diharapkan pada lease.
    const renewed = await db.scannerLease.updateMany({
      where: {
        id: SCANNER_LEASE_ID,
        OR: [{ owner }, { expiresTs: { lte: now } }],
      },
      data: { owner, expiresTs },
    });
    if (renewed.count > 0) return true;

    const current = await db.scannerLease
      .findUnique({
        where: { id: SCANNER_LEASE_ID },
        select: { owner: true, expiresTs: true },
      })
      .catch(() => undefined);
    // undefined = query gagal (mis. tabel belum ada) → fail-open.
    if (current === undefined) return true;
    if (current) return current.owner === owner || current.expiresTs <= now;

    // Baris singleton belum ada. Dua instance dapat balapan di create ini;
    // yang kalah membaca ulang owner pemenang dan mundur.
    try {
      await db.scannerLease.create({
        data: { id: SCANNER_LEASE_ID, owner, expiresTs },
      });
      return true;
    } catch {
      const winner = await db.scannerLease
        .findUnique({
          where: { id: SCANNER_LEASE_ID },
          select: { owner: true, expiresTs: true },
        })
        .catch(() => undefined);
      return winner === undefined || winner?.owner === owner;
    }
  } catch {
    return true;
  }
}

export async function releaseScannerLease(): Promise<void> {
  const owner = scanDbState().instanceId;
  await db.scannerLease
    .updateMany({
      where: { id: SCANNER_LEASE_ID, owner },
      data: { expiresTs: Math.floor(Date.now() / 1000) },
    })
    .catch(() => {});
}

/** Hidrasi riwayat satu simbol dari DB sekali per proses untuk prev/z-score. */
async function hydrateSymbolHistory(symbol: string, beforeTs: number): Promise<void> {
  const state = scanDbState();
  if (state.hydrated.has(symbol)) return;
  state.hydrated.add(symbol);
  try {
    const rows = await db.snapshot.findMany({
      where: { symbol, ts: { lt: beforeTs } },
      orderBy: { ts: "desc" },
      take: 96,
    });
    mergeSnapHistory(
      symbol,
      rows.map((r) => ({
        symbol: r.symbol,
        price: r.price,
        ch24: r.ch24,
        wl: r.wl,
        cr: r.cr,
        gap: r.gap,
        oi: r.oi,
        oiChg: r.oiChg,
        ts: r.ts,
      }))
    );
  } catch {
    state.hydrated.delete(symbol); // DB gagal sesaat: coba lagi pada kunjungan berikut
    /* DB tak tersedia: scanner lokal tetap jalan, alert historis menunggu data */
  }
}

/** Timestamp scan global terakhir per simbol agar cold instance tidak selalu mengulang seed. */
async function refreshGlobalLastScans(): Promise<void> {
  const state = scanDbState();
  if (state.refreshPromise) return state.refreshPromise;
  if (Date.now() - state.lastRefreshAt < 60_000) return;

  state.lastRefreshAt = Date.now();
  const task = (async () => {
    try {
      const since = Math.floor(Date.now() / 1000) - 48 * 3600;
      const rows = await db.snapshot.groupBy({
        by: ["symbol"],
        where: { ts: { gte: since } },
        _max: { ts: true },
      });
      for (const r of rows) {
        if (r._max.ts) state.lastBySymbol.set(r.symbol, r._max.ts);
      }
    } catch {
      /* fallback ke urutan memory lokal */
    }
  })();
  state.refreshPromise = task;
  try {
    await task;
  } finally {
    if (state.refreshPromise === task) state.refreshPromise = null;
  }
}

/** Timestamp scan global terbaru untuk metadata API (0 bila belum ada bukti). */
export async function latestScanTs(): Promise<number> {
  await refreshGlobalLastScans();
  let newest = 0;
  for (const ts of scanDbState().lastBySymbol.values()) {
    newest = Math.max(newest, ts);
  }
  for (const snap of store().snaps.values()) newest = Math.max(newest, snap.ts);
  return newest;
}

/** Jumlah simbol unik yang mempunyai snapshot global sejak timestamp ini. */
export async function countScannedSince(sinceTs: number): Promise<number> {
  await refreshGlobalLastScans();
  const symbols = new Set<string>();
  for (const [symbol, ts] of scanDbState().lastBySymbol) {
    if (ts >= sinceTs) symbols.add(symbol);
  }
  for (const snap of store().snaps.values()) {
    if (snap.ts >= sinceTs) symbols.add(snap.symbol);
  }
  return symbols.size;
}

/**
 * Denominator watchlist global. Instance dingin bisa baru memuat seed 58
 * simbol, sedangkan heartbeat scanner yang benar-benar bekerja menyimpan
 * jumlah watchlist penuh di metadatanya.
 */
export async function scannerWatchlistSize(): Promise<number> {
  let size = store().symbols.length;
  const heartbeat = await db.trackEvent
    .findFirst({
      where: { name: "scanner_heartbeat" },
      orderBy: { ts: "desc" },
      select: { meta: true },
    })
    .catch(() => null);
  const match = heartbeat?.meta.match(/"symbols"\s*:\s*(\d+)/);
  if (match) size = Math.max(size, parseInt(match[1], 10) || 0);
  return size;
}

async function writeScannerHeartbeat(scanned: number, batchSize: number): Promise<void> {
  const state = scanDbState();
  if (Date.now() - state.lastHeartbeatAt < 60_000) return;
  state.lastHeartbeatAt = Date.now();
  const st = store();
  try {
    await db.trackEvent.create({
      data: {
        name: "scanner_heartbeat",
        meta: JSON.stringify({
          instance: state.instanceId,
          scanned,
          batchSize,
          symbols: st.symbols.length,
          localScans: st.scans,
          errs: st.errs,
          serverless: SERVERLESS,
        }),
        path: "/scanner",
        ts: Math.floor(Date.now() / 1000),
      },
    });
  } catch {
    /* snapshot DB tetap menjadi bukti heartbeat utama */
  }
}

async function evalAlerts(snap: Snap, market: Awaited<ReturnType<typeof getKlines>>) {
  const st = store();
  const h = [...(st.hist.get(snap.symbol) ?? [])].sort((a, b) => a.ts - b.ts);
  const bucketTs = Math.floor(snap.ts / 300) * 300;
  if (h.length >= 2) {
    const prev = h.filter((x) => x.ts < snap.ts).at(-1);
    // Perbandingan antar-snapshot hanya bermakna bila snapshot sebelumnya
    // cukup dekat. Gap berjam-jam (scanner mati/cold start) tidak boleh
    // disajikan sebagai flip/move "baru".
    if (prev && snap.ts - prev.ts <= 3600) {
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
            ts: scanTs,
            text: flip
              ? `Whale berbalik LONG — ${snap.wl}% posisi long (sebelumnya ${prev.wl}%)`
              : `Whale berbalik SHORT — hanya ${snap.wl}% long (sebelumnya ${prev.wl}%)`,
          },
          `${snap.symbol}:${flip ? "whale_flip_long" : "whale_flip_short"}:${bucketTs}`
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
          `${snap.symbol}:${add ? "whale_add" : "whale_cut"}:${bucketTs}`
        );
      }
    }
  }

  // Z-score per koin: posisi whale TIDAK LAZIM dibanding kebiasaan koin ini
  // sendiri (wl 65% mungkin normal utk BTC tapi ekstrem utk koin stabil).
  const zs = h
    .filter((x) => x.ts < snap.ts && x.ts >= snap.ts - 48 * 3600)
    .slice(-96);
  if (zs.length >= 12) {
    const vals = zs.map((x) => x.wl);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    if (sd >= 1) {
      const z = (snap.wl - mean) / sd;
      if (Math.abs(z) >= 2.5 && Math.abs(snap.wl - mean) >= 10 && memCool(`${snap.symbol}:z`)) {
        const ext = z > 0;
        await emitAlert(
          {
            symbol: snap.symbol,
            type: ext ? "whale_extreme_long" : "whale_extreme_short",
            side: ext ? "long" : "short",
            usd: null,
            price: snap.price,
            ts: snap.ts,
            text: `Posisi whale ekstrem ${ext ? "LONG" : "SHORT"} — ${snap.wl}% long (z=${z >= 0 ? "+" : ""}${z.toFixed(1)} vs kebiasaan koin ini, normal ${mean.toFixed(0)}%)`,
          },
          `${snap.symbol}:${ext ? "whale_extreme_long" : "whale_extreme_short"}:${bucketTs}`
        );
      }
    }
  }

  // Net taker flow: outlier delta taker pada candle 15m terakhir yang
  // sudah tutup. Ini tekanan beli/jual agregat, bukan bukti satu wallet.
  try {
    // 192 candle: Pump Rate cukup 96, tetapi gate2 butuh 96 candle statistik
    // SEBELUM candle spike + jendela pindai 8 candle. Satu fetch untuk semua
    // lintasan (weight kline 96→192 naik 1→2, masih jauh di bawah limit).
    const { klines } = market;
    const now = Math.floor(Date.now() / 1000);
    const closed = klines.filter((x) => x.time + 900 <= now);
    if (closed.length >= 32) {
      const k = closed[closed.length - 1];
      const closeTs = k.time + 900;
      if (k && now - closeTs < 2 * 3600) {
        // Baseline murni candle SEBELUM target: candle berjalan dan candle
        // target tidak ikut menentukan median pembandingnya sendiri.
        const flow = analyzeTakerFlow(k, closed.slice(-97, -1));
        if (flow.isOutlier && flow.usd >= 500_000) {
          await emitAlert(
            {
              symbol: snap.symbol,
              type: "whale_entry",
              side: flow.side,
              usd: Math.round(flow.usd),
              // Harga/waktu yang benar-benar tersedia bagi user saat scanner
              // mendeteksi candle tertutup, bukan open candle historis.
              price: snap.price,
              ts: snap.ts,
              text: `Net taker flow ${flow.side === "long" ? "BELI" : "JUAL"} besar terdeteksi (delta candle 15 menit)`,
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
const PUMP_THRESHOLD = 3; // % rise from 24h low (lintasan catcher)

/**
 * Lintasan deteksi pump (Task 14 — duel Pump Gate):
 * - catcher: rise ≥ 3% — SEMUA koin (perilaku lama, grup kontrol)
 * - gate:    rise ≥ 2% — hanya koin lolos gate kualitas (vol 24j ≥ $1M + umur ≥ 10 hari)
 * Keduanya independen: gerakan yang sama boleh lahir di dua lintasan.
 */
const PUMP_TRACKS = [
  { source: "catcher", threshold: PUMP_THRESHOLD, gated: false },
  { source: "gate", threshold: GATE_THRESHOLD_PCT, gated: true },
] as const;

/**
 * Gate kualitas koin: volume 24 jam ≥ $1M (quote) DAN umur ≥ 10 hari sejak
 * onboard Binance. Data dari ticker per-simbol (sudah di-fetch scan ini) +
 * exchangeInfo (cached 6h). Fail-closed: koin tanpa data onboard tidak lolos
 * (koin baru memang tak lolos umur).
 */
async function gateCheck(symbol: string, quoteVol24: number): Promise<boolean> {
  if (!(quoteVol24 >= GATE_MIN_VOL24_USD)) return false;
  try {
    const od = (await getExchangeMeta()).onboard.get(symbol);
    if (!od) return false;
    return Date.now() - od >= GATE_MIN_AGE_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/**
 * Statistik watchlist gate untuk meta /api/pump: berapa koin dari watchlist
 * yang lolos gate saat ini (vol 24j + umur) — bahan blok "pintu" di UI.
 */
export async function gateWatch(): Promise<{ passed: number; total: number }> {
  const st = store();
  const bulk = await getTickersBulk();
  const total = st.symbols.length;
  if (!bulk.size || !total) return { passed: 0, total };
  try {
    const { onboard } = await getExchangeMeta();
    const now = Date.now();
    let passed = 0;
    for (const s of st.symbols) {
      const t = bulk.get(s);
      if (!t || !(t.quoteVol >= GATE_MIN_VOL24_USD)) continue;
      const od = onboard.get(s);
      if (!od || now - od < GATE_MIN_AGE_DAYS * 86_400_000) continue;
      passed += 1;
    }
    return { passed, total };
  } catch {
    return { passed: 0, total };
  }
}

// ---- heat map: kecepatan gerak menit-terakhir dari snapshot bulk ticker ----
// Koin yang harganya bergerak paling cepat sejak snapshot sebelumnya
// didahulukan di tick berikutnya (deteksi pump makin awal). Murni mengubah
// URUTAN antre — tidak menyentuh definisi deteksi sedikit pun.
const HEAT_TTL_MS = 90_000; // daftar hot kadaluarsa → balik ke ronda murni
const HEAT_MAX = 12; // ukuran antrean prioritas
const gHeat = globalThis as unknown as {
  __wg_heat?: {
    prev: Map<string, number>; // harga per simbol dari snapshot sebelumnya
    prevAt: number; // ms snapshot sebelumnya
    hot: { s: string; v: number }[]; // v = % per menit (bertanda)
    hotAt: number; // ms daftar hot terakhir dihitung
  };
};

async function refreshHeat(): Promise<void> {
  const bulk = await getTickersBulk();
  const at = bulkAt();
  const h = (gHeat.__wg_heat ??= { prev: new Map(), prevAt: 0, hot: [], hotAt: 0 });
  if (!bulk.size || !at || at === h.prevAt) return; // cache hit — snapshot sama, tidak ada yang baru
  const elapsed = h.prevAt ? (at - h.prevAt) / 1000 : 0;
  if (elapsed >= 10 && h.prev.size) {
    const entries: { s: string; v: number }[] = [];
    for (const [sym, t] of bulk) {
      const p0 = h.prev.get(sym);
      if (!p0 || p0 <= 0) continue;
      const v = ((t.price - p0) / p0) * 100 * (60 / elapsed); // normalisasi ke %/menit
      if (isFinite(v)) entries.push({ s: sym, v });
    }
    entries.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    h.hot = entries.slice(0, HEAT_MAX);
    h.hotAt = Date.now();
  }
  h.prev = new Map([...bulk].map(([s, t]) => [s, t.price]));
  h.prevAt = at;
}

async function scanSymbol(symbol: string, bulkTicker?: BulkTicker): Promise<boolean> {
  const st = store();
  try {
    // Tick sudah mengambil bulk ticker untuk lifecycle/heat. Memakainya lagi
    // di sini menghemat satu request Binance per simbol; fallback per-simbol
    // tetap ada bila bulk tidak segar atau simbol belum masuk bulk.
    const bulkTk = bulkTicker
      ? {
          symbol,
          price: bulkTicker.price,
          ch24: bulkTicker.ch24,
          high24: bulkTicker.high24,
          low24: bulkTicker.low24,
          quoteVol: bulkTicker.quoteVol,
        }
      : null;
    const [tk, wr, crr, oi] = await Promise.all([
      bulkTk ? Promise.resolve(bulkTk) : getTicker(symbol),
      getWhaleRatio(symbol, "5m", 2),
      getCrowdRatio(symbol, "5m", 2),
      getOiHist(symbol, "5m", 2),
    ]);
    st.ticker.set(symbol, tk);
    const scanTs = Math.floor(Date.now() / 1000);

    // Pump Rate berdiri sendiri: deteksi berbasis Kline 15m tidak boleh
    // terblokir ketika endpoint Whale/Crowd Ratio kosong atau stale.
    // Satu fetch Kline dipakai bersama lintasan Pump Rate dan alert lain.
    const market = await getKlines(symbol, "15m", 192).catch(() => null);
    if (market) {
      await pumprateStep(symbol, market.klines, market.stale, {
        detectedTs: scanTs,
        detectedPrice: tk.price,
      });
      await pumprateV2Step(symbol, market.klines, market.stale, {
        detectedTs: scanTs,
        detectedPrice: tk.price,
      });
    }

    const wrLast = wr[wr.length - 1];
    const crLast = crr[crr.length - 1];
    const ratiosFresh = !!wrLast && !!crLast &&
      scanTs - wrLast.ts <= 900 &&
      scanTs - crLast.ts <= 900 &&
      Math.abs(wrLast.ts - crLast.ts) <= 300;

    // OI snapshot tetap tersedia untuk konteks episode meski ratio whale/crowd
    // sedang kosong. OI sendiri tidak menentukan arah posisi.
    const oiFirst = oi[0];
    const oiLast = oi[oi.length - 1];
    const oiNow = oiLast?.oi ?? 0;
    const prevOi =
      oiFirst && oiLast && oiLast.ts > oiFirst.ts && oiLast.ts - oiFirst.ts <= 600
        ? oiFirst.oi
        : 0;
    const oiChg = prevOi > 0 ? ((oiNow - prevOi) / prevOi) * 100 : 0;

    // Whale/Crowd snapshot dan alert rasio hanya berjalan saat dua seri segar.
    // Pump Catcher, Pump Gate, dan Gate Flow tidak boleh ikut mati karena
    // endpoint rasio sedang kosong atau timestamp-nya tidak sejajar.
    if (ratiosFresh && wrLast && crLast) {
      const wl = wrLast.longPct;
      const cr = crLast.longPct;
      const snap: Snap = {
        symbol,
        price: tk.price,
        ch24: tk.ch24,
        wl: Math.round(wl * 10) / 10,
        cr: Math.round(cr * 10) / 10,
        gap: Math.round(Math.abs(wl - cr) * 10) / 10,
        oi: oiNow,
        oiChg: Math.round(oiChg * 100) / 100,
        ts: scanTs,
      };

      await hydrateSymbolHistory(symbol, scanTs);
      pushSnap(snap);

      // Di serverless, promise fire-and-forget dapat dibekukan setelah respon
      // selesai. Evaluasi alert harus menjadi bagian dari tick yang di-await.
      if (market) await evalAlerts(snap, market).catch(() => {});
    }

    // Pump Catcher + Pump Gate: rise dari rolling 24h low per lintasan
    // (catcher 3% semua koin; gate 2% hanya koin lolos gate kualitas)
    // + Episode Lifecycle per lintasan: satu pergerakan = satu episode
    // (anti duplikat tahan cold start, eliminasi close −5%, cooldown 60m — episode.ts)
    if (tk.low24 > 0) {
      const rise = ((tk.price - tk.low24) / tk.low24) * 100;
      if (rise >= PUMP_TRACKS[PUMP_TRACKS.length - 1].threshold) {
        for (const tr of PUMP_TRACKS) {
          if (rise < tr.threshold) continue;
          if (tr.gated && !(await gateCheck(symbol, tk.quoteVol))) continue;
          const guard = await canBorn(symbol, tr.source);
          if (!guard.ok) continue;
          const sig = {
            symbol,
            risePct: Math.round(rise * 100) / 100,
            price: tk.price,
            low24: tk.low24,
            high24: tk.high24,
            ts: snap.ts,
            source: tr.source,
          };
          // keputusan episode bersifat final → lewati dedupe memory 4j supaya
          // re-entry legit (koin turun balik ke base lalu pump lagi) tidak
          // tertelan; mode db-down (fail-open) tetap pakai dedupe memory.
          if (pushPump(sig, { force: guard.reason !== "db-down-fail-open" })) {
            const row = await db.pumpSignal.create({ data: sig }).catch(() => null);
            if (!row && guard.reason !== "db-down-fail-open") {
              // Jangan tinggalkan ghost di memory: sinyal ini tidak punya
              // baris DB/episode dan tidak boleh muncul lewat fallback.
              removePump(sig);
            }
            if (row) {
              // await (bukan fire-and-forget): keputusan lahir/kalah balapan harus
              // selesai sebelum tick berakhir supaya notif tidak tertukar tick.
              const born = await bornEpisode({
                symbol,
                source: tr.source,
                alertPrice: sig.price,
                base: sig.low24,
                risePct: sig.risePct,
                bornTs: sig.ts,
                signalId: row.id,
              }).catch(() => false);
              if (born) {
                // Menang INSERT (unique index antar-instance) → episode sah
                // lahir di proses ini → hanya di sini kabar BORN diantrekan.
                // Shadow MFI dihitung dulu (cache 60 dtk + pacing global) supaya
                // nilai log & tag TG lahir dari momen yang sama.
                const flow = await moneyFlow15m(symbol);
                const mfi = flow.mfi;
                await mfiShadowLog("born", {
                  symbol,
                  source: tr.source,
                  alertPrice: sig.price,
                  price: tk.price,
                  mfi,
                  cmf: flow.cmf,
                  signalId: row.id,
                });
                tgQueueBorn({
                  symbol,
                  source: tr.source,
                  alertPrice: sig.price,
                  risePct: sig.risePct,
                  price: tk.price,
                  vol24: tk.quoteVol,
                  oiUsd: oiNow * tk.price,
                  mfi,
                });
                // Gate Flow hanya menginvestigasi kandidat yang benar-benar
                // lahir dari Pump Catcher / Pump Gate. Gagal lolos tidak
                // membuat baris alert Gate Flow.
                await gateFlowStep(sig, tk.quoteVol);
              } else {
                // instance lain sudah melahirkan episode utk (koin, sumber) ini —
                // hapus sinyal duplikat dari DB dan memory proses ini.
                await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
                removePump(sig);
              }
            }
          }
        }
      }
    }
    return true;
  } catch {
    st.errs += 1;
    return false;
  }
}

export async function tickOnce(
  maxBatch = BATCH,
  lifecycleOpts: LifecycleStepOptions = {}
): Promise<boolean> {
  const st = store();
  if (st.sweeping) return false;
  if (Date.now() - st.lastTick < 15_000) return false; // throttle tick request-driven
  if (!(await acquireScannerLease())) return false;

  // Guard proses dipasang sebelum pekerjaan async pertama. Sebelumnya
  // lifecycle berjalan sebelum sweeping=true, sehingga dua panggilan tick
  // dalam proses yang sama masih dapat tumpang tindih.
  st.sweeping = true;
  st.lastTick = Date.now();
  let leaseRenewedAt = Date.now();
  let bulkTickers = new Map<string, BulkTicker>();
  try {
    // Episode lifecycle berjalan INDEPENDENT dari ban scanner — hanya butuh DB
    // + bulk ticker (endpoint ticker/24hr sering lolos saat ban per-endpoint).
    // Transisi (eliminated/survived) tidak boleh tertahan ban, tetapi juga
    // tidak boleh menyedot seluruh tick sebelum ronda simbol dimulai.
    try {
      const bulk = await getTickersBulk();
      bulkTickers = bulk;
      if (bulk.size) {
        const lc = await lifecycleStep(bulk, {
          maxFinalScans: 4,
          maxPeriodicScans: 3,
          maxLiveBreachChecks: 12,
          maxDurationMs: 15_000,
          ...lifecycleOpts,
        });
        // SURVIVED 🛡 → antre kabar ke Telegram (dikirim di tgFlush akhir tick).
        // ELIMINATED sengaja tidak dikirim — biar feed HP tetap bersih.
        for (const s of lc.survived) tgQueueSurvived(s);
      }
    } catch {
      /* bulk gagal — episode dievaluasi di tick berikutnya */
    }
    if (isBanned()) {
      // sandbox egress IP rotates — probe occasionally so we recover
      // as soon as the ban no longer applies to the current egress
      const alive = await probeBinance();
      if (!alive) return false;
    }
    if (!st.symbols.length) await (g.__wg_boot ??= bootSymbols());
    await refreshHeat().catch(() => {}); // murah: 1 bulk request / ≥20 dtk, dibagi dengan route /api/pump
    await refreshGlobalLastScans();
    const globalLast = scanDbState().lastBySymbol;
    // Rank memakai scan global DB, bukan hanya memory instance ini. Cold
    // instance karena itu melanjutkan ronda dari simbol paling lama secara
    // global, bukan selalu mengulang seed dari awal.
    const scored = st.symbols
      .map((s, i) => {
        const snap = st.snaps.get(s);
        const seedIdx = SEED.indexOf(s);
        const seedRank = seedIdx >= 0 ? seedIdx : SEED.length + i;
        return { s, ts: Math.max(snap?.ts ?? 0, globalLast.get(s) ?? 0), seedRank };
      })
      .sort((a, b) => a.ts - b.ts || a.seedRank - b.seedRank);

    // prioritas koin panas: maksimal setengah slot per tick, sisanya tetap
    // ronda tertua-dulu supaya coverage penuh 500+ koin tidak pernah mati
    const hotSlots = Math.floor(maxBatch / 2);
    const hotSet = new Set<string>();
    const heat = gHeat.__wg_heat;
    if (heat && Date.now() - heat.hotAt < HEAT_TTL_MS) {
      const nowSec = Math.floor(Date.now() / 1000);
      for (const e of heat.hot) {
        if (hotSet.size >= hotSlots) break;
        if (!st.symbols.includes(e.s)) continue; // di luar watchlist (delist/double) — lewati
        const lastScan = Math.max(st.snaps.get(e.s)?.ts ?? 0, globalLast.get(e.s) ?? 0);
        if (lastScan && nowSec - lastScan < 60) continue; // baru discan instance mana pun
        hotSet.add(e.s);
      }
    }
    const batch = [
      ...hotSet,
      ...scored
        .filter((x) => !hotSet.has(x.s))
        .slice(0, maxBatch - hotSet.size)
        .map((x) => x.s),
    ];
    const results: Snap[] = [];
    let persisted = 0;
    const flushResults = async (force = false) => {
      if (!results.length || (!force && results.length < 4)) return;
      const chunk = results.splice(0, results.length);
      // Persist bertahap: function yang mati di tengah batch tidak lagi
      // membuang seluruh snapshot yang sudah berhasil discan.
      await db.snapshot
        .createMany({ data: chunk.map((r) => ({ ...r })) })
        .catch(() => {});
      for (const r of chunk) scanDbState().lastBySymbol.set(r.symbol, r.ts);
      persisted += chunk.length;
    };

    for (const s of batch) {
      const ok = await scanSymbol(s);
      if (ok) {
        const snap = st.snaps.get(s);
        if (snap) results.push(snap);
      }
      await flushResults();
      if (Date.now() - leaseRenewedAt > 90_000) {
        await acquireScannerLease();
        leaseRenewedAt = Date.now();
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    await flushResults(true);
    if (persisted) await writeScannerHeartbeat(persisted, batch.length);
    // Di Vercel WS tape mati secara default. Gerakkan fallback REST dari
    // tick scanner juga, bukan hanya saat seseorang membuka /api/tape;
    // fungsi ini mempunyai throttle internal dan berhenti sendiri saat WS
    // benar-benar hidup. Likuidasi force-order tetap butuh collector WS.
    await tapeRestStep().catch(() => {});
    if (SERVERLESS) {
      // serverless: tidak ada interval prune — sisipkan berkala di tick
      g.__wg_ticks = (g.__wg_ticks ?? 0) + 1;
      if (g.__wg_ticks % 15 === 0) await prune();
    }
  } finally {
    st.sweeping = false;
    // Kurir Telegram: buang semua event tick ini (BORN + SURVIVED) dalam
    // MAKSIMAL satu pesan. Silent-fail total — Telegram tak boleh mengganggu
    // scanner. Queue terisi sebelum early-return (mis. banned) ikut terkirim.
    await tgFlush().catch(() => {});
    await releaseScannerLease();
  }
  return true;
}

/**
 * Rantai tick (Task 37 — obat cron eksternal bolong): SATU request membawa
 * beberapa tick berturut dalam budget waktu ketat (di bawah maxDuration 60 dtk
 * route cron) supaya ronda 500+ koin tetap maju meski pemanggil jarang.
 * Berhenti dini bila tick tak membuahkan kerja (ban/throttle/sweeping) —
 * hindari bakar siklus sia-sia. Return jumlah tick yang benar-benar jalan.
 */
export interface TickChainOptions {
  /** Batch simbol per tick (default 12 untuk cron). */
  maxBatch?: number;
  /** Batas pekerjaan lifecycle per tick; cron boleh memberi kuota lebih besar. */
  lifecycle?: LifecycleStepOptions;
}

export async function tickChain(
  maxTicks = 3,
  budgetMs = 35_000,
  opts: TickChainOptions = {}
): Promise<number> {
  const t0 = Date.now();
  let worked = 0;
  for (let n = 0; n < maxTicks; n++) {
    if (n > 0 && Date.now() - t0 > budgetMs) break;
    const st = store();
    const wait = 15_000 - (Date.now() - st.lastTick); // tunggu throttle habis
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 16_000)));
    const did = await tickOnce(opts.maxBatch ?? 12, opts.lifecycle ?? {}).catch(() => false);
    if (!did) break;
    worked++;
  }
  return worked;
}

/**
 * Penuntasan backlog episode yang sudah melewati 24 jam. Dipisahkan dari
 * tick biasa supaya cron dapat memberi kuota lebih besar tanpa membuat
 * setiap request pengguna membayar biaya finalisasi.
 */
export async function finalizeEpisodeBacklog(
  maxScans = 30,
  budgetMs = 20_000
): Promise<{ survived: number; scanned: number }> {
  const bulk = await getTickersBulk().catch(() => new Map<string, BulkTicker>());
  if (!bulk.size) return { survived: 0, scanned: 0 };
  const before = await db.pumpEpisode
    .count({ where: { state: "alive", bornTs: { lte: Math.floor(Date.now() / 1000) - 24 * 3600 } } })
    .catch(() => 0);
  // Dijalankan dalam beberapa gelombang kecil agar lane bulk tetap terisi
  // tanpa menembus batas rate-limit Binance.
  const total = Math.max(0, Math.floor(maxScans));
  const wave = 12;
  let survived = 0;
  const t0 = Date.now();
  for (let done = 0; done < total; done += wave) {
    if (Date.now() - t0 >= budgetMs) break;
    const lc = await lifecycleStep(bulk, {
      maxFinalScans: Math.min(wave, total - done),
      maxPeriodicScans: 0,
      maxLiveBreachChecks: 0,
      maxDurationMs: Math.max(1_000, budgetMs - (Date.now() - t0)),
    }).catch(() => ({ survived: [] }));
    survived += lc.survived.length;
    // Bila Binance sedang banned, lifecycleStep tidak melakukan apa pun;
    // berhenti agar sisa budget tidak terbakar sia-sia.
    if (isBanned()) break;
  }
  const after = await db.pumpEpisode
    .count({ where: { state: "alive", bornTs: { lte: Math.floor(Date.now() / 1000) - 24 * 3600 } } })
    .catch(() => before);
  return { survived, scanned: Math.max(0, before - after) };
}

async function prune() {
  const now = Math.floor(Date.now() / 1000);
  try {
    // Snapshot 7 hari memberi board 24 jam + bahan audit cakupan scanner.
    await db.snapshot.deleteMany({ where: { ts: { lt: now - 7 * 24 * 3600 } } });
    // Sinyal/episode/alert/shadow disimpan 90 hari. Window publik tetap 7
    // hari, tetapi validasi rumus membutuhkan sampel lintas regime yang
    // lebih panjang daripada satu minggu.
    await db.pumpSignal.deleteMany({ where: { ts: { lt: now - 90 * 24 * 3600 } } });
    await db.pumpEpisode.deleteMany({ where: { bornTs: { lt: now - 90 * 24 * 3600 } } });
    await db.alert.deleteMany({ where: { ts: { lt: now - 90 * 24 * 3600 } } });
    await db.trackEvent.deleteMany({
      where: { name: "mfi_shadow", ts: { lt: now - 90 * 24 * 3600 } },
    });
    await db.trackEvent.deleteMany({
      where: { name: "scanner_heartbeat", ts: { lt: now - 7 * 24 * 3600 } },
    });
  } catch {
    /* ignore */
  }
}

function bootSymbols(): Promise<void> {
  const st = store();
  return (async () => {
    try {
      const all = await getPerpSymbols();
      // seed first, then everything else (full coverage sweep)
      st.symbols = [...SEED.filter((s) => all.includes(s)), ...all.filter((s) => !SEED.includes(s))];
    } catch {
      st.symbols = [...SEED];
    }
  })();
}

/** Idempotent start — safe to call from every API route (long-lived process). */
export function ensureScanner() {
  if (g.__wg_scanner?.started) return;
  g.__wg_scanner = { started: true };
  g.__wg_boot ??= bootSymbols();
  if (SERVERLESS) return; // serverless: tick digerakkan kickScanner() dari route
  ensureWsFeed(); // WebSocket real-time: cetakan whale + likuidasi (kebal ban REST)

  setInterval(() => tickOnce(), TICK_MS);
  setTimeout(() => tickOnce(), 1_500); // first tick quickly
  setInterval(prune, 10 * 60_000);
}

/**
 * Driver tick lintas environment — panggil dari setiap API route market:
 * - proses long-lived (sandbox/VPS): mulai interval scanner (perilaku lama)
 * - Vercel serverless: jadwalkan satu tick terbatas via after(), proses
 *   tetap hidup sampai tick selesai tanpa menahan response.
 */
export function kickScanner() {
  if (!SERVERLESS) {
    ensureScanner();
    return;
  }
  g.__wg_boot ??= bootSymbols();
  try {
    after(() => tickChain(2).catch(() => {}));
  } catch {
    /* dipanggil di luar request scope — abaikan */
  }
}
