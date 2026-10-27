/**
 * Episode Lifecycle v2 — "satu pergerakan koin = satu episode".
 * (Mesin Alert v2 — disepakati via diskusi + backtest Task 20)
 *
 * State machine per (simbol, sumber) — sumber = lintasan eksperimen:
 *   catcher (threshold 3%, semua koin) | gate (threshold 2%, koin lolos gate)
 * Dua lintasan INDEPENDEN: alert gate tidak memblok alert catcher untuk
 * gerakan yang sama (dan sebaliknya) — itu inti duel eksperimen Pump Gate.
 *
 *   BORN      sinyal pump pertama tertangkap → alertPrice terkunci.
 *             Selama koin PUMP, episode TIDAK MATI — wick kecil bukan hukuman.
 *   ALIVE     sinyal baru untuk (koin, sumber) yang sama DIBLOK (anti duplikat);
 *             tiap tick dicek vs harga live bulk ticker, kematian TUNGGAL:
 *               - CLOSE candle 1m terakhir < alert × 0.95 → ELIMINATED
 *                 (dump nyata −5% dari harga alert; wick TIDAK menghitung —
 *                 fallback dua-tick saat kline tak tersedia, mis. ban REST)
 *               - umur ≥ 24 jam            → SURVIVED
 *   SURVIVED  lolos 24 jam — badge di feed, struk jalan sampai window 24 jam
 *   ELIMINATED "mayat": baris di-hide dari feed, struk tetap tampil di
 *             Track Record (jujur — anti cherry-picking)
 *   RE-ENTRY  episode baru boleh lahir SEGERA setelah eliminasi (tiket balik
 *             ke kolam scan — pump lanjutan tetap tertangkap) dengan cooldown
 *             60 menit per (koin, sumber) sebagai penjaga anti-churn.
 *             TIDAK ADA re-arm base×1.01 / blackout 48 jam (pembunuh AGT).
 *
 * Anti-duplikat lintas instance: partial unique index (symbol, source) WHERE
 * state='alive' di Turso — mustahil ada 2 episode alive untuk pasangan
 * (koin, sumber) sama. Dua sumber boleh alive bersamaan utk koin sama.
 *
 * MFI 14 (TF 15m) hadir sebagai SHADOW: dicatat di momen born/elim/survived
 * + snapshot per jam (max 2/tick) ke TrackEvent, tag di pesan TG — tanpa
 * kekuatan keputusan (lihat mfi.ts).
 */
import { db } from "@/lib/db";
import { getKlines, getKlinesFrom, type Kline } from "./binance";
import { mfiShadowLog, moneyFlow15m } from "./mfi";

/** Eliminasi: CLOSE candle 1m terakhir < alertPrice × EP_ELIM_FACTOR (−5%). */
export const EP_ELIM_FACTOR = 0.95;
/** Umur episode (detik) untuk lolos → SURVIVED (24 jam). */
export const EP_SURVIVE_SEC = 24 * 3600;
/** Cooldown re-entry per (simbol, sumber) setelah episode berakhir (detik). */
export const EP_COOLDOWN_SEC = 60 * 60;
/** Versi aturan episode (dipakai shadow log + meta /api/pump — kejujuran Track Record). */
export const RULE_VERSION = 2;
/** Batas epoch (detik) episode v2 — lahir setelah ini = aturan v2 (±±10 menit, lihat worklog). */
export const RULES_V2_TS = 1792502639;

/** Sumber episode/sinyal sah. rate = Pump Rate v1; rate2 = lintasan duel v2. */
export const PUMP_SOURCES = ["catcher", "gate", "rate", "rate2"] as const;
export type PumpSource = (typeof PUMP_SOURCES)[number];

export interface EpisodeRec {
  id: string;
  symbol: string;
  source: string;
  alertPrice: number;
  base: number;
  risePct: number;
  bornTs: number;
  verifiedThroughTs?: number | null;
  signalId: string;
}

/** Kunci cache composite: lintasan dan simbol diletakkan rapi. */
const keyOf = (source: string, symbol: string) => `${source}:${symbol}`;

// Versi-key global (pola anti-HMR-orphan dari Task 4): kalau struktur lama
// bertahan lewat hot reload, key baru memastikan kita mulai bersih.
const gEp = globalThis as unknown as {
  __wg_ep4?: {
    alive: Map<string, EpisodeRec>; // "source:symbol" → episode alive (cache, TTL di bawah)
    loadedAt: number; // ms terakhir cache di-refresh dari DB
    lastTry: number; // ms percobaan refresh terakhir (anti spam DB saat gagal)
  };
};

