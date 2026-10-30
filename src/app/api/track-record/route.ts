import { NextResponse } from "next/server";
import { after } from "next/server";
import { cookies } from "next/headers";
import { kickScanner } from "@/lib/market/scanner";
import { backfillStep, recentReceiptForRow, scoreboard } from "@/lib/market/receipt";
import { db } from "@/lib/db";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/track-record — scoreboard publik: seberapa sering alert/pump
 * kami benar. Agregat dari cache struk (resolved) 7 hari terakhir.
 * Setiap kunjungan juga memicu backfill bertahap (after) untuk struk
 * yang belum terhitung — makin sering dibuka, makin lengkap datanya.
 */
export async function GET() {
  kickScanner();

  // Konsisten dengan paywall feed pump: struk sinyal fresh (<24 jam)
  // memuat simbol sinyal berbayar — tamu hanya menerima struk ≥24 jam.
  // Agregat scoreboard tetap publik penuh (bukti anti cherry-picking).
  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }

  const sb = await scoreboard();
  const now = Math.floor(Date.now() / 1000);
  const since = now - 7 * 24 * 3600;

  // struk terbaru (resolved + running) untuk daftar visual di tab
  type RecentItem = {
    kind: "pump" | "whale";
    id: string;
    symbol: string;
    side: string;
    ts: number;
    refPrice: number;
    risePct?: number;
    source?: string;
    type?: string;
    receipt: unknown;
  };
  let recent: RecentItem[] = [];
  try {
    const [pumps, alerts] = await Promise.all([
      db.pumpSignal.findMany({ where: { ts: { gte: since }, outcome: { not: "" } }, orderBy: { ts: "desc" }, take: isPro ? 20 : 40 }),
      db.alert.findMany({
        where: {
          ts: { gte: since },
          outcome: { not: "" },
          price: { gt: 0 },
          type: { not: "whale_liq" },
          side: { in: ["long", "short"] },
        },
        orderBy: { ts: "desc" },
        take: isPro ? 20 : 40,
      }),
    ]);
    const items: (RecentItem & { ts2: number })[] = [];
    for (const p of pumps) {
      // Receipt running basi tidak disajikan sebagai hasil final; fungsi ini
      // menjadwalkan refresh latar dan menyembunyikan baris pada poll ini.
      const v = recentReceiptForRow("pump", p);
      if (v) items.push({ kind: "pump", id: p.id, symbol: p.symbol, side: "long", ts: p.ts, refPrice: p.price, risePct: p.risePct, source: p.source, receipt: v, ts2: p.ts });
    }
    for (const a of alerts) {
      const v = recentReceiptForRow("whale", a);
      if (v) items.push({ kind: "whale", id: a.id, symbol: a.symbol, side: a.side, ts: a.ts, refPrice: a.price, type: a.type, receipt: v, ts2: a.ts });
    }
    const visible = isPro ? items : items.filter((it) => it.ts <= now - 24 * 3600);
    recent = visible.sort((x, y) => y.ts2 - x.ts2).slice(0, 12);
  } catch {
    recent = [];
  }

  // backfill bertahap di luar response — jangan tahan response
  try {
    after(() => backfillStep(8).catch(() => {}));
  } catch {
    /* di luar request scope — abaikan */
  }

  return NextResponse.json({ ok: true, scoreboard: sb, recent, ts: now });
}
