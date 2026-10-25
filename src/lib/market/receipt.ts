/**
 * Receipt engine — "setiap alert punya struk".
 *
 * Konsep: saat alert/pump fire kita hanya punya (symbol, harga, waktu).
 * Bukti performa TIDAK perlu ditrack real-time — direkonstruksi on-demand
 * dari kline 5m Binance sejak momen alert (window observasi 24 jam):
 *   peak     = high tertinggi sejak alert
 *   trough   = low terendah sejak alert
 *   win      = arah sinyal menyentuh ambang (pump +5%, whale +3%)
 * Status: "running" (<24 jam, bisa berubah) / "resolved" (final, di-cache DB).
 *
 * Cache: kolom `outcome` (JSON). Resolved dihitung SEKALI selamanya;
 * running di-refresh maksimal tiap 2 menit. Gagal permanen ditandai {"err":1}.
 */
import { db } from "@/lib/db";
import { getKlinesFrom } from "./binance";

export type ReceiptKind = "pump" | "whale";

export interface ReceiptData {
  kind: ReceiptKind;
  symbol: string;
  side: "long" | "short";
  refPrice: number; // harga saat alert
  ts: number; // detik epoch saat alert
  status: "running" | "resolved";
  series: [number, number][]; // [ts, close] downsampled (≤ ~96 titik)
  peak: number;
  peakTs: number;
  peakPct: number; // (peak - ref) / ref * 100
  trough: number;
  troughPct: number;
  last: number; // harga terakhir dalam window
  pnlPct: number; // (last - ref) / ref * 100
  win: boolean;
  threshold: number; // % ambang win
  winTs: number | null; // detik pertama ambang tersentuh
  winHours: number | null; // jam sampai ambang tersentuh
  computedAt: number;
}

const WINDOW_SEC = 24 * 3600;
const RETAIN_SEC = 7 * 24 * 3600; // scoreboard memakai 7 hari terakhir
const RUNNING_TTL_MS = 2 * 60_000; // refresh struk running maks tiap 2 menit
const MAX_POINTS = 96;

export function thresholdFor(kind: ReceiptKind): number {
  return kind === "pump" ? 5 : 3;
}

type ComputeInput = {
  kind: ReceiptKind;
  symbol: string;
  side: string;
  refPrice: number;
  ts: number;
};

/** Hitung struk dari kline Binance (5m sejak ts, window 24 jam). */
export async function computeReceipt(input: ComputeInput): Promise<ReceiptData> {
  const now = Math.floor(Date.now() / 1000);
  const ts = Math.min(input.ts, now);
  const side = input.side === "short" ? "short" : "long";
  const threshold = thresholdFor(input.kind);

  let raw = await getKlinesFrom(input.symbol, "5m", ts, 300);
  let window = raw.filter((k) => k.time >= ts && k.time <= ts + WINDOW_SEC);
  if (!window.length) {
    // Binance kadang membalik [] utk startTime sangat segar (edge pembentukan
    // candle) — ulang sekali mundur 1 jam, filter tetap jaga window 24 jam.
    raw = await getKlinesFrom(input.symbol, "5m", ts - 3600, 300);
    window = raw.filter((k) => k.time + 300 > ts && k.time <= ts + WINDOW_SEC);
  }
  if (!window.length) throw new Error("klines_unavailable");

  const refPrice = input.refPrice > 0 ? input.refPrice : window[0].open;
  let peak = -Infinity;
  let peakTs = ts;
  let trough = Infinity;
  let winTs: number | null = null;
  const winLevel = refPrice * (1 + threshold / 100);
  const loseLevel = refPrice * (1 - threshold / 100);

  for (const k of window) {
    if (k.high > peak) {
      peak = k.high;
      peakTs = k.time;
    }
    if (k.low < trough) trough = k.low;
    if (winTs === null) {
      if (side === "long" && k.high >= winLevel) winTs = k.time;
      if (side === "short" && k.low <= loseLevel) winTs = k.time;
    }
  }

  const pct = (p: number) => ((p - refPrice) / refPrice) * 100;
  const last = window[window.length - 1].close;
  const status: ReceiptData["status"] = now - ts >= WINDOW_SEC ? "resolved" : "running";

  // downsample series [ts, close]
  const step = Math.max(1, Math.ceil(window.length / MAX_POINTS));
  const series: [number, number][] = [];
  for (let i = 0; i < window.length; i += step) series.push([window[i].time, window[i].close]);
  const lastPt = series[series.length - 1];
  if (lastPt && lastPt[0] !== window[window.length - 1].time) {
    series.push([window[window.length - 1].time, last]);
  }

  return {
    kind: input.kind,
    symbol: input.symbol,
    side,
    refPrice,
    ts,
    status,
    series,
    peak,
    peakTs,
    peakPct: Math.round(pct(peak) * 100) / 100,
    trough,
    troughPct: Math.round(pct(trough) * 100) / 100,
    last,
    pnlPct: Math.round(pct(last) * 100) / 100,
    win: winTs !== null,
    threshold,
    winTs,
    winHours: winTs !== null ? Math.round(((winTs - ts) / 3600) * 10) / 10 : null,
    computedAt: Date.now(),
  };
}