function epState() {
  return (gEp.__wg_ep4 ??= { alive: new Map(), loadedAt: 0, lastTry: 0 });
}

const ALIVE_TTL_MS = 30_000;
const RETRY_MS = 10_000;

/** Peta episode ALIVE (cache 30 dtk, sumber kebenaran = DB Turso). */
export async function aliveMap(): Promise<Map<string, EpisodeRec>> {
  const ep = epState();
  const now = Date.now();
  if (ep.loadedAt && now - ep.loadedAt < ALIVE_TTL_MS) return ep.alive;
  if (now - ep.lastTry < RETRY_MS) return ep.alive; // DB barusan gagal — jangan spam
  ep.lastTry = now;
  try {
    const rows = await db.pumpEpisode.findMany({ where: { state: "alive" } });
    const m = new Map<string, EpisodeRec>();
    for (const r of rows) {
      m.set(keyOf(r.source, r.symbol), {
        id: r.id,
        symbol: r.symbol,
        source: r.source,
        alertPrice: r.alertPrice,
        base: r.base,
        risePct: r.risePct,
        bornTs: r.bornTs,
        verifiedThroughTs: r.verifiedThroughTs,
        signalId: r.signalId,
      });
    }
    ep.alive = m;
    ep.loadedAt = now;
  } catch {
    /* DB gagal — pakai cache lama apa adanya */
  }
  return ep.alive;
}

// ---- eliminasi close-based (v2) ---------------------------------------------
// Fallback dua-tick: saat kline 1m tak tersedia (mis. ban REST), eliminasi
// boleh diputuskan bila harga live di bawah ambang pada DUA evaluasi tick
// berurutan (±30 dtk) — aproksimasi "close" yang tahan ban.

const gElim = globalThis as unknown as {
  __wg_elim2?: Map<string, number>; // episode key → epoch (dtk) tick pertama di bawah ambang
};

function elimMap(): Map<string, number> {
  return (gElim.__wg_elim2 ??= new Map());
}

// Rekonstruksi breach historis: harga live yang sudah pulih tidak boleh
// menyembunyikan close 1m di bawah −5% yang terjadi saat scanner/cron mati.
// Checkpoint disimpan di DB (verifiedThroughTs) dan dicache per proses;
// instance dingin melanjutkan dari titik terakhir yang sudah bebas breach.
// SURVIVED hanya boleh dinyatakan setelah seluruh window 24 jam
// terverifikasi tidak memiliki breach.
const gBreachVerified = globalThis as unknown as {
  __wg_ep_breach_verified?: Map<string, number>;
};

function breachVerifiedMap(): Map<string, number> {
  return (gBreachVerified.__wg_ep_breach_verified ??= new Map());
}

function breachKey(e: EpisodeRec): string {
  return e.id || `${keyOf(e.source, e.symbol)}:${e.bornTs}`;
}

function breachCheckpoint(e: EpisodeRec): number {
  return Math.max(
    e.bornTs,
    e.verifiedThroughTs ?? 0,
    breachVerifiedMap().get(breachKey(e)) ?? 0
  );
}

export type BreachScan =
  | { kind: "breach"; ts: number; price: number }
  | { kind: "clear"; through: number }
  | { kind: "unavailable" };

/**
 * Inti murni rekonstruksi breach (mudah diuji): hanya candle 1m yang sudah
 * tutup, berurutan tanpa celah, dan berada dalam window episode yang boleh
 * menyatakan clear/breach. Celah data selalu unavailable (fail-closed).
 */
export function findClosedBreach(
  klines: Pick<Kline, "time" | "close">[],
  opts: {
    bornTs: number;
    alertPrice: number;
    fromTs: number;
    untilTs: number;
    nowTs: number;
  }
): BreachScan {
  const end = Math.min(opts.untilTs, opts.nowTs);
  if (end <= opts.bornTs) return { kind: "clear", through: end };

  const startMinute = Math.floor(opts.fromTs / 60) * 60;
  const rows = klines
    .filter(
      (k) =>
        k.close > 0 &&
        k.time + 60 > opts.bornTs &&
        k.time + 60 <= end &&
        k.time + 60 <= opts.nowTs
    )
    .sort((a, b) => a.time - b.time);
  if (!rows.length) return { kind: "unavailable" };
  if (rows[0].time > startMinute) return { kind: "unavailable" };

  const threshold = opts.alertPrice * EP_ELIM_FACTOR;
  let expected = rows[0].time;
  let through = opts.bornTs;
  for (const k of rows) {
    if (k.time !== expected) return { kind: "unavailable" };
    const closeTs = k.time + 60;
    if (k.close < threshold) return { kind: "breach", ts: closeTs, price: k.close };
    through = closeTs;
    expected += 60;
  }
  return { kind: "clear", through };
}

