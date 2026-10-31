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
 * Cache: kolom `outcome` (JSON). Resolved v2 dihitung sekali; running
 * di-refresh maksimal tiap 2 menit. Kegagalan kline ditandai {"err":1}
 * selama 1 jam lalu dicoba lagi, bukan dianggap permanen.
 */
import { db } from "@/lib/db";
import { getKlinesFromBulk } from "./binance";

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
  troughTs?: number;
  troughPct: number;
  last: number; // harga terakhir dalam window
  pnlPct: number; // (last - ref) / ref * 100
  win: boolean;
  threshold: number; // % ambang target/stop simetris
  winTs: number | null; // detik pertama ambang searah tersentuh
  winHours: number | null; // jam sampai ambang searah tersentuh
  stopTs?: number | null; // detik pertama ambang berlawanan tersentuh
  firstHit?: "target" | "stop" | "ambiguous" | null; // urutan pada resolusi 5m
  mfePct?: number; // excursi maksimum searah sinyal
  maePct?: number; // excursi maksimum berlawanan (magnitudo >= 0)
  finalDirPct?: number; // pnlPct yang sudah diarahkan sesuai side
  dipBeforePeakPct?: number; // low terendah sebelum peak searah (PumpGlass: dip before peak)
  dipBeforePeakTs?: number | null;
  peakAfterSec?: number | null; // detik dari alert sampai peak searah
  evaluationVersion?: number;
  computedAt: number;
}

const WINDOW_SEC = 24 * 3600;
const RETAIN_SEC = 7 * 24 * 3600; // scoreboard memakai 7 hari terakhir
const RUNNING_TTL_MS = 2 * 60_000; // refresh struk running maks tiap 2 menit
const ERR_TTL_MS = 60 * 60_000; // kegagalan kline dicoba lagi setelah 1 jam
export const RECEIPT_RECENT_TTL_SEC = 900; // feed publik: running >15 menit wajib refresh/nonaktif
const MAX_POINTS = 96;
const EVALUATION_VERSION = 4;

function receiptComputedAtSec(out: ReceiptData): number {
  const raw = out.computedAt ?? 0;
  // computeReceipt memakai Date.now() (milidetik); normalisasi defensif untuk
  // cache lama yang mungkin memakai detik.
  return raw > 10_000_000_000 ? Math.floor(raw / 1000) : Math.floor(raw);
}

