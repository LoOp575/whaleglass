/**
 * Binance USDT-M Futures REST client with in-memory TTL cache,
 * a global pacing queue (protects against IP bans on /futures/data
 * endpoints) and ban-aware backoff.
 */
const FAPI = "https://fapi.binance.com";

type CacheEntry = { t: number; data: unknown };
const memo = new Map<string, CacheEntry>();

// ---- global pacing: serial queue, min gap between any two requests ----
const MIN_GAP_MS = 400;
const g = globalThis as unknown as {
  __wg_lastReq?: number;
  __wg_queue?: Promise<unknown>;
  __wg_bannedUntil?: number;
  __wg_inFlight?: Map<string, Promise<unknown>>;
};

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Gabungkan panggilan identik yang sedang berjalan. Dedupe harus terjadi
 * sebelum antrean serial: bila menunggu di dalam queued(), panggilan kedua
 * baru mulai setelah panggilan pertama selesai dan tetap fetch ulang.
 */
function dedupeInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const flights = (g.__wg_inFlight ??= new Map<string, Promise<unknown>>());
  const existing = flights.get(key);
  if (existing) return existing as Promise<T>;

  const task = (async () => fn())();
  flights.set(key, task as Promise<unknown>);
  return task.finally(() => {
    if (flights.get(key) === task) flights.delete(key);
  }) as Promise<T>;
}

async function queued<T>(fn: () => Promise<T>, ignoreBan = false): Promise<T> {
  const run = (g.__wg_queue ?? Promise.resolve()) as Promise<unknown>;
  const task = run
    .catch(() => {})
    .then(async () => {
      // ban-aware pause (probes bypass it — that is the whole point)
      if (!ignoreBan) {
        const until = g.__wg_bannedUntil ?? 0;
        if (until > Date.now()) throw new Error(`binance banned until ${until}`);
      }
      const last = g.__wg_lastReq ?? 0;
      const wait = last + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      g.__wg_lastReq = Date.now();
      return fn();
    });
  g.__wg_queue = task.catch(() => {});
  return task as Promise<T>;
}

async function paced<T>(fn: () => Promise<T>): Promise<T> {
  return queued(fn);
}

const g2 = globalThis as unknown as { __wg_lastProbe?: number };

/**
 * Cheap liveness probe while banned: the sandbox egress IP rotates,
 * so a Binance ban may no longer apply to the current egress.
 * Try /fapi/v1/ping (weight 1); on success clear the ban flag.
 * Returns true when requests can flow again.
 */
export async function probeBinance(): Promise<boolean> {
  const now = Date.now();
  if (now - (g2.__wg_lastProbe ?? 0) < 5 * 60_000) return !isBanned();
  g2.__wg_lastProbe = now;
  try {
    await queued(() => fetch(FAPI + "/fapi/v1/ping", {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    }).then((r) => {
      if (!r.ok) throw new Error(`ping ${r.status}`);
    }), true);
    if (g.__wg_bannedUntil) g.__wg_bannedUntil = 0;
    return true;
  } catch {
    return false;
  }
}

function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return Promise.resolve(hit.data as T);
  return dedupeInFlight(`cached:${key}`, () =>
    paced(fn).then((data) => {
      memo.set(key, { t: Date.now(), data });
      return data;
    })
  );
}

