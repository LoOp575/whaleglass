import type { OutcomeLike, ReceiptData } from "./receipt";

/**
 * Matematika audit akurasi lintasan pump — murni, tanpa DB, tanpa Binance.
 *
 * Pertanyaan yang dijawab untuk tiap lintasan (catcher / gate / gate2 / rate):
 *  1. Saat alert berbunyi, koin itu SUDAH naik berapa persen dari low 24 jam?
 *  2. Setelah alert, masih naik berapa persen sebelum akhirnya berbalik turun?
 *  3. Setelah puncak, turunnya berapa dalam?
 *  4. Berakhir di mana pada jam ke-24?
 *
 * Semua angka berasal dari struk 24 jam yang sudah tersimpan (5m kline).
 */

export interface AuditRow {
  source: string;
  ts: number;
  price: number;
  risePct: number;
  outcome: string;
}

export type Pct = { p25: number | null; median: number | null; p75: number | null };

export const HIT_LEVELS = [1, 2, 3, 5, 10] as const;

const r2 = (x: number) => Math.round(x * 100) / 100;

export function pctile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const v = lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  return r2(v);
}

export function dist(vals: number[]): Pct | null {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  return { p25: pctile(s, 0.25), median: pctile(s, 0.5), p75: pctile(s, 0.75) };
}

export function medianOf(vals: number[]): number | null {
  return dist(vals)?.median ?? null;
}

interface LaneAcc {
  lane: string;
  signals: number;
  resolved: number;
  running: number;
  failed: number;
  riseAtAlert: number[];
  peakWick: number[];
  peakClose: number[];
  mae: number[];
  dipBeforePeak: number[];
  postPeakDrop: number[];
  final24h: number[];
  peakMinutes: number[];
  holdMinutes: number[];
  hits: number[];
  targetFirst: number;
  stopFirst: number;
  ambiguous: number;
}

function emptyAcc(lane: string): LaneAcc {
  return {
    lane,
    signals: 0,
    resolved: 0,
    running: 0,
    failed: 0,
    riseAtAlert: [],
    peakWick: [],
    peakClose: [],
    mae: [],
    dipBeforePeak: [],
    postPeakDrop: [],
    final24h: [],
    peakMinutes: [],
    holdMinutes: [],
    hits: HIT_LEVELS.map(() => 0),
    targetFirst: 0,
    stopFirst: 0,
    ambiguous: 0,
  };
}

/** Jalur harga versi close (bisa direalisasikan) — bukan wick. */
export function pathFromSeries(r: ReceiptData, refPrice: number) {
  const pts = (r.series ?? []).filter((p) => Number.isFinite(p[1]) && p[1] > 0);
  if (pts.length < 2 || !(refPrice > 0)) return null;
  let peakIdx = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i][1] > pts[peakIdx][1]) peakIdx = i;
  const peakPrice = pts[peakIdx][1];
  const peakTs = pts[peakIdx][0];
  let minAfter = Infinity;
  for (let i = peakIdx; i < pts.length; i++) if (pts[i][1] < minAfter) minAfter = pts[i][1];
  const lastTs = pts[pts.length - 1][0];
  return {
    peakClosePct: r2(((peakPrice - refPrice) / refPrice) * 100),
    postPeakDropPct: Number.isFinite(minAfter) ? r2(((minAfter - peakPrice) / peakPrice) * 100) : null,
    peakMinutes: Math.max(0, Math.round((peakTs - r.ts) / 60)),
    holdMinutes: Math.max(0, Math.round((lastTs - peakTs) / 60)),
  };
}

function push(acc: LaneAcc, r: ReceiptData & OutcomeLike, refPrice: number) {
  const short = r.side === "short";
  const dir = (x: number) => (short ? -x : x);
  // MFE (searah sinyal) & MAE (berlawanan) harus mengikuti sisi: untuk short,
  // keuntungan datang dari trough dan kerugian dari peak.
  const mfe = short ? -r.troughPct : r.peakPct;
  const mae = Math.max(0, short ? r.peakPct : -r.troughPct);
  acc.resolved++;
  acc.peakWick.push(r2(mfe));
  acc.mae.push(r2(mae));
  acc.final24h.push(r2(dir(r.pnlPct)));
  if (typeof r.dipBeforePeakPct === "number") acc.dipBeforePeak.push(r2(dir(r.dipBeforePeakPct)));
  const p = pathFromSeries(r, refPrice);
  if (p) {
    acc.peakClose.push(p.peakClosePct);
    if (p.postPeakDropPct !== null) acc.postPeakDrop.push(p.postPeakDropPct);
    acc.peakMinutes.push(p.peakMinutes);
    acc.holdMinutes.push(p.holdMinutes);
  }
  for (let i = 0; i < HIT_LEVELS.length; i++) if (mfe >= HIT_LEVELS[i]) acc.hits[i]++;
  if (r.firstHit === "target") acc.targetFirst++;
  else if (r.firstHit === "stop") acc.stopFirst++;
  else if (r.firstHit === "ambiguous") acc.ambiguous++;
}