function receiptNeedsRefresh(out: ReceiptData | null, sigTs: number, staleAfterSec: number): boolean {
  if (!out) return true;
  const now = Math.floor(Date.now() / 1000);
  if ((out.evaluationVersion ?? 0) !== EVALUATION_VERSION) return true;
  if (out.status === "running") {
    const computedAt = receiptComputedAtSec(out);
    if (!computedAt || now - computedAt > staleAfterSec) return true;
    // Running yang dihitung setelah window 24h seharusnya sudah resolved;
    // bila masih running, paksa hitung ulang agar tidak macet selamanya.
    if (computedAt >= sigTs + WINDOW_SEC + 120) return true;
  }
  return false;
}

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

  // Struk adalah pekerjaan latar (backfill/cache), bukan request yang menunggu
  // di jalur kritis pengguna; lane bulk membuat backfill paralel tanpa
  // menembus batas rate-limit Binance.
  let raw = await getKlinesFromBulk(input.symbol, "5m", ts, 300);
  let window = raw.filter((k) => k.time >= ts && k.time < ts + WINDOW_SEC);
  if (!window.length) {
    // Binance kadang membalik [] utk startTime sangat segar (edge pembentukan
    // candle) — ulang sekali mundur 1 jam, filter tetap jaga window 24 jam.
    raw = await getKlinesFromBulk(input.symbol, "5m", ts - 3600, 300);
    window = raw.filter((k) => k.time + 300 > ts && k.time < ts + WINDOW_SEC);
  }
  if (!window.length) throw new Error("klines_unavailable");

  const refPrice = input.refPrice > 0 ? input.refPrice : window[0].open;
  let peak = -Infinity;
  let peakTs = ts;
  let trough = Infinity;
  let troughTs = ts;
  let winTs: number | null = null;
  let stopTs: number | null = null;
  let firstHit: ReceiptData["firstHit"] = null;
  const winLevel = refPrice * (1 + threshold / 100);
  const loseLevel = refPrice * (1 - threshold / 100);

  for (const k of window) {
    if (k.high > peak) {
      peak = k.high;
      peakTs = k.time;
    }
    if (k.low < trough) {
      trough = k.low;
      troughTs = k.time;
    }

    const favorable = side === "long" ? k.high >= winLevel : k.low <= loseLevel;
    const adverse = side === "long" ? k.low <= loseLevel : k.high >= winLevel;
    if (winTs === null && favorable) winTs = k.time;
    if (stopTs === null && adverse) stopTs = k.time;
    if (firstHit === null && (favorable || adverse)) {
      firstHit = favorable && adverse ? "ambiguous" : favorable ? "target" : "stop";
    }
  }

  const pct = (p: number) => ((p - refPrice) / refPrice) * 100;
  const favorablePeakTs = side === "short" ? troughTs : peakTs;
  let dipBeforePeakPrice = side === "short" ? -Infinity : Infinity;
  let dipBeforePeakTs: number | null = null;
  for (const k of window) {
    if (k.time > favorablePeakTs) break;
    if (side === "short") {
      if (k.high > dipBeforePeakPrice) {
        dipBeforePeakPrice = k.high;
        dipBeforePeakTs = k.time;
      }
    } else if (k.low < dipBeforePeakPrice) {
      dipBeforePeakPrice = k.low;
      dipBeforePeakTs = k.time;
    }
  }
  const last = window[window.length - 1].close;
  const lastCloseTs = window[window.length - 1].time + 300;
  // Resolved hanya setelah candle 5m terakhir dalam window benar-benar
  // tutup. Mengunci cache dari candle yang masih berjalan bisa membekukan
  // high/low/close final yang belum selesai.
  const status: ReceiptData["status"] =
    now >= ts + WINDOW_SEC && lastCloseTs >= ts + WINDOW_SEC - 300 && lastCloseTs <= now
      ? "resolved"
      : "running";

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
    troughTs,
    troughPct: Math.round(pct(trough) * 100) / 100,
    last,
    pnlPct: Math.round(pct(last) * 100) / 100,
    win: winTs !== null,
    threshold,
    winTs,
    winHours: winTs !== null ? Math.round(((winTs - ts) / 3600) * 10) / 10 : null,
    stopTs,
    firstHit,
    mfePct: Math.round((side === "short" ? -pct(trough) : pct(peak)) * 100) / 100,
    maePct:
      Math.round(Math.max(0, side === "short" ? pct(peak) : -pct(trough)) * 100) / 100,
    finalDirPct: Math.round((side === "short" ? -pct(last) : pct(last)) * 100) / 100,
    dipBeforePeakPct: Number.isFinite(dipBeforePeakPrice)
      ? Math.round(pct(dipBeforePeakPrice) * 100) / 100
      : undefined,
    dipBeforePeakTs,
    peakAfterSec: Math.max(0, favorablePeakTs - ts),
    evaluationVersion: EVALUATION_VERSION,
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
 * Optimistic persistence: hanya timpa outcome bila isinya masih persis
 * seperti yang dibaca sebelum komputasi dimulai. Instance lain yang sudah
 * menulis hasil lebih baru/resolved tidak boleh dikalahkan proses lambat.
 */
async function persistOutcome(
  kind: ReceiptKind,
  id: string,
  expectedOutcome: string,
  nextOutcome: string
): Promise<boolean> {
  try {
    const result =
      kind === "pump"
        ? await db.pumpSignal.updateMany({
            where: { id, outcome: expectedOutcome },
            data: { outcome: nextOutcome },
          })
        : await db.alert.updateMany({
            where: { id, outcome: expectedOutcome },
            data: { outcome: nextOutcome },
          });
    return result.count > 0;
  } catch {
    return false;
  }
}

async function latestOutcome(
  kind: ReceiptKind,
  id: string
): Promise<(ReceiptData & OutcomeLike) | null> {
  try {
    const row =
      kind === "pump"
        ? await db.pumpSignal.findUnique({ where: { id }, select: { outcome: true } })
        : await db.alert.findUnique({ where: { id }, select: { outcome: true } });
    return row ? parseOutcome(row.outcome) : null;
  } catch {
    return null;
  }
}