async function scanClosedBreach(
  e: EpisodeRec,
  fromTs: number,
  untilTs: number
): Promise<BreachScan> {
  const now = Math.floor(Date.now() / 1000);
  const end = Math.min(untilTs, now);
  if (end <= e.bornTs) return { kind: "clear", through: end };

  const startMinute = Math.floor(fromTs / 60) * 60;
  const limit = Math.min(
    1500,
    Math.max(10, Math.ceil((end - startMinute) / 60) + 3)
  );

  try {
    const rows = await getKlinesFrom(e.symbol, "1m", startMinute, limit);
    return findClosedBreach(rows, {
      bornTs: e.bornTs,
      alertPrice: e.alertPrice,
      fromTs,
      untilTs,
      nowTs: now,
    });
  } catch {
    return { kind: "unavailable" };
  }
}

async function reconstructBreach(
  e: EpisodeRec,
  untilTs: number
): Promise<BreachScan> {
  const key = breachKey(e);
  const from = breachCheckpoint(e);
  const scan = await scanClosedBreach(e, from, untilTs);
  if (scan.kind === "clear") {
    const through = Math.max(from, scan.through);
    breachVerifiedMap().set(key, through);
    if (through > (e.verifiedThroughTs ?? e.bornTs)) {
      e.verifiedThroughTs = through;
      if (e.id) {
        await db.pumpEpisode
          .updateMany({
            where: {
              id: e.id,
              state: "alive",
              OR: [
                { verifiedThroughTs: null },
                { verifiedThroughTs: { lt: through } },
              ],
            },
            data: { verifiedThroughTs: through },
          })
          .catch(() => {});
      }
    }
  }
  return scan;
}

/**
 * Apakah episode ini layak ELIMINATED di tick ini? (aturan tunggal v2)
 * Harga live ≥ ambang → bersih (hapus fallback timer). Di bawah ambang →
 * konfirmasi CLOSE candle 1m terakhir yang SUDAH TUTUP (bukan wick, bukan
 * candle berjalan). Kline basi (vault fallback) / gagal → fallback dua-tick.
 */
async function shouldEliminate(
  key: string,
  symbol: string,
  alertPrice: number,
  livePrice: number
): Promise<boolean> {
  const thr = alertPrice * EP_ELIM_FACTOR;
  if (!(livePrice > 0) || livePrice >= thr) {
    elimMap().delete(key);
    return false;
  }
  const now = Math.floor(Date.now() / 1000);
  try {
    const { klines, stale } = await getKlines(symbol, "1m", 2);
    const closed = !stale && klines.length >= 2 ? klines[klines.length - 2] : undefined;
    if (closed && closed.close > 0 && now - closed.time < 180) {
      elimMap().delete(key); // jalur close utama aktif — timer fallback di-reset
      return closed.close < thr;
    }
  } catch {
    /* ban/timeout → jalur fallback dua-tick di bawah */
  }
  const first = elimMap().get(key);
  if (!first) {
    elimMap().set(key, now);
    return false;
  }
  if (now - first >= 25) {
    elimMap().delete(key);
    return true; // dua evaluasi berturut-turut di bawah ambang → dump nyata
  }
  return false;
}

/**
 * Step lifecycle tiap tick: evaluasi semua episode ALIVE (kedua sumber,
 * aturan sama) vs harga live (bulk ticker — 1 request dibagi semua caller).
 * Dipanggil dari tickOnce di sandbox (interval) & Vercel (request-driven).
 */
/** Episode yang barusan dinyatakan SURVIVED di tick ini (bahan notif). */
export interface SurvivedEvent {
  symbol: string;
  source: string;
  alertPrice: number;
  price: number | null; // harga live saat survived (null bila bulk tak menyediakan)
}