function summarize(acc: LaneAcc) {
  const n = acc.resolved;
  const share = (x: number) => (n ? Math.round((x / n) * 1000) / 10 : null);
  const firstKnown = acc.targetFirst + acc.stopFirst;
  const touchPct: Record<string, number | null> = {};
  for (let i = 0; i < HIT_LEVELS.length; i++) touchPct[String(HIT_LEVELS[i])] = share(acc.hits[i]);
  return {
    lane: acc.lane,
    signals: acc.signals,
    resolved: acc.resolved,
    running: acc.running,
    failed: acc.failed,
    riseAtAlertPct: dist(acc.riseAtAlert),
    peakAfterAlertPct: dist(acc.peakWick),
    peakAfterAlertClosePct: dist(acc.peakClose),
    maePct: dist(acc.mae),
    postPeakDropPct: dist(acc.postPeakDrop),
    dipBeforePeakPct: dist(acc.dipBeforePeak),
    final24hPct: dist(acc.final24h),
    endPositivePct: n ? Math.round((acc.final24h.filter((x) => x > 0).length / n) * 1000) / 10 : null,
    minutesToPeak: dist(acc.peakMinutes),
    minutesAfterPeak: dist(acc.holdMinutes),
    touchPct,
    targetBeforeStopPct: firstKnown ? Math.round((acc.targetFirst / firstKnown) * 1000) / 10 : null,
    firstHitKnown: firstKnown,
    ambiguous: acc.ambiguous,
  };
}

export type LaneSummary = ReturnType<typeof summarize>;

export const LANE_ORDER = ["catcher", "gate", "gate2", "rate", "rate2"];

export interface DuelBucket {
  hours: number;
  lanes: Record<
    string,
    { signals: number; resolved: number; touch5Pct: number; medPeakPct: number | null; medFinalPct: number | null }
  >;
}

/**
 * @param parse  fungsi parser struk (disuntikkan supaya file ini bebas dari
 *               impor Prisma/DB dan bisa diuji murni).
 */
export function buildAudit(
  rows: AuditRow[],
  parse: (json: string) => (ReceiptData & OutcomeLike) | null,
  opts: { now: number; duelHours?: number[] }
) {
  const lanes = new Map<string, LaneAcc>();
  const get = (lane: string) => {
    if (!lanes.has(lane)) lanes.set(lane, emptyAcc(lane));
    return lanes.get(lane)!;
  };

  for (const row of rows) {
    const lane = row.source || "catcher";
    const acc = get(lane);
    acc.signals++;
    const v = parse(row.outcome);
    if (!v) {
      acc.running++;
      continue;
    }
    if (v.err) {
      acc.failed++;
      continue;
    }
    if (v.status !== "resolved") {
      acc.running++;
      continue;
    }
    if (!Number.isFinite(row.risePct)) continue;
    acc.riseAtAlert.push(r2(row.risePct));
    push(acc, v, row.price);
  }

  const out = [...lanes.values()]
    .sort((a, b) => {
      const ia = LANE_ORDER.indexOf(a.lane);
      const ib = LANE_ORDER.indexOf(b.lane);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    })
    .map(summarize);

  const duelWindow: DuelBucket[] = (opts.duelHours ?? [24, 48, 72]).map((h) => {
    const start = opts.now - h * 3600;
    const res: DuelBucket["lanes"] = {};
    for (const lane of ["catcher", "gate", "gate2", "rate"]) {
      const sel = rows.filter((r) => (r.source || "catcher") === lane && r.ts >= start);
      const peakVals: number[] = [];
      const finalVals: number[] = [];
      let touch5 = 0;
      for (const r of sel) {
        const v = parse(r.outcome);
        if (!v || v.err || v.status !== "resolved") continue;
        peakVals.push(r2(v.peakPct));
        finalVals.push(r2(v.pnlPct));
        if (v.peakPct >= 5) touch5++;
      }
      res[lane] = {
        signals: sel.length,
        resolved: peakVals.length,
        touch5Pct: peakVals.length ? Math.round((touch5 / peakVals.length) * 1000) / 10 : 0,
        medPeakPct: medianOf(peakVals),
        medFinalPct: medianOf(finalVals),
      };
    }
    return { hours: h, lanes: res };
  });

  return { lanes: out, duelWindow };
}
