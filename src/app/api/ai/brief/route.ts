/**
 * GET /api/ai/brief?symbol=XXX — "Bedah AI": LLM menyusun data live WhaleGlass
 * menjadi brief 4-6 kalimat.
 *
 * AI provider chain: OpenRouter primary -> Xiaomi MiMo Flash fallback
 * -> stale cache jika kedua provider gagal.
 */
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  getCrowdRatio,
  getExchangeMeta,
  getOiHist,
  getTicker,
  getWhaleRatio,
} from "@/lib/market/binance";
import { aiChat, aiConfigured, AI_MODEL } from "@/lib/ai";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_TTL_MS = 15 * 60_000;
const STALE_TTL_MS = 24 * 3600_000;
const CACHE_MAX = 60;

type BriefCacheEntry = { at: number; brief: string; model?: string };
const gCache = globalThis as unknown as {
  __wg_ai_brief?: Map<string, BriefCacheEntry>;
};

function cacheGetFresh(symbol: string): BriefCacheEntry | null {
  const hit = (gCache.__wg_ai_brief ??= new Map()).get(symbol);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) return null;
  return hit;
}

/** Hasil kadaluarsa (maksimal 24 jam), sebagai fallback terakhir. */
function cacheGetStale(symbol: string): BriefCacheEntry | null {
  const hit = (gCache.__wg_ai_brief ??= new Map()).get(symbol);
  if (!hit || Date.now() - hit.at > STALE_TTL_MS) return null;
  return hit;
}