/**
 * Struk utk baris DB (PumpSignal | Alert) — baca cache, hitung bila perlu,
 * tulis balik. Error Binance pada struk resolved-age ditandai {"err":1}
 * agar tidak dicoba ulang terus; error running dibiarkan transient.
 */
export async function receiptForRow(
  kind: ReceiptKind,
  row: {
    id: string;
    symbol: string;
    price: number;
    ts: number;
    side?: string;
    outcome: string;
    source?: string;
    type?: string;
    createdAt?: Date;
  }
): Promise<ReceiptData | { err: 1 }> {
  // Likuidasi tidak mempunyai tesis arah trade yang terdefinisi: field side
  // berarti posisi yang dilikuidasi. Jangan paksa menjadi long/short receipt.
  if (kind === "whale" && row.type === "whale_liq") return { err: 1 };

  const detectedTs = row.createdAt
    ? Math.floor(row.createdAt.getTime() / 1000)
    : row.ts;
  let evalTs = row.ts;
  let evalPrice = row.price;

  // Pump Rate dapat terdeteksi sampai 90 menit setelah candle bakar close.
  // Evaluasi realistis dimulai saat baris dibuat (waktu deteksi DB), dengan
  // harga open candle 5m berikutnya sebagai proksi entry yang tersedia.
  if (kind === "pump" && (row.source === "rate" || row.source === "rate2") && detectedTs > row.ts) {
    evalTs = detectedTs;
    evalPrice = 0;
  }
  // Baris whale_entry lama memakai open candle sebagai ts. Bila DB membuat
  // baris jauh setelahnya, evaluasi dari waktu deteksi; baris baru sudah
  // memakai ts/harga saat deteksi sehingga tidak berubah.
  if (kind === "whale" && row.type === "whale_entry" && detectedTs > row.ts + 120) {
    evalTs = detectedTs;
    evalPrice = 0;
  }

  const cached = parseOutcome(row.outcome);
  if (
    cached &&
    !isErr(cached) &&
    freshEnough(cached as ReceiptData) &&
    (cached as ReceiptData).ts === evalTs &&
    (cached as ReceiptData).evaluationVersion === EVALUATION_VERSION
  ) {
    return cached as ReceiptData;
  }
  if (isErr(cached)) {
    const errAt = (cached as OutcomeLike).computedAt ?? 0;
    if (errAt && Date.now() - errAt < ERR_TTL_MS) return { err: 1 };
    // Error lama/tanpa timestamp bukan vonis permanen: outage Binance
    // sesaat tidak boleh menghapus satu sinyal dari scoreboard selamanya.
  }

  const now = Math.floor(Date.now() / 1000);
  try {
    const r = await computeReceipt({
      kind,
      symbol: row.symbol,
      side: row.side ?? "long",
      refPrice: evalPrice,
      ts: evalTs,
    });
    const json = JSON.stringify(r);
    const persisted = await persistOutcome(kind, row.id, row.outcome, json);
    if (!persisted) {
      const latest = await latestOutcome(kind, row.id);
      if (
        latest &&
        !isErr(latest) &&
        latest.evaluationVersion === EVALUATION_VERSION &&
        latest.ts === evalTs &&
        (latest.status === "resolved" || latest.computedAt >= r.computedAt)
      ) {
        return latest as ReceiptData;
      }
    }
    return r;
  } catch {
    // recompute gagal (mis. egress kena ban): jika ada cache lama, sajikan
    // saja (honest-stale) daripada kosong; tanpa cache → sesuaikan status
    if (cached && !isErr(cached)) return cached as ReceiptData;
    if (now - evalTs >= WINDOW_SEC) {
      const errJson = JSON.stringify({ err: 1, computedAt: Date.now() });
      await persistOutcome(kind, row.id, row.outcome, errJson);
      return { err: 1 };
    }
    throw new Error("klines_unavailable");
  }
}

const gRecentRefresh = globalThis as unknown as {
  __wg_receipt_recent_refresh?: Map<string, Promise<void>>;
};