export async function lifecycleStep(
  bulk: Map<string, { price: number }>
): Promise<{ survived: SurvivedEvent[] }> {
  const now = Math.floor(Date.now() / 1000);
  const alive = await aliveMap();
  const survived: SurvivedEvent[] = [];
  if (!alive.size) return { survived };

  const verified = breachVerifiedMap();
  // Rekonstruksi berkala dibatasi 3 episode/tick (checkpoint paling tua
  // dahulu). Episode yang live-nya sedang di bawah ambang dan episode yang
  // mencapai 24 jam selalu dipindai tanpa menunggu giliran berkala ini.
  const periodicDue = new Set(
    [...alive]
      .filter(([, e]) => {
        if (now - e.bornTs >= EP_SURVIVE_SEC) return false;
        const t = bulk.get(e.symbol);
        if (!t || !(t.price > 0) || t.price < e.alertPrice * EP_ELIM_FACTOR) return false;
        const through = Math.max(
          e.bornTs,
          e.verifiedThroughTs ?? 0,
          verified.get(breachKey(e)) ?? 0
        );
        return now - through >= 5 * 60;
      })
      .sort((a, b) => breachCheckpoint(a[1]) - breachCheckpoint(b[1]))
      .slice(0, 3)
      .map(([key]) => key)
  );

  const eliminate = async (
    key: string,
    e: EpisodeRec,
    endTs: number,
    price: number
  ): Promise<void> => {
    if (!(await endEpisode(key, "eliminated", endTs))) return;
    elimMap().delete(key);
    const flow = await moneyFlow15m(e.symbol);
    await mfiShadowLog("elim", {
      symbol: e.symbol,
      source: e.source,
      alertPrice: e.alertPrice,
      price,
      mfi: flow.mfi,
      cmf: flow.cmf,
      signalId: e.signalId || undefined,
      episodeId: e.id || undefined,
      ...(endTs < now ? { lagSec: now - endTs } : {}),
    });
  };

  for (const [key, e] of [...alive]) {
    const age = now - e.bornTs;
    const deadline = e.bornTs + EP_SURVIVE_SEC;

    if (age >= EP_SURVIVE_SEC) {
      // Jangan klaim SURVIVED hanya karena umur tercapai: seluruh window
      // harus bebas close 1m di bawah ambang, termasuk saat scanner mati.
      const scan = await reconstructBreach(e, deadline);
      if (scan.kind === "breach") {
        await eliminate(key, e, scan.ts, scan.price);
        continue;
      }
      if (scan.kind !== "clear" || scan.through < deadline) continue;

      const t = bulk.get(e.symbol);
      if (await endEpisode(key, "survived", deadline)) {
        elimMap().delete(key);
        const price = t && t.price > 0 ? t.price : null;
        survived.push({
          symbol: e.symbol,
          source: e.source,
          alertPrice: e.alertPrice,
          price,
        });
        const flow = await moneyFlow15m(e.symbol);
        await mfiShadowLog("survived", {
          symbol: e.symbol,
          source: e.source,
          alertPrice: e.alertPrice,
          price,
          mfi: flow.mfi,
          cmf: flow.cmf,
          signalId: e.signalId || undefined,
          episodeId: e.id || undefined,
          ...(now > deadline ? { lagSec: now - deadline } : {}),
        });
      }
      continue;
    }

    const t = bulk.get(e.symbol);
    if (!t || !(t.price > 0)) continue; // harga tak tersedia — cek tick berikutnya

    if (t.price < e.alertPrice * EP_ELIM_FACTOR) {
      const scan = await reconstructBreach(e, now);
      if (scan.kind === "breach") {
        await eliminate(key, e, scan.ts, scan.price);
        continue;
      }
      // Scan historis belum menemukan close breach. shouldEliminate tetap
      // memeriksa close terbaru dan fallback dua-tick bila kline tak tersedia.
      if (await shouldEliminate(key, e.symbol, e.alertPrice, t.price)) {
        await eliminate(key, e, now, t.price);
      }
      continue;
    }

    elimMap().delete(key);
    if (periodicDue.has(key)) {
      const scan = await reconstructBreach(e, now);
      if (scan.kind === "breach") await eliminate(key, e, scan.ts, scan.price);
    }
  }

  await shadowHourly(alive).catch(() => {});
  return { survived };
}

// ---- shadow MFI per jam untuk episode alive ---------------------------------
// Max 2 koin per tick supaya antrean pacing Binance tetap longgar; sisanya
// giliran di tick berikutnya. Hanya dicatat bila MFI benar-benar terhitung
// (null saat ban → dilewati, jangan isi DB dengan sampah).
const gMfiSnap = globalThis as unknown as {
  __wg_mfi_snap?: Map<string, number>; // "source:symbol" → epoch (dtk) snapshot terakhir
};

