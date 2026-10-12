/**
 * Episode Lifecycle — "satu pergerakan koin = satu episode".
 *
 * State machine per simbol (disimpan di DB → tahan cold start):
 *
 *   BORN      sinyal pump pertama tertangkap → alertPrice & base (low24) terkunci
 *   ALIVE     sinyal baru untuk koin yang sama DIBLOK (anti duplikat);
 *             tiap tick dicek vs harga live bulk ticker:
 *               - umur ≥ 4 jam              → SURVIVED
 *               - harga < alert × 0.995     → ELIMINATED (buffer −0.5%)
 *   SURVIVED  lolos 4 jam — badge di feed, struk jalan sampai window 24 jam
 *   ELIMINATED "mayat": baris di-hide dari feed, struk tetap tampil di
 *             Track Record (jujur — anti cherry-picking)
 *   RE-ARM    episode baru hanya boleh lahir bila harga sudah kembali
 *             ≤ base × 1.01 (ketat) dari episode terakhir dalam 48 jam
 *
 * Anti-duplikat lintas instance: partial unique index (symbol) WHERE
 * state='alive' di Turso — mustahil ada 2 episode alive untuk koin sama.
 */
import { db } from "@/lib/db";

/** Eliminasi: harga live < alertPrice × EP_ELIM_FACTOR (buffer −0.5%). */
export const EP_ELIM_FACTOR = 0.995;
/** Umur episode (detik) untuk lolos → SURVIVED. */
export const EP_SURVIVE_SEC = 4 * 3600;
/** Re-arm ketat: harga harus kembali ≤ base × EP_REARM_FACTOR. */
export const EP_REARM_FACTOR = 1.01;
/** Re-arm hanya melihat episode terakhir dalam window ini (sama dgn feed 48 jam). */
export const EP_REARM_SCOPE_SEC = 48 * 3600;

export interface EpisodeRec {
  id: string;
  symbol: string;
  alertPrice: number;
  base: number;
  risePct: number;
  bornTs: number;
  signalId: string;
}

// Versi-key global (pola anti-HMR-orphan dari Task 4): kalau struktur lama
// bertahan lewat hot reload, key baru memastikan kita mulai bersih.
const gEp = globalThis as unknown as {
  __wg_ep2?: {
    alive: Map<string, EpisodeRec>; // symbol → episode alive (cache, TTL di bawah)
    loadedAt: number; // ms terakhir cache di-refresh dari DB
    lastTry: number; // ms percobaan refresh terakhir (anti spam DB saat gagal)
  };
};

function epState() {
  return (gEp.__wg_ep2 ??= { alive: new Map(), loadedAt: 0, lastTry: 0 });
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
      m.set(r.symbol, {
        id: r.id,
        symbol: r.symbol,
        alertPrice: r.alertPrice,
        base: r.base,
        risePct: r.risePct,
        bornTs: r.bornTs,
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

/**
 * Step lifecycle tiap tick: evaluasi semua episode ALIVE vs harga live
 * (bulk ticker — 1 request dibagi semua caller, tanpa biaya tambahan).
 * Dipanggil dari tickOnce di sandbox (interval) & Vercel (request-driven).
 */
export async function lifecycleStep(bulk: Map<string, { price: number }>): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const alive = await aliveMap();
  if (!alive.size) return;
  for (const [sym, e] of [...alive]) {
    const age = now - e.bornTs;
    if (age >= EP_SURVIVE_SEC) {
      await endEpisode(sym, "survived", e.bornTs + EP_SURVIVE_SEC);
      continue;
    }
    const t = bulk.get(sym);
    if (!t || !(t.price > 0)) continue; // harga tak tersedia — cek tick berikutnya
    if (t.price < e.alertPrice * EP_ELIM_FACTOR) {
      await endEpisode(sym, "eliminated", now);
    }
  }
}

async function endEpisode(symbol: string, state: "survived" | "eliminated", endTs: number) {
  const ep = epState();
  const e = ep.alive.get(symbol);
  if (!e) return;
  ep.alive.delete(symbol); // hapus dari cache dulu — transisi idempoten
  if (!e.id) return; // episode memory-only (create gagal) — tak ada yang diupdate
  await db.pumpEpisode
    .update({ where: { id: e.id }, data: { state, endTs } })
    .catch(() => {}); // gagal → muncul lagi saat refresh cache & dievaluasi ulang
}

export interface BornCheck {
  ok: boolean;
  reason: "first" | "re-arm" | "episode-alive" | "belum-balik-ke-base" | "db-down-fail-open";
}

/**
 * Bolehkah episode (dan sinyal) baru lahir untuk simbol ini?
 * - ada episode ALIVE → TIDAK (inti anti-duplikat)
 * - episode terakhir (≤48 jam) sudah berakhir → hanya jika harga sudah
 *   kembali ≤ base × 1.01 (re-arm ketat, disetujui user)
 * - DB down → fail-open (perilaku lama; pushPump memory 4j masih jaga jlem)
 */
export async function canBorn(symbol: string, price: number): Promise<BornCheck> {
  const alive = await aliveMap();
  if (alive.has(symbol)) return { ok: false, reason: "episode-alive" };
  try {
    const now = Math.floor(Date.now() / 1000);
    const last = await db.pumpEpisode.findFirst({
      where: { symbol, bornTs: { gte: now - EP_REARM_SCOPE_SEC } },
      orderBy: { bornTs: "desc" },
    });
    if (!last) return { ok: true, reason: "first" };
    if (last.state === "alive") return { ok: false, reason: "episode-alive" }; // race cache
    if (price <= last.base * EP_REARM_FACTOR) return { ok: true, reason: "re-arm" };
    return { ok: false, reason: "belum-balik-ke-base" };
  } catch {
    return { ok: true, reason: "db-down-fail-open" };
  }
}

/**
 * Lahirkan episode (BORN): tulis DB + catat di cache alive. Jika tabel
 * menolak (partial unique index — instance lain sudah melahirkan), return
 * false dan pemanggil wajib hapus sinyal duplikat yang barusan dibuat.
 */
export async function bornEpisode(input: {
  symbol: string;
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
  ep.alive.set(input.symbol, { ...input, id }); // konservatif: blok di proses ini
  return !!id;
}

/** Statistik ringkas untuk meta /api/pump (48 jam terakhir). */
export async function episodeStats(sinceSec: number): Promise<{
  alive: number;
  eliminated: number;
  survived: number;
}> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const rows = await db.pumpEpisode.findMany({
      where: { bornTs: { gte: now - sinceSec } },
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
