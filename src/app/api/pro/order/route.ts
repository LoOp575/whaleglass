import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getTicker } from "@/lib/market/binance";
import { ensurePaymentGuards, isUniqueViolation } from "@/lib/market/payment-db";
import { planById } from "@/lib/market/plans";
import {
  ORDER_CLAIM_COOKIE,
  ORDER_CLAIM_MAX_AGE,
  addOrderClaimCookie,
  paymentMode,
  proSecret,
  resolvePlans,
  secureCookieOptions,
  solAddress,
} from "@/lib/market/pro";
import { formatSol, usdToLamports } from "@/lib/market/solana";
import { pushEvent } from "@/lib/market/store";

export const dynamic = "force-dynamic";

const ORDER_TTL_SEC = 30 * 60;

// Rate-limit ringan per IP (per instance): pembuatan order menghabiskan slot
// jumlah unik dan memicu fetch harga, jadi spam harus ditahan.
const gRate = globalThis as unknown as { __wg_orderRate?: Map<string, number[]> };
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 10;

function allowOrder(req: NextRequest): boolean {
  const key =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const map = (gRate.__wg_orderRate ??= new Map());
  const nowMs = Date.now();
  const hits = (map.get(key) ?? []).filter((t) => nowMs - t < RATE_WINDOW_MS);
  hits.push(nowMs);
  map.set(key, hits);
  return hits.length <= RATE_MAX;
}

/**
 * Rate SOL/USD untuk order: override env WG_SOL_USD_RATE (dev/tes / keadaan
 * darurat) menang; normalnya harga live SOLUSDT dari Binance Futures yang
 * memang sudah dipakai seluruh engine. Rate dikunci ke baris order.
 */
async function resolveSolUsdRate(): Promise<number | null> {
  const envRate = parseFloat(process.env.WG_SOL_USD_RATE ?? "");
  if (Number.isFinite(envRate) && envRate > 0) return envRate;
  try {
    const price = (await getTicker("SOLUSDT")).price;
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

/**
 * Buat order pembayaran Pro (mode sol): harga USD dikonversi ke lamports
 * pada rate saat ini, lalu ditambah kode unik acak 1–99.999 lamports
 * (maks ±0,0001 SOL) yang unik di antara order pending aktif. User mengirim
 * jumlah SOL PERSIS itu; GET /api/pro/order/[id] memverifikasi via Solana RPC.
 */
export async function POST(req: NextRequest) {
  if (paymentMode() !== "sol") {
    return NextResponse.json(
      { ok: false, error: "demo-mode", hint: "Mode demo: gunakan POST /api/pro/activate" },
      { status: 400 }
    );
  }
  const address = solAddress();
  if (!address) {
    return NextResponse.json(
      { ok: false, error: "payment-not-configured", hint: "Set WG_SOL_ADDRESS di server" },
      { status: 503 }
    );
  }
  if (!proSecret()) {
    // Tanpa secret tidak ada cookie kepemilikan/entitlement yang sah.
    // Jangan membuat order yang pembayarannya tidak dapat diklaim.
    return NextResponse.json(
      { ok: false, error: "pro-secret-not-configured", hint: "Set WG_PRO_SECRET di server" },
      { status: 503 }
    );
  }
  if (!allowOrder(req)) {
    return NextResponse.json(
      { ok: false, error: "rate-limited", hint: "Terlalu banyak order — coba lagi beberapa menit lagi" },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const plan = planById(resolvePlans(), typeof body.plan === "string" ? body.plan : undefined);
  if (plan.usd <= 0) {
    return NextResponse.json(
      { ok: false, error: "free-plan", hint: "Paket gratis langsung via POST /api/pro/activate" },
      { status: 400 }
    );
  }

  const solUsdRate = await resolveSolUsdRate();
  if (!solUsdRate) {
    return NextResponse.json(
      { ok: false, error: "price-unavailable", hint: "Harga SOL sedang tidak tersedia — coba lagi sebentar" },
      { status: 503 }
    );
  }

  const now = Math.floor(Date.now() / 1000);
  try {
    await ensurePaymentGuards();

    // bersihkan order basi supaya kode uniknya bebas dipakai lagi
    await db.paymentIntent.updateMany({
      where: { status: "pending", expiresTs: { lt: now } },
      data: { status: "expired" },
    });

    const baseLamports = usdToLamports(plan.usd, solUsdRate);
    const expiresTs = now + ORDER_TTL_SEC;
    let row: Awaited<ReturnType<typeof db.paymentIntent.create>> | null = null;
    let lamports: bigint | null = null;

    // Pre-check mengurangi tabrakan; partial unique index adalah penjaga
    // atomiknya. Jika dua instance memilih tail sama bersamaan, yang kalah
    // mendapat P2002 dan mencoba tail lain.
    for (let i = 0; i < 32 && !row; i++) {
      const cand = baseLamports + BigInt(randomInt(1, 100_000));
      const clash = await db.paymentIntent.findFirst({
        where: {
          status: "pending",
          expiresTs: { gt: now },
          address,
          amountLamports: cand.toString(),
        },
        select: { id: true },
      });
      if (clash) continue;

      const amountLamports = cand.toString();
      const amountSol = Number(cand) / 1_000_000_000;
      try {
        row = await db.paymentIntent.create({
          data: {
            plan: plan.id,
            priceUsd: plan.usd,
            solUsdRate,
            amountSol,
            amountLamports,
            address,
            status: "pending",
            expiresTs,
          },
        });
        lamports = cand;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    if (!row || lamports === null) {
      return NextResponse.json({ ok: false, error: "amount-unavailable" }, { status: 503 });
    }

    const amountLamports = lamports.toString();
    const amountSol = Number(lamports) / 1_000_000_000;

    // Ikat order ke browser pembuatnya. OrderId yang bocor tetap bisa
    // dipakai melihat status, tetapi tidak dapat mengklaim cookie Pro.
    const jar = await cookies();
    const claimCookie = addOrderClaimCookie(
      jar.get(ORDER_CLAIM_COOKIE)?.value,
      row.id,
      now
    );
    if (claimCookie) {
      jar.set(ORDER_CLAIM_COOKIE, claimCookie, secureCookieOptions(ORDER_CLAIM_MAX_AGE));
    } else {
      await db.paymentIntent
        .updateMany({ where: { id: row.id, status: "pending" }, data: { status: "expired" } })
        .catch(() => {});
      return NextResponse.json(
        { ok: false, error: "order-claim-unavailable" },
        { status: 503 }
      );
    }

    pushEvent({ name: "order_created", meta: plan.id, path: "/", ts: now });
    db.trackEvent
      .create({ data: { name: "order_created", meta: plan.id, path: "/", ts: now } })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      orderId: row.id,
      plan: plan.id,
      priceUsd: plan.usd,
      solUsdRate,
      amountSol,
      amountLamports,
      amountLabel: formatSol(lamports),
      address,
      token: "SOL",
      network: "Solana (mainnet)",
      expiresTs,
      claimable: !!claimCookie,
    });
  } catch {
    // tabel belum dibuat (DB baru) / DB down — jawaban jujur, bukan 500 mentah
    return NextResponse.json(
      { ok: false, error: "db-unavailable", hint: "Jalankan scripts/init-local-db.mjs atau turso_create_payment.mjs" },
      { status: 503 }
    );
  }
}