/**
 * Receipt untuk feed publik tanpa menyajikan nilai running basi sebagai
 * fakta final. Bila cache masih segar, kembalikan langsung. Bila basi,
 * jadwalkan hitung ulang di latar (didedupe per baris) dan kembalikan null
 * supaya caller dapat menyembunyikan baris untuk poll ini.
 */
export function recentReceiptForRow(
  kind: ReceiptKind,
  row: Parameters<typeof receiptForRow>[1],
  opts: { scheduleRefresh?: boolean } = {}
): ReceiptData | null {
  if (kind === "whale" && row.type === "whale_liq") return null;
  const cached = parseOutcome(row.outcome);
  const data = cached && !isErr(cached) ? (cached as ReceiptData) : null;
  if (data && !receiptNeedsRefresh(data, data.ts, RECEIPT_RECENT_TTL_SEC)) return data;
  if (opts.scheduleRefresh === false) return null;

  const inFlight = (gRecentRefresh.__wg_receipt_recent_refresh ??= new Map());
  const key = `${kind}:${row.id}`;
  if (!inFlight.has(key)) {
    const job = receiptForRow(kind, row)
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  return null;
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
      where: {
        ts: { gte: since },
        OR: [
          { outcome: "" },
          {
            AND: [
              { outcome: { contains: '"status":"resolved"' } },
              { NOT: { outcome: { contains: '"evaluationVersion":4' } } },
            ],
          },
        ],
      },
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
      where: {
        ts: { gte: since, lte: now - WINDOW_SEC },
        price: { gt: 0 },
        OR: [
          { outcome: "" },
          { outcome: { contains: '"status":"running"' } },
          {
            AND: [
              { outcome: { contains: '"status":"resolved"' } },
              { NOT: { outcome: { contains: '"evaluationVersion":4' } } },
            ],
          },
        ],
        type: { not: "whale_liq" },
        side: { in: ["long", "short"] },
      },
      orderBy: { ts: "asc" },
      take: per,
    });
    await Promise.all(alerts.map(async (a) => {
      try {
        await receiptForRow("whale", a);
        done += 1;
      } catch {
        /* transient */
      }
    }));
  } catch {
    /* db error */
  }
  return done;
}

// ---------- scoreboard ----------

export interface GroupStat {
  total: number; // kompatibilitas lama: jumlah resolved yang masuk agregat
  eligible: number; // sinyal yang window 24 jamnya sudah selesai dalam 7 hari
  resolved: number;
  unresolved: number;
  resolvedRate: number | null; // resolved / eligible
  wins: number;
  winRate: number; // %
  medPeakPct: number | null; // keuntungan maksimum searah sinyal (median)
  medMaePct: number | null; // excursi maksimum berlawanan (median magnitudo)
  medFinalPct: number | null; // return akhir 24j searah sinyal (median)
  positiveFinalRate: number | null; // % berakhir positif searah sinyal
  targetFirst: number;
  targetFirstRate: number | null;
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
  return {
    total: 0,
    eligible: 0,
    resolved: 0,
    unresolved: 0,
    resolvedRate: null,
    wins: 0,
    winRate: 0,
    medPeakPct: null,
    medMaePct: null,
    medFinalPct: null,
    positiveFinalRate: null,
    targetFirst: 0,
    targetFirstRate: null,
    medWinHours: null,
    best: null,
    worst: null,
  };
}

/** Sumber pump yang sah untuk scoreboard (gate2 = Pump Gate flow). */
export function isPumpSource(s: string): s is keyof typeof GROUP_BY_SOURCE {
  return s === "catcher" || s === "gate" || s === "rate" || s === "rate2" || s === "gate2";
}

/** Pemetaan sumber → grup scoreboard. */
export const GROUP_BY_SOURCE = {
  catcher: "pump",
  gate: "pump_gate",
  rate: "pump_rate",
  rate2: "pump_rate_v2",
  gate2: "pump_gate2",
} as const;

export interface Scoreboard {
  windowDays: number;
  generatedAt: number;
  groups: {
    pump: GroupStat;
    pump_gate: GroupStat;
    pump_rate: GroupStat;
    pump_rate_v2: GroupStat;
    pump_gate2: GroupStat;
    whale_long: GroupStat;
    whale_short: GroupStat;
  };
  byType: Record<string, GroupStat>;
  eligibleTotal: number;
  resolvedTotal: number;
  unresolvedTotal: number;
}

