import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { planById } from "@/lib/market/plans";
import { paymentMode, resolvePlans, trc20Address } from "@/lib/market/pro";
import { pushEvent } from "@/lib/market/store";

export const dynamic = "force-dynamic";

const ORDER_TTL_SEC = 30 * 60;

/**
 * Buat order pembayaran Pro (mode usdt): jumlah unik = harga paket + kode
 * unik acak ($0.001–$0.099, selalu < $0.10 di atas harga), unik di antara
 * order pending yang aktif.
 * User mengirim jumlah PERSIS itu via TRC20; GET /api/pro/order/[id]
 * memverifikasi ke TronGrid dan membuka Pro otomatis saat cocok.
 */
export async function POST(req: NextRequest) {
  if (paymentMode() !== "usdt") {
    return NextResponse.json(
      { ok: false, error: "demo-mode", hint: "Mode demo: gunakan POST /api/pro/activate" },
      { status: 400 }
    );
  }
  const address = trc20Address();
  if (!address) {
    return NextResponse.json(
      { ok: false, error: "payment-not-configured", hint: "Set WG_TRC20_ADDRESS di server" },
      { status: 503 }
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

  const now = Math.floor(Date.now() / 1000);
  try {
    // bersihkan order basi supaya ekor uniknya bebas dipakai lagi
    await db.paymentIntent.updateMany({
      where: { status: "pending", expiresTs: { lt: now } },
      data: { status: "expired" },
    });

    let amountUsd: number | null = null;
    for (let i = 0; i < 24 && amountUsd === null; i++) {
      const tail = randomInt(1, 100) / 1000; // $0.001–$0.099
      const cand = Math.round((plan.usd + tail) * 1000) / 1000;
      const clash = await db.paymentIntent.findFirst({
        where: {
          status: "pending",
          expiresTs: { gt: now },
          amountUsd: { gte: cand - 0.0005, lte: cand + 0.0005 },
        },
        select: { id: true },
      });
      if (!clash) amountUsd = cand;
    }
    if (amountUsd === null) {
      return NextResponse.json({ ok: false, error: "amount-unavailable" }, { status: 503 });
    }

    const expiresTs = now + ORDER_TTL_SEC;
    const row = await db.paymentIntent.create({
      data: { plan: plan.id, amountUsd, address, status: "pending", expiresTs },
    });

    pushEvent({ name: "order_created", meta: plan.id, path: "/", ts: now });
    db.trackEvent
      .create({ data: { name: "order_created", meta: plan.id, path: "/", ts: now } })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      orderId: row.id,
      plan: plan.id,
      amountUsd,
      amountLabel: amountUsd.toFixed(3),
      address,
      token: "USDT",
      network: "TRC20 (TRON)",
      expiresTs,
    });
  } catch {
    // tabel belum dibuat (DB baru) / DB down — jawaban jujur, bukan 500 mentah
    return NextResponse.json(
      { ok: false, error: "db-unavailable", hint: "Jalankan scripts/init-local-db.mjs atau turso_create_payment.mjs" },
      { status: 503 }
    );
  }
}