async function fapi<T>(path: string, tries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(FAPI + path, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (res.status === 418 || res.status === 429) {
        // parse "banned until <ms>" when present; otherwise assume 3 minutes
        let until = Date.now() + 180_000;
        try {
          const body = (await res.json()) as { msg?: string };
          const m = body.msg?.match(/banned until (\d+)/);
          if (m) until = parseInt(m[1], 10);
        } catch { /* keep default */ }
        if (until > (g.__wg_bannedUntil ?? 0)) g.__wg_bannedUntil = until;
        throw new Error(`binance rate-limited until ${until}`);
      }
      if (!res.ok) throw new Error(`binance ${res.status} ${path}`);
      return (await res.json()) as T;
    } catch (e) {
      lastErr = e;
      if (String((e as Error).message).includes("banned")) break; // no hammering
      await sleep(1_200 * (i + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("binance failed");
}

/**
 * Lane "bulk" untuk pekerjaan yang memang membutuhkan banyak kline sekaligus
 * (mis. finalisasi backlog episode 24 jam). Antrean utama sengaja serial
 * dengan jeda 400 ms agar aman untuk trafik pengguna; lane ini memakai
 * konkurensi kecil + jeda 250 ms, tetap jauh di bawah batas Binance
 * (klines limit>1000 = weight 10, 2400 weight/menit => maks ~240 req/menit).
 */
const gBulkLane = globalThis as unknown as {
  __wg_bulk_lane?: { inflight: number; lastAt: number };
};

const BULK_MAX_INFLIGHT = 3;
const BULK_GAP_MS = 250;

async function bulkSlot(): Promise<void> {
  const lane = (gBulkLane.__wg_bulk_lane ??= { inflight: 0, lastAt: 0 });
  while (lane.inflight >= BULK_MAX_INFLIGHT) await sleep(40);
  const wait = lane.lastAt + BULK_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lane.lastAt = Date.now();
  lane.inflight += 1;
}

async function fapiBulk<T>(path: string, tries = 3): Promise<T> {
  const q = path.indexOf("?");
  const encodedPath =
    q >= 0 ? `${path.slice(0, q)}?${new URLSearchParams(path.slice(q + 1)).toString()}` : path;
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    if (isBanned()) throw new Error("binance banned");
    await bulkSlot();
    const lane = (gBulkLane.__wg_bulk_lane ??= { inflight: 0, lastAt: 0 });
    try {
      const res = await fetch(FAPI + encodedPath, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      });
      if (res.status === 418 || res.status === 429) {
        let until = Date.now() + 180_000;
        try {
          const body = (await res.json()) as { msg?: string };
          const m = body.msg?.match(/banned until (\d+)/);
          if (m) until = parseInt(m[1], 10);
        } catch { /* keep default */ }
        if (until > (g.__wg_bannedUntil ?? 0)) g.__wg_bannedUntil = until;
        throw new Error(`binance rate-limited until ${until}`);
      }
      if (!res.ok) throw new Error(`binance ${res.status} ${encodedPath}`);
      return (await res.json()) as T;
    } catch (e) {
      lastErr = e;
      if (String((e as Error).message).includes("banned")) break;
      await sleep(800 * (i + 1));
    } finally {
      lane.inflight = Math.max(0, lane.inflight - 1);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("binance bulk failed");
}

/** Kline startTime lewat lane bulk (khusus pekerjaan massal, bukan request user). */
export function getKlinesFromBulk(
  symbol: string,
  interval: string,
  startTimeSec: number,
  limit = 300
): Promise<Kline[]> {
  const key = `klfb:${symbol}:${interval}:${startTimeSec}:${limit}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 60_000) return Promise.resolve(hit.data as Kline[]);
  return dedupeInFlight(key, async () => {
    const rows = await fapiBulk<(string | number)[][]>(
      `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${startTimeSec * 1000}&limit=${limit}`
    );
    const klines = rows.map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: parseFloat(String(k[1])),
      high: parseFloat(String(k[2])),
      low: parseFloat(String(k[3])),
      close: parseFloat(String(k[4])),
      volume: parseFloat(String(k[5])),
      quote: parseFloat(String(k[7])),
      takerBuyBase: parseFloat(String(k[9])),
    }));
    memo.set(key, { t: Date.now(), data: klines });
    return klines;
  });
}

export function isBanned(): boolean {
  return (g.__wg_bannedUntil ?? 0) > Date.now();
}

export function bannedUntil(): number {
  return Math.floor((g.__wg_bannedUntil ?? 0) / 1000);
}

export interface Kline {
  time: number; // seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // base units
  quote: number;
  takerBuyBase: number;
}

/** Parse a Binance Data Vault kline CSV row. */
function csvToKline(line: string): Kline | null {
  const c = line.split(",");
  if (c.length < 10 || c[0] === "open_time") return null;
  return {
    time: Math.floor(Number(c[0]) / 1000),
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
    volume: parseFloat(c[5]),
    quote: parseFloat(c[7]),
    takerBuyBase: parseFloat(c[9]),
  };
}

/** Fetch one daily kline zip from the Binance Data Vault CDN (not rate-limited). */
async function vaultDay(symbol: string, interval: string, date: string): Promise<Kline[]> {
  const encodedSymbol = encodeURIComponent(symbol);
  const url = `https://data.binance.vision/data/futures/um/daily/klines/${encodedSymbol}/${encodeURIComponent(interval)}/${encodedSymbol}-${encodeURIComponent(interval)}-${date}.zip`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!res.ok) throw new Error(`vault ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const { execFile } = await import("child_process");
  const { mkdtempSync, writeFileSync, readdirSync, rmSync } = await import("fs");
  const { tmpdir } = await import("os");
  const { join } = await import("path");
  const dir = mkdtempSync(join(tmpdir(), "wgk-"));
  try {
    const zip = join(dir, "k.zip");
    writeFileSync(zip, buf);
    await new Promise<void>((resolve, reject) =>
      execFile("unzip", ["-o", zip, "-d", dir], (err) => (err ? reject(err) : resolve()))
    );
    const csv = readdirSync(dir).find((f) => f.endsWith(".csv"));
    if (!csv) throw new Error("no csv");
    const { readFileSync } = await import("fs");
    return readFileSync(join(dir, csv), "utf8")
      .split("\n")
      .map(csvToKline)
      .filter((k): k is Kline => !!k && isFinite(k.close));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Klines: try REST first (freshest), fall back to the Data Vault CDN
 * (T-2/T-3 daily files) when the REST IP pool is rate-limited.
 * Returns {klines, stale} — stale=true means vault data (no today).
 */
export function getKlines(
  symbol: string,
  interval = "15m",
  limit = 96
): Promise<{ klines: Kline[]; stale: boolean }> {
  const key = `kl:${symbol}:${interval}:${limit}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 60_000) {
    return Promise.resolve(hit.data as { klines: Kline[]; stale: boolean });
  }
  return dedupeInFlight(key, () => loadKlines(symbol, interval, limit, key));
}

async function loadKlines(
  symbol: string,
  interval: string,
  limit: number,
  key: string
): Promise<{ klines: Kline[]; stale: boolean }> {
  try {
    const klines = await paced(() =>
      fapi<(string | number)[][]>(
        `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
      ).then((rows) =>
        rows.map((k) => ({
          time: Math.floor(Number(k[0]) / 1000),
          open: parseFloat(String(k[1])),
          high: parseFloat(String(k[2])),
          low: parseFloat(String(k[3])),
          close: parseFloat(String(k[4])),
          volume: parseFloat(String(k[5])),
          quote: parseFloat(String(k[7])),
          takerBuyBase: parseFloat(String(k[9])),
        }))
      )
    );
    const out = { klines, stale: false };
    memo.set(key, { t: Date.now(), data: out });
    return out;
  } catch {
    // vault fallback: try the two most recent complete days
    const days: string[] = [];
    for (let d = 2; d <= 5; d++) {
      days.push(new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10));
    }
    const perDay = await Promise.allSettled(days.map((d) => vaultDay(symbol, interval, d)));
    const merged = perDay
      .flatMap((p) => (p.status === "fulfilled" ? p.value : []))
      .sort((a, b) => a.time - b.time);
    const klines = merged.slice(-limit);
    if (!klines.length) throw new Error("no klines available (REST + vault failed)");
    const out = { klines, stale: true };
    memo.set(key, { t: Date.now(), data: out });
    return out;
  }
}

/**
 * Klines dari startTime tertentu (untuk rekonstruksi "struk" alert):
 * REST /fapi/v1/klines?startTime=... — tanpa vault fallback (vault harian
 * tidak presisi untuk window 24 jam; kalau gagal, penelepon yang menangani).
 */
export function getKlinesFrom(
  symbol: string,
  interval: string,
  startTimeSec: number,
  limit = 300
): Promise<Kline[]> {
  const key = `klf:${symbol}:${interval}:${startTimeSec}:${limit}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 60_000) return Promise.resolve(hit.data as Kline[]);
  return dedupeInFlight(key, () => loadKlinesFrom(symbol, interval, startTimeSec, limit, key));
}

async function loadKlinesFrom(
  symbol: string,
  interval: string,
  startTimeSec: number,
  limit: number,
  key: string
): Promise<Kline[]> {
  const klines = await paced(() =>
    fapi<(string | number)[][]>(
      `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${startTimeSec * 1000}&limit=${limit}`
    ).then((rows) =>
      rows.map((k) => ({
        time: Math.floor(Number(k[0]) / 1000),
        open: parseFloat(String(k[1])),
        high: parseFloat(String(k[2])),
        low: parseFloat(String(k[3])),
        close: parseFloat(String(k[4])),
        volume: parseFloat(String(k[5])),
        quote: parseFloat(String(k[7])),
        takerBuyBase: parseFloat(String(k[9])),
      }))
    )
  );
  memo.set(key, { t: Date.now(), data: klines });
  return klines;
}

export interface Ticker24 {
  symbol: string;
  price: number;
  ch24: number; // % price change
  high24: number;
  low24: number;
  quoteVol: number;
}

export function getTicker(symbol: string): Promise<Ticker24> {
  return cached(`tk:${symbol}`, 30_000, async () => {
    const t = await fapi<Record<string, string>>(`/fapi/v1/ticker/24hr?symbol=${symbol}`);
    return {
      symbol: t.symbol,
      price: parseFloat(t.lastPrice),
      ch24: parseFloat(t.priceChangePercent),
      high24: parseFloat(t.highPrice),
      low24: parseFloat(t.lowPrice),
      quoteVol: parseFloat(t.quoteVolume),
    };
  });
}

// ---- bulk ticker: SEMUA simbol dalam SATU request (weight 40) ----

export interface BulkTicker {
  symbol: string;
  price: number;
  ch24: number; // % change 24 jam
  quoteVol: number; // volume quote 24 jam
  high24: number;
  low24: number;
  openPrice: number;
}

const gBulk = globalThis as unknown as { __wg_bulk?: { at: number; data: Map<string, BulkTicker> } };
const BULK_TTL_MS = 20_000;

/**
 * Ticker 24 jam untuk seluruh simbol futures dalam satu panggilan
 * (/fapi/v1/ticker/24hr tanpa parameter). Dipakai bersama oleh feed
 * pump (kolom "sejak alert") dan scanner (heat map prioritas) — cache
 * global ±20 dtk sehingga banyak request halaman berbagi ≤3 fetch/menit.
 * Gagal (mis. ban) → cache lama tetap disajikan; map kosong = tidak ada data.
 */
export function getTickersBulk(): Promise<Map<string, BulkTicker>> {
  const c = (gBulk.__wg_bulk ??= { at: 0, data: new Map() });
  if (c.data.size && Date.now() - c.at < BULK_TTL_MS) return Promise.resolve(c.data);
  return dedupeInFlight("tickers-bulk", async () => {
    if (c.data.size && Date.now() - c.at < BULK_TTL_MS) return c.data;
    try {
    const raw = await paced(() =>
      fapi<Record<string, string>[]>("/fapi/v1/ticker/24hr")
    );
    const data = new Map<string, BulkTicker>();
    for (const t of raw) {
      const price = parseFloat(t.lastPrice);
      if (!t.symbol || !isFinite(price) || price <= 0) continue;
      data.set(t.symbol, {
        symbol: t.symbol,
        price,
        ch24: parseFloat(t.priceChangePercent) || 0,
        quoteVol: parseFloat(t.quoteVolume) || 0,
        high24: parseFloat(t.highPrice) || price,
        low24: parseFloat(t.lowPrice) || price,
        openPrice: parseFloat(t.openPrice) || price,
      });
    }
    if (data.size) {
      c.data = data;
      c.at = Date.now();
    }
    } catch {
      /* ban / jaringan — pemanggil memakai cache lama (bisa kosong) */
    }
    return c.data;
  });
}

/** Timestamp (ms) snapshot bulk terakhir — penanda "snapshot baru" bagi heat map. */
export function bulkAt(): number {
  return gBulk.__wg_bulk?.at ?? 0;
}

export interface RatioPoint {
  ts: number; // seconds
  longShortRatio: number;
  longPct: number; // share of long side, 0-100
  shortPct: number;
}

/** Konversi long/short ratio menjadi persentase sisi long. */
export function longPctFromRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio < 0) return NaN;
  return (ratio / (1 + ratio)) * 100;
}

function toPoints(rows: { longShortRatio: string; timestamp: number }[]): RatioPoint[] {
  return rows.map((r) => {
    const ratio = parseFloat(r.longShortRatio);
    const longPct = longPctFromRatio(ratio);
    return {
      ts: Math.floor(r.timestamp / 1000),
      longShortRatio: ratio,
      longPct,
      shortPct: 100 - longPct,
    };
  });
}

/** Top-trader positions ratio = closest public proxy for "whale" positioning. */
export function getWhaleRatio(symbol: string, period = "5m", limit = 2): Promise<RatioPoint[]> {
  return cached(`wr:${symbol}:${period}:${limit}`, 120_000, async () => {
    const rows = await fapi<{ longShortRatio: string; timestamp: number }[]>(
      `/futures/data/topLongShortPositionRatio?symbol=${symbol}&period=${period}&limit=${limit}`
    );
    return toPoints(rows);
  });
}

/** Global accounts ratio = the "crowd" (everyone else). */
export function getCrowdRatio(symbol: string, period = "5m", limit = 2): Promise<RatioPoint[]> {
  return cached(`cr:${symbol}:${period}:${limit}`, 120_000, async () => {
    const rows = await fapi<{ longShortRatio: string; timestamp: number }[]>(
      `/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=${period}&limit=${limit}`
    );
    return toPoints(rows);
  });
}

export function getWhaleRatioHist(symbol: string, period = "1h", limit = 48) {
  return cached(`wrh:${symbol}:${period}:${limit}`, 300_000, () =>
    fapi<{ longShortRatio: string; timestamp: number }[]>(
      `/futures/data/topLongShortPositionRatio?symbol=${symbol}&period=${period}&limit=${limit}`
    ).then(toPoints)
  );
}

export function getCrowdRatioHist(symbol: string, period = "1h", limit = 48) {
  return cached(`crh:${symbol}:${period}:${limit}`, 300_000, () =>
    fapi<{ longShortRatio: string; timestamp: number }[]>(
      `/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=${period}&limit=${limit}`
    ).then(toPoints)
  );
}

export interface OiPoint {
  ts: number;
  oi: number; // base units
  notional: number;
}

export function getOiHist(symbol: string, period = "5m", limit = 2): Promise<OiPoint[]> {
  return cached(`oi:${symbol}:${period}:${limit}`, 120_000, async () => {
    const rows = await fapi<{ sumOpenInterest: string; sumOpenInterestValue: string; timestamp: number }[]>(
      `/futures/data/openInterestHist?symbol=${symbol}&period=${period}&limit=${limit}`
    );
    return rows.map((r) => ({
      ts: Math.floor(r.timestamp / 1000),
      oi: parseFloat(r.sumOpenInterest),
      notional: parseFloat(r.sumOpenInterestValue),
    }));
  });
}

export function getOiHistLong(symbol: string, period = "1h", limit = 48): Promise<OiPoint[]> {
  return cached(`oil:${symbol}:${period}:${limit}`, 300_000, () =>
    fapi<{ sumOpenInterest: string; sumOpenInterestValue: string; timestamp: number }[]>(
      `/futures/data/openInterestHist?symbol=${symbol}&period=${period}&limit=${limit}`
    ).then((rows) =>
      rows.map((r) => ({
        ts: Math.floor(r.timestamp / 1000),
        oi: parseFloat(r.sumOpenInterest),
        notional: parseFloat(r.sumOpenInterestValue),
      }))
    )
  );
}

export interface FundingSnapshot {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  estimatedSettlePrice: number;
  lastFundingRate: number; // fraction per interval, e.g. 0.0001 = 0.01%
  nextFundingTime: number; // seconds
  interestRate: number;
  time: number; // seconds
  intervalHours: number;
  aprPct: number;
}

interface FundingInfoRaw {
  symbol: string;
  fundingIntervalHours?: number;
}

interface PremiumIndexRaw {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  estimatedSettlePrice?: string;
  lastFundingRate: string;
  nextFundingTime: number;
  interestRate?: string;
  time: number;
}

/**
 * Funding snapshot for every symbol in one premiumIndex request.
 * fundingInfo only lists symbols whose interval/cap/floor has been adjusted;
 * symbols absent from that list use Binance's default 8-hour interval.
 */
export function getFundingSnapshots(): Promise<FundingSnapshot[]> {
  return cached("funding:all", 60_000, async () => {
    const [premiums, infos] = await Promise.all([
      fapi<PremiumIndexRaw[]>("/fapi/v1/premiumIndex"),
      fapi<FundingInfoRaw[]>("/fapi/v1/fundingInfo").catch(() => [] as FundingInfoRaw[]),
    ]);
    const intervalBySymbol = new Map<string, number>();
    for (const info of infos) {
      if (info.symbol && info.fundingIntervalHours && info.fundingIntervalHours > 0) {
        intervalBySymbol.set(info.symbol, info.fundingIntervalHours);
      }
    }
    return premiums
      .filter((r) => r.symbol && Number.isFinite(parseFloat(r.lastFundingRate)))
      .map((r) => {
        const intervalHours = intervalBySymbol.get(r.symbol) ?? 8;
        const lastFundingRate = parseFloat(r.lastFundingRate) || 0;
        return {
          symbol: r.symbol,
          markPrice: parseFloat(r.markPrice) || 0,
          indexPrice: parseFloat(r.indexPrice) || 0,
          estimatedSettlePrice: parseFloat(r.estimatedSettlePrice ?? "0") || 0,
          lastFundingRate,
          nextFundingTime: Math.floor((r.nextFundingTime || 0) / 1000),
          interestRate: parseFloat(r.interestRate ?? "0") || 0,
          time: Math.floor((r.time || 0) / 1000),
          intervalHours,
          aprPct: lastFundingRate * (24 / intervalHours) * 365 * 100,
        };
      })
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  });
}

export interface FundingHistoryPoint {
  ts: number; // seconds
  rate: number; // fraction
  markPrice: number;
}

export function getFundingHistory(symbol: string, limit = 100, startTimeSec?: number): Promise<FundingHistoryPoint[]> {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit) || 100));
  const start = startTimeSec && startTimeSec > 0 ? `&startTime=${Math.floor(startTimeSec * 1000)}` : "";
  return cached(`fundhist:${symbol}:${safeLimit}:${startTimeSec ?? 0}`, 300_000, async () => {
    const rows = await fapi<{ fundingTime: number; fundingRate: string; markPrice?: string }[]>(
      `/fapi/v1/fundingRate?symbol=${symbol}&limit=${safeLimit}${start}`
    );
    return rows
      .map((r) => ({
        ts: Math.floor(r.fundingTime / 1000),
        rate: parseFloat(r.fundingRate) || 0,
        markPrice: parseFloat(r.markPrice ?? "0") || 0,
      }))
      .sort((a, b) => a.ts - b.ts);
  });
}

export interface DepthLevel {
  price: number;
  quantity: number;
}

export interface OrderBookDepth {
  symbol: string;
  lastUpdateId: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
  time: number; // seconds
}

/** REST depth snapshot for one selected symbol (not an all-market stream). */
export function getDepth(symbol: string, limit = 500): Promise<OrderBookDepth> {
  const allowed = [5, 10, 20, 50, 100, 500, 1000];
  const safeLimit = allowed.includes(limit) ? limit : 500;
  return cached(`depth:${symbol}:${safeLimit}`, 10_000, async () => {
    const raw = await fapi<{ lastUpdateId: number; bids: [string, string][]; asks: [string, string][]; E?: number; T?: number }>(
      `/fapi/v1/depth?symbol=${symbol}&limit=${safeLimit}`
    );
    const levels = (rows: [string, string][]) => rows
      .map(([price, quantity]) => ({ price: parseFloat(price), quantity: parseFloat(quantity) }))
      .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.quantity) && x.price > 0 && x.quantity > 0);
    return {
      symbol,
      lastUpdateId: raw.lastUpdateId,
      bids: levels(raw.bids ?? []),
      asks: levels(raw.asks ?? []),
      time: Math.floor((raw.T ?? raw.E ?? Date.now()) / 1000),
    };
  });
}

export function getOpenInterestNow(symbol: string): Promise<{ symbol: string; openInterest: number; time: number }> {
  return cached(`oi-now:${symbol}`, 30_000, async () => {
    const raw = await fapi<{ symbol: string; openInterest: string; time: number }>(
      `/fapi/v1/openInterest?symbol=${symbol}`
    );
    return {
      symbol: raw.symbol,
      openInterest: parseFloat(raw.openInterest) || 0,
      time: Math.floor((raw.time || Date.now()) / 1000),
    };
  });
}

export interface SymbolMeta {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status: string;
  contractType: string;
  onboardDate: number | null; // ms
  deliveryDate: number | null; // ms; Binance updates this to the delist time for scheduled futures delistings
  underlyingType: string;
  underlyingSubType: string[];
}

export interface ExchangeMeta {
  symbols: string[];
  onboard: Map<string, number>; // symbol → onboardDate (ms epoch) — umur koin (gate kualitas)
  details: Map<string, SymbolMeta>; // all USDT perpetual rows, including non-TRADING rows for delist tooling
}

// Last-known-good exchange meta (tanpa expiry): onboard data nyaris statis,
// jadi kegagalan sesaat (ban/timeout) tetap dilayani data terakhir yang benar.
const gMeta = globalThis as unknown as { __wg_exmeta?: ExchangeMeta };

/** exchangeInfo (cached 6h + last-known-good): simbol aktif + tanggal onboard per simbol.
 * Sengaja DI LUAR antrean paced & gerbang ban — 1 panggilan per 6 jam, payload besar
 * (±2–3 MB), dan kegagalan tak boleh melumpuhkan boot simbol / gate kualitas. */
function normalizeExchangeMeta(meta: ExchangeMeta): ExchangeMeta {
  if (!meta.details) meta.details = new Map<string, SymbolMeta>();
  if (!meta.onboard) meta.onboard = new Map<string, number>();
  if (!meta.symbols) meta.symbols = [];
  return meta;
}

export function getExchangeMeta(): Promise<ExchangeMeta> {
  const hit = memo.get("exmeta");
  if (hit && Date.now() - hit.t < 6 * 3600_000) {
    return Promise.resolve(normalizeExchangeMeta(hit.data as ExchangeMeta));
  }
  return dedupeInFlight("exchange-meta", async () => {
    const now = Date.now();
    try {
    const res = await fetch(FAPI + "/fapi/v1/exchangeInfo", {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`binance ${res.status} /fapi/v1/exchangeInfo`);
    const info = (await res.json()) as {
      symbols: {
        symbol: string;
        baseAsset?: string;
        contractType: string;
        quoteAsset: string;
        status: string;
        onboardDate?: number;
        deliveryDate?: number;
        underlyingType?: string;
        underlyingSubType?: string[];
      }[];
    };
    const symbols: string[] = [];
    const onboard = new Map<string, number>();
    const details = new Map<string, SymbolMeta>();
    for (const s of info.symbols) {
      if (s.contractType !== "PERPETUAL" || s.quoteAsset !== "USDT") continue;
      details.set(s.symbol, {
        symbol: s.symbol,
        baseAsset: s.baseAsset ?? s.symbol.replace(/USDT$/, ""),
        quoteAsset: s.quoteAsset,
        status: s.status,
        contractType: s.contractType,
        onboardDate: s.onboardDate && s.onboardDate > 0 ? s.onboardDate : null,
        deliveryDate: s.deliveryDate && s.deliveryDate > 0 ? s.deliveryDate : null,
        underlyingType: s.underlyingType ?? "",
        underlyingSubType: Array.isArray(s.underlyingSubType) ? s.underlyingSubType : [],
      });
      if (s.status !== "TRADING") continue;
      symbols.push(s.symbol);
      if (s.onboardDate && s.onboardDate > 0) onboard.set(s.symbol, s.onboardDate);
    }
    const meta: ExchangeMeta = { symbols, onboard, details };
    if (symbols.length) {
      memo.set("exmeta", { t: now, data: meta });
      gMeta.__wg_exmeta = meta;
    }
    return meta;
    } catch {
      // ban / jaringan → last-known-good (atau kosong saat proses baru)
      if (gMeta.__wg_exmeta) return normalizeExchangeMeta(gMeta.__wg_exmeta);
      throw new Error("exchangeInfo unavailable (no last-known-good)");
    }
  });
}

/** All trading USDT perpetuals (cached 6h). */
export function getPerpSymbols(): Promise<string[]> {
  return getExchangeMeta().then((m) => m.symbols);
}

/** Umur koin dalam hari sejak onboard (null = tak diketahui). */
export async function symbolAgeDays(symbol: string): Promise<number | null> {
  const od = (await getExchangeMeta()).onboard.get(symbol);
  if (!od) return null;
  return Math.floor((Date.now() - od) / 86_400_000);
}

export interface AggTrade {
  id: number; // aggTrade id (naik monoton)
  price: number;
  qty: number;
  takerBuyer: boolean; // false → taker JUAL
  t: number; // ms
}

/** Aggregated trades terbaru (untuk fallback whale-tape saat WS tak tersedia).
 * Bypass gerbang ban global: endpoint market-data ini sering tetap hidup
 * walau /futures/data dibanned; kalau benar-benar 418, pemanggil yang backoff. */
export function getAggTrades(symbol: string, limit = 500): Promise<AggTrade[]> {
  return dedupeInFlight(`agg:${symbol}:${limit}`, () => queued(() =>
    fapi<{ a: number; p: string; q: string; m: boolean; T: number }[]>(
      `/fapi/v1/aggTrades?symbol=${symbol}&limit=${limit}`
    ).then((rows) =>
      rows.map((r) => ({
        id: Number(r.a),
        price: parseFloat(r.p),
        qty: parseFloat(r.q),
        takerBuyer: !r.m,
        t: Number(r.T),
      }))
    ), true
  ));
}