// ---------- cache DB ----------

interface OutcomeLike {
  err?: number;
  computedAt?: number;
  status?: string;
}

function parseOutcome(json: string): (ReceiptData & OutcomeLike) | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as ReceiptData & OutcomeLike;
    if (v.err) return v; // penanda gagal permanen
    if (!v.series || !v.refPrice || !v.computedAt) return null;
    return v;
  } catch {
    return null;
  }
}

function isErr(v: OutcomeLike | null): boolean {
  return !!v && !!v.err;
}

function freshEnough(v: ReceiptData): boolean {
  if (v.status === "resolved") return true;
  return Date.now() - v.computedAt < RUNNING_TTL_MS;
}

/**
 * Struk utk baris DB (PumpSignal | Alert) — baca cache, hitung bila perlu,
 * tulis balik. Error Binance pada struk resolved-age ditandai {"err":1}
 * agar tidak dicoba ulang terus; error running dibiarkan transient.
 */
export async function receiptForRow(
  kind: ReceiptKind,
  row: { id: string; symbol: string; price: number; ts: number; side?: string; outcome: string }
): Promise<ReceiptData | { err: 1 }> {
  const cached = parseOutcome(row.outcome);
  if (cached && !isErr(cached) && freshEnough(cached as ReceiptData)) return cached as ReceiptData;
  if (isErr(cached)) return { err: 1 };

  const now = Math.floor(Date.now() / 1000);
  try {
    const r = await computeReceipt({
      kind,
      symbol: row.symbol,
      side: row.side ?? "long",
      refPrice: row.price,
      ts: row.ts,
    });
    const json = JSON.stringify(r);
    if (kind === "pump") {
      await db.pumpSignal.update({ where: { id: row.id }, data: { outcome: json } }).catch(() => {});
    } else {
      await db.alert.update({ where: { id: row.id }, data: { outcome: json } }).catch(() => {});
    }
    return r;
  } catch {
    // recompute gagal (mis. egress kena ban): jika ada cache lama, sajikan
    // saja (honest-stale) daripada kosong; tanpa cache → sesuaikan status
    if (cached && !isErr(cached)) return cached as ReceiptData;
    if (now - row.ts >= WINDOW_SEC) {
      const errJson = JSON.stringify({ err: 1 });
      if (kind === "pump") {
        await db.pumpSignal.update({ where: { id: row.id }, data: { outcome: errJson } }).catch(() => {});
      } else {
        await db.alert.update({ where: { id: row.id }, data: { outcome: errJson } }).catch(() => {});
      }
      return { err: 1 };
    }
    throw new Error("klines_unavailable");
  }
}

// ---------- backfill (dipanggil bertahap dari cron/track-record) ----------

/** Hitung struk untuk maks `n` baris tertua yang belum terhitung. Return jumlah sukses. */
export async function backfillStep(n = 8): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const since = now - RETAIN_SEC;
  let done = 0;
  const per = Math.ceil(n / 2);
  try {
    const pumps = await db.pumpSignal.findMany({
      where: { ts: { gte: since }, outcome: "" },
      orderBy: { ts: "asc" },
      take: per,
    });
    for (const p of pumps) {
      try {
        await receiptForRow("pump", p);
        done += 1;
      } catch {
        /* transient — biarkan untuk backfill berikutnya */
      }
    }
  } catch {
    /* db error — coba lagi nanti */
  }
  try {
    const alerts = await db.alert.findMany({
      where: { ts: { gte: since }, price: { gt: 0 }, outcome: "" },
      orderBy: { ts: "asc" },
      take: per,
    });
    for (const a of alerts) {
      try {
        await receiptForRow("whale", a);
        done += 1;
      } catch {
        /* transient */
      }
    }
  } catch {
    /* db error */
  }
  return done;
}