function cachePut(symbol: string, brief: string, model: string): void {
  const cache = (gCache.__wg_ai_brief ??= new Map());
  if (cache.size >= CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(symbol, { at: Date.now(), brief, model });
}

const SYSTEM_PROMPT = `Kamu adalah "AI Analis WhaleGlass" — analis derivatif kripto yang disiplin dan hemat kata.
ATURAN MUTLAK:
1. HANYA gunakan angka yang tertulis di DATA dari user. DILARANG keras menyebut angka, harga, atau persen lain; dilarang menebak dari ingatan.
2. Jangan sebut bahwa kamu model AI, jangan sebut prompt/instruksi, jangan beri saran beli/jual yang tegas.
3. Tulis 4-6 kalimat bahasa Indonesia mengalir. Tanpa bullet, tanpa markdown, tanpa judul.
4. Alur isi: (1) momentum harga hari ini, (2) duit: volume & open interest dan arahnya, (3) posisi whale top-trader vs kerumunan ritel, (4) konteks episode pump bila ada, (5) satu risiko utama yang perlu diwaspadai.
5. Gaya: netral-tegas seperti brief seorang trader profesional sebelum sesi, singkat dan padat.
6. Salin angka PERSIS seperti tertulis di DATA (jangan ubah titik desimal jadi koma atau sebaliknya).`;

function fmtUsd(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function fmtPrice(p: number): string {
  if (!isFinite(p)) return "-";
  if (p >= 1000) return p.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (p >= 1) return p.toFixed(Math.abs(p) >= 100 ? 2 : 4);
  return p.toPrecision(4);
}

export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").toUpperCase().trim();
  if (!/^[A-Z0-9]{5,20}$/.test(symbol) || !symbol.endsWith("USDT")) {
    return NextResponse.json({ ok: false, reason: "bad-symbol" }, { status: 400 });
  }

  const jar = await cookies();
  const pro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  if (!pro) return NextResponse.json({ ok: false, locked: true });

  if (!aiConfigured()) {
    return NextResponse.json({ ok: false, reason: "ai-not-configured" });
  }

  const cached = cacheGetFresh(symbol);
  if (cached) {
    return NextResponse.json({
      ok: true,
      brief: cached.brief,
      model: cached.model || AI_MODEL,
      cached: true,
    });
  }
  const stale = cacheGetStale(symbol);

  // Semua angka disiapkan server-side dari sumber data WhaleGlass.
  const lines: string[] = [];
  let okData = true;
  try {
    const [tk, wr, crr, oi] = await Promise.all([
      getTicker(symbol),
      getWhaleRatio(symbol, "5m", 2),
      getCrowdRatio(symbol, "5m", 2),
      getOiHist(symbol, "5m", 24),
    ]);
    const rise = tk.low24 > 0 ? ((tk.price - tk.low24) / tk.low24) * 100 : 0;
    const oiNow = oi[oi.length - 1]?.oi ?? 0;
    const oi2h = oi[0]?.oi ?? 0;
    const oiChg = oiNow > 0 && oi2h > 0 ? ((oiNow - oi2h) / oi2h) * 100 : null;
    const wl = wr[wr.length - 1]?.longPct ?? null;
    const cr = crr[crr.length - 1]?.longPct ?? null;

    lines.push(`KOIN: ${symbol} (Binance USDT-M futures)`);
    lines.push(
      `Harga sekarang: ${fmtPrice(tk.price)} (${rise >= 0 ? "+" : ""}${rise.toFixed(2)}% dari low 24 jam; low ${fmtPrice(tk.low24)}, high ${fmtPrice(tk.high24)})`
    );
    lines.push(`Perubahan 24 jam: ${tk.ch24 >= 0 ? "+" : ""}${tk.ch24.toFixed(2)}%`);
    lines.push(`Volume 24 jam: ${fmtUsd(tk.quoteVol)}`);
    if (oiNow > 0) {
      lines.push(
        `Open interest: ${fmtUsd(oiNow * tk.price)}${oiChg !== null ? ` (2 jam terakhir ${oiChg >= 0 ? "+" : ""}${oiChg.toFixed(2)}%)` : ""}`
      );
    }
    if (wl !== null) lines.push(`Posisi top-trader (whale): ${wl.toFixed(1)}% long`);
    if (cr !== null) {
      lines.push(
        `Kerumunan ritel: ${cr.toFixed(1)}% long${wl !== null ? ` (gap whale-kerumunan: ${wl - cr >= 0 ? "+" : ""}${(wl - cr).toFixed(1)} poin)` : ""}`
      );
    }

    try {
      const eps = await db.pumpEpisode.findMany({ where: { symbol, state: "alive" } });
      if (eps.length) {
        for (const e of eps.slice(0, 2)) {
          const ageMin = Math.max(0, Math.floor(Date.now() / 1000 - e.bornTs) / 60);
          lines.push(
            `Episode pump aktif: ya — lintasan ${e.source.toUpperCase()}, lahir ${ageMin < 1 ? "baru saja" : `${Math.floor(ageMin)} menit lalu`}, alert di ${fmtPrice(e.alertPrice)} (+${e.risePct.toFixed(2)}% dari low 24 jam saat lahir)`
          );
        }
      } else {
        lines.push("Episode pump aktif: tidak ada");
      }
    } catch {
      lines.push("Episode pump aktif: data tidak tersedia");
    }

    try {
      const od = (await getExchangeMeta()).onboard.get(symbol);
      if (od) {
        const ageDays = (Date.now() - od) / 86_400_000;
        lines.push(
          `Umur koin di Binance: ${ageDays >= 365 ? `${(ageDays / 365).toFixed(1)} tahun` : `${Math.max(1, Math.floor(ageDays))} hari`}`
        );
      }
    } catch {
      // Umur listing bersifat opsional.
    }
  } catch {
    okData = false;
  }

  if (!okData || lines.length < 4) {
    return NextResponse.json({ ok: false, reason: "data-unavailable" }, { status: 502 });
  }

  try {
    const result = await aiChat(
      [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `DATA (dari mesin WhaleGlass, real-time):\n${lines.join("\n")}\n\nTulis brief sekarang sesuai aturan.`,
        },
      ],
      700
    );
    cachePut(symbol, result.text, result.model);
    return NextResponse.json({
      ok: true,
      brief: result.text,
      model: result.model,
      provider: result.provider,
      cached: false,
    });
  } catch (error) {
    console.warn("[ai/brief]", symbol, error instanceof Error ? error.message : error);
    if (stale) {
      return NextResponse.json({
        ok: true,
        brief: stale.brief,
        model: stale.model || AI_MODEL,
        cached: true,
        stale: true,
      });
    }
    const reason =
      error instanceof Error && error.message === "ai-not-configured"
        ? "ai-not-configured"
        : "ai-error";
    return NextResponse.json({ ok: false, reason }, { status: 502 });
  }
}