async function shadowHourly(alive: Map<string, EpisodeRec>): Promise<void> {
  const m = (gMfiSnap.__wg_mfi_snap ??= new Map());
  const now = Math.floor(Date.now() / 1000);
  const due = [...alive.values()]
    .map((e) => {
      const key = keyOf(e.source, e.symbol);
      const last = m.get(key) ?? e.bornTs;
      return { e, key, last };
    })
    .filter((x) => now - x.last >= 3600)
    .sort((a, b) => a.last - b.last)
    .slice(0, 2);
  for (const x of due) {
    const flow = await moneyFlow15m(x.e.symbol).catch(() => ({ mfi: null, cmf: null }));
    if (flow.mfi === null && flow.cmf === null) continue;
    m.set(x.key, now);
    await mfiShadowLog("hourly", {
      symbol: x.e.symbol,
      source: x.e.source,
      alertPrice: x.e.alertPrice,
      price: null,
      mfi: flow.mfi,
      cmf: flow.cmf,
      signalId: x.e.signalId || undefined,
      episodeId: x.e.id || undefined,
      bornTs: x.e.bornTs,
    });
  }
}

/**
 * Akhiri episode. Return true HANYA bila baris DB benar-benar berpindah
 * state oleh panggilan ini (updateMany WHERE state='alive' — atomik; dua
 * instance yang balapan → hanya satu yang dapat count>0 → kabar tidak dobel).
 */
async function endEpisode(
  key: string,
  state: "survived" | "eliminated",
  endTs: number
): Promise<boolean> {
  const ep = epState();
  const e = ep.alive.get(key);
  if (!e) return false;
  breachVerifiedMap().delete(breachKey(e));
  ep.alive.delete(key); // hapus dari cache dulu — transisi idempoten
  if (!e.id) return false; // episode memory-only (create gagal) — tak ada yang diupdate
  try {
    const res = await db.pumpEpisode.updateMany({
      where: { id: e.id, state: "alive" },
      data: { state, endTs },
    });
    return res.count > 0;
  } catch {
    return false; // gagal → muncul lagi saat refresh cache & dievaluasi ulang
  }
}

export interface BornCheck {
  ok: boolean;
  reason: "first" | "re-entry" | "cooldown" | "episode-alive" | "db-down-fail-open";
}

/**
 * Bolehkah episode (dan sinyal) baru lahir untuk (simbol, sumber) ini? (v2)
 * - ada episode ALIVE utk pasangan ini → TIDAK (inti anti-duplikat)
 * - episode terakhir pasangan ini lahir < 60 menit lalu → TIDAK (cooldown
 *   anti-churn; berlaku apa pun state-nya)
 * - selain itu → YA (re-entry instan: eliminasi = tiket balik ke kolam scan)
 * - DB down → fail-open (perilaku lama; pushPump memory 4j masih jaga jlem)
 */
export async function canBorn(symbol: string, source: string): Promise<BornCheck> {
  const alive = await aliveMap();
  if (alive.has(keyOf(source, symbol))) return { ok: false, reason: "episode-alive" };
  try {
    const now = Math.floor(Date.now() / 1000);
    const last = await db.pumpEpisode.findFirst({
      where: { symbol, source },
      orderBy: { bornTs: "desc" },
    });
    if (!last) return { ok: true, reason: "first" };
    if (last.state === "alive") return { ok: false, reason: "episode-alive" }; // race cache
    if (now - last.bornTs < EP_COOLDOWN_SEC) return { ok: false, reason: "cooldown" };
    return { ok: true, reason: "re-entry" };
  } catch {
    return { ok: true, reason: "db-down-fail-open" };
  }
}

/**
 * Lahirkan episode (BORN): tulis DB + catat di cache alive. Jika tabel
 * menolak (partial unique index — instance lain menang), return
 * false dan pemanggil wajib hapus sinyal duplikat yang barusan dibuat.
 */
export async function bornEpisode(input: {
  symbol: string;
  source: string;
  alertPrice: number;
  base: number;
  risePct: number;
  bornTs: number;
  signalId: string;
}): Promise<boolean> {
  let id = "";
  try {
    const row = await db.pumpEpisode.create({ data: input });
    id = row.id;
  } catch {
    /* unique violation (instance lain menang) atau DB down */
  }
  const ep = epState();
  ep.alive.set(keyOf(input.source, input.symbol), { ...input, id }); // konservatif: blok di proses ini
  return !!id;
}

/** Statistik ringkas per sumber untuk meta /api/pump (48 jam terakhir). */
export async function episodeStats(
  sinceSec: number,
  source?: string
): Promise<{ alive: number; eliminated: number; survived: number }> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const rows = await db.pumpEpisode.findMany({
      where: { bornTs: { gte: now - sinceSec }, ...(source ? { source } : {}) },
      select: { state: true },
    });
    return {
      alive: rows.filter((r) => r.state === "alive").length,
      eliminated: rows.filter((r) => r.state === "eliminated").length,
      survived: rows.filter((r) => r.state === "survived").length,
    };
  } catch {
    return { alive: 0, eliminated: 0, survived: 0 };
  }
}