/** Agregat semua struk resolved dalam 7 hari — murni dari cache DB (tanpa call Binance). */
export async function scoreboard(): Promise<Scoreboard> {
  const now = Math.floor(Date.now() / 1000);
  const since = now - RETAIN_SEC;
  const groups: Scoreboard["groups"] = {
    pump: emptyGroup(),
    pump_gate: emptyGroup(),
    pump_rate: emptyGroup(),
    pump_rate_v2: emptyGroup(),
    pump_gate2: emptyGroup(),
    whale_long: emptyGroup(),
    whale_short: emptyGroup(),
  };
  const byType: Record<string, GroupStat> = {};
  let eligibleTotal = 0;
  let resolvedTotal = 0;
  let unresolvedTotal = 0;

  interface StatRow {
    symbol: string;
    ts: number;
    dirPct: number;
    finalPct: number;
    maePct: number;
    firstHit: ReceiptData["firstHit"];
    winHours: number | null;
  }

  const toStatRow = (symbol: string, ts: number, v: ReceiptData): StatRow => {
    const short = v.side === "short";
    return {
      symbol,
      ts,
      dirPct: Math.round((short ? -v.troughPct : v.peakPct) * 100) / 100,
      finalPct: Math.round((short ? -v.pnlPct : v.pnlPct) * 100) / 100,
      maePct:
        Math.round(Math.max(0, short ? v.peakPct : -v.troughPct) * 100) / 100,
      firstHit: v.firstHit ?? null,
      winHours: v.winHours ?? null,
    };
  };

  const fillGroup = (g: GroupStat, rows: StatRow[], thr: number) => {
    g.total = rows.length;
    g.resolved = rows.length;
    if (!rows.length) return;

    const wins = rows.filter((x) => x.dirPct >= thr);
    g.wins = wins.length;
    g.winRate = Math.round((wins.length / rows.length) * 1000) / 10;
    g.medPeakPct = median(rows.map((x) => x.dirPct));
    g.medMaePct = median(rows.map((x) => x.maePct));
    g.medFinalPct = median(rows.map((x) => x.finalPct));
    g.positiveFinalRate =
      Math.round((rows.filter((x) => x.finalPct > 0).length / rows.length) * 1000) / 10;

    const firstKnown = rows.filter((x) => x.firstHit === "target" || x.firstHit === "stop");
    g.targetFirst = firstKnown.filter((x) => x.firstHit === "target").length;
    g.targetFirstRate = firstKnown.length
      ? Math.round((g.targetFirst / firstKnown.length) * 1000) / 10
      : null;

    const wh = wins.map((x) => x.winHours).filter((x): x is number => x !== null);
    g.medWinHours = median(wh);
    for (const r of rows) {
      if (g.best === null || r.dirPct > g.best.pct) {
        g.best = { symbol: r.symbol, ts: r.ts, pct: r.dirPct };
      }
      if (g.worst === null || r.dirPct < g.worst.pct) {
        g.worst = { symbol: r.symbol, ts: r.ts, pct: r.dirPct };
      }
    }
  };

  try {
    const pumps = await db.pumpSignal.findMany({
      where: { ts: { gte: since }, outcome: { not: "" } },
    });
    const alerts = await db.alert.findMany({
      where: {
        ts: { gte: since },
        outcome: { not: "" },
        price: { gt: 0 },
        type: { not: "whale_liq" },
        side: { in: ["long", "short"] },
      },
    });

    const rowsOf: Record<keyof Scoreboard["groups"], StatRow[]> = {
      pump: [],
      pump_gate: [],
      pump_rate: [],
      pump_rate_v2: [],
      pump_gate2: [],
      whale_long: [],
      whale_short: [],
    };
    const typeRows = new Map<string, { rows: StatRow[]; thr: number }>();
    const pushType = (key: string, row: StatRow, thr: number) => {
      const current = typeRows.get(key) ?? { rows: [], thr };
      current.rows.push(row);
      typeRows.set(key, current);
    };

    for (const p of pumps) {
      const v = parseOutcome(p.outcome);
      if (!v || isErr(v) || v.status !== "resolved") continue;
      const source = isPumpSource(p.source) ? p.source : "catcher";
      const key = GROUP_BY_SOURCE[source];
      const row = toStatRow(p.symbol, p.ts, v as ReceiptData);
      rowsOf[key].push(row);
      pushType(`pump:${source}`, row, 5);
    }

    for (const a of alerts) {
      const v = parseOutcome(a.outcome);
      if (!v || isErr(v) || v.status !== "resolved") continue;
      if (a.side !== "long" && a.side !== "short") continue;
      const row = toStatRow(a.symbol, a.ts, v as ReceiptData);
      rowsOf[a.side === "short" ? "whale_short" : "whale_long"].push(row);
      pushType(`${a.type}:${a.side}`, row, 3);
    }

    for (const key of Object.keys(rowsOf) as (keyof Scoreboard["groups"])[]) {
      fillGroup(groups[key], rowsOf[key], key.startsWith("pump") ? 5 : 3);
      resolvedTotal += rowsOf[key].length;
    }
    for (const [key, value] of [...typeRows.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      byType[key] = emptyGroup();
      fillGroup(byType[key], value.rows, value.thr);
    }

    // Penyebut jujur: berapa sinyal yang window 24 jamnya sudah selesai
    // (eligible), berapa yang receipt-nya benar-benar resolved, dan berapa
    // yang masih tertunda. Agregat win/peak/final tetap hanya dari resolved,
    // tetapi UI/API tidak boleh menyembunyikan selisihnya.
    const eligibleWhere = { ts: { gte: since, lte: now - WINDOW_SEC } };
    const [pumpCounts, whaleCounts, whaleTypeCounts] = await Promise.all([
      db.pumpSignal.groupBy({
        by: ["source"],
        where: eligibleWhere,
        _count: { _all: true },
      }),
      db.alert.groupBy({
        by: ["side"],
        where: {
          ...eligibleWhere,
          price: { gt: 0 },
          type: { not: "whale_liq" },
          side: { in: ["long", "short"] },
        },
        _count: { _all: true },
      }),
      db.alert.groupBy({
        by: ["type", "side"],
        where: {
          ...eligibleWhere,
          price: { gt: 0 },
          type: { not: "whale_liq" },
          side: { in: ["long", "short"] },
        },
        _count: { _all: true },
      }),
    ]);
    const applyEligible = (g: GroupStat, eligible: number) => {
      g.eligible = Math.max(eligible, g.resolved);
      g.unresolved = Math.max(0, g.eligible - g.resolved);
      g.resolvedRate = g.eligible
        ? Math.round((g.resolved / g.eligible) * 1000) / 10
        : null;
    };
    for (const row of pumpCounts) {
      const source = isPumpSource(row.source) ? row.source : "catcher";
      const key = GROUP_BY_SOURCE[source];
      const count = row._count._all;
      applyEligible(groups[key], groups[key].eligible + count);
      const typeKey = `pump:${source}`;
      if (!byType[typeKey]) {
        byType[typeKey] = emptyGroup();
        fillGroup(byType[typeKey], [], 5);
      }
      applyEligible(byType[typeKey], byType[typeKey].eligible + count);
    }
    for (const row of whaleCounts) {
      if (row.side !== "long" && row.side !== "short") continue;
      const key = row.side === "short" ? "whale_short" : "whale_long";
      applyEligible(groups[key], row._count._all);
    }
    for (const row of whaleTypeCounts) {
      if (row.side !== "long" && row.side !== "short") continue;
      const typeKey = `${row.type}:${row.side}`;
      if (!byType[typeKey]) {
        byType[typeKey] = emptyGroup();
        fillGroup(byType[typeKey], [], 3);
      }
      applyEligible(byType[typeKey], row._count._all);
    }
    for (const g of Object.values(groups)) {
      eligibleTotal += g.eligible;
      unresolvedTotal += g.unresolved;
    }
  } catch {
    /* db error — scoreboard kosong */
  }

  return {
    windowDays: 7,
    generatedAt: now,
    groups,
    byType,
    eligibleTotal,
    resolvedTotal,
    unresolvedTotal,
  };
}