// ---------- scoreboard ----------

export interface GroupStat {
  total: number;
  resolved: number;
  wins: number;
  winRate: number; // %
  medPeakPct: number | null; // keuntungan maksimum searah sinyal (median)
  medWinHours: number | null; // median jam menuju ambang
  best: { symbol: string; ts: number; pct: number } | null;
  worst: { symbol: string; ts: number; pct: number } | null;
}

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 100) / 100;
}

function emptyGroup(): GroupStat {
  return { total: 0, resolved: 0, wins: 0, winRate: 0, medPeakPct: null, medWinHours: null, best: null, worst: null };
}

export interface Scoreboard {
  windowDays: number;
  generatedAt: number;
  groups: { pump: GroupStat; pump_gate: GroupStat; pump_rate: GroupStat; whale_long: GroupStat; whale_short: GroupStat };
  resolvedTotal: number;
}

/** Agregat semua struk resolved dalam 7 hari — murni dari cache DB (tanpa call Binance). */
export async function scoreboard(): Promise<Scoreboard> {
  const now = Math.floor(Date.now() / 1000);
  const since = now - RETAIN_SEC;
  const groups: Scoreboard["groups"] = {
    pump: emptyGroup(),
    pump_gate: emptyGroup(),
    pump_rate: emptyGroup(),
    whale_long: emptyGroup(),
    whale_short: emptyGroup(),
  };
  let resolvedTotal = 0;

  try {
    const pumps = await db.pumpSignal.findMany({ where: { ts: { gte: since }, outcome: { not: "" } } });
    const alerts = await db.alert.findMany({ where: { ts: { gte: since }, outcome: { not: "" }, price: { gt: 0 } } });

    const rowsOf: Record<keyof Scoreboard["groups"], { symbol: string; ts: number; dirPct: number; winHours: number | null }[]> = {
      pump: [],
      pump_gate: [],
      pump_rate: [],
      whale_long: [],
      whale_short: [],
    };
    for (const p of pumps) {
      const v = parseOutcome(p.outcome);
      if (!v || isErr(v) || v.status !== "resolved") continue;
      const key = p.source === "gate" ? "pump_gate" : p.source === "rate" ? "pump_rate" : "pump";
      rowsOf[key].push({
        symbol: p.symbol,
        ts: p.ts,
        dirPct: Math.round((v.side === "short" ? -v.troughPct : v.peakPct) * 100) / 100,
        winHours: v.winHours ?? null,
      });
    }
    for (const a of alerts) {
      const v = parseOutcome(a.outcome);
      if (!v || isErr(v) || v.status !== "resolved") continue;
      const key = a.side === "short" ? "whale_short" : "whale_long";
      rowsOf[key].push({
        symbol: a.symbol,
        ts: a.ts,
        dirPct: Math.round((v.side === "short" ? -v.troughPct : v.peakPct) * 100) / 100,
        winHours: v.winHours ?? null,
      });
    }

    for (const key of Object.keys(rowsOf) as (keyof Scoreboard["groups"])[]) {
      const rows = rowsOf[key];
      const g = groups[key];
      g.total = rows.length;
      resolvedTotal += rows.length;
      if (!rows.length) continue;
      const thr = key === "pump" || key === "pump_gate" || key === "pump_rate" ? 5 : 3;
      const wins = rows.filter((x) => x.dirPct >= thr);
      g.wins = wins.length;
      g.winRate = Math.round((wins.length / rows.length) * 1000) / 10;
      g.medPeakPct = median(rows.map((x) => x.dirPct));
      const wh = wins.map((x) => x.winHours).filter((x): x is number => x !== null);
      g.medWinHours = median(wh);
      for (const r of rows) {
        if (g.best === null || r.dirPct > g.best.pct) g.best = { symbol: r.symbol, ts: r.ts, pct: r.dirPct };
        if (g.worst === null || r.dirPct < g.worst.pct) g.worst = { symbol: r.symbol, ts: r.ts, pct: r.dirPct };
      }
    }
  } catch {
    /* db error — scoreboard kosong */
  }

  return { windowDays: 7, generatedAt: now, groups, resolvedTotal };
}
