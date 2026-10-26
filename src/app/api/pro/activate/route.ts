import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { pushEvent } from "@/lib/market/store";
import { db } from "@/lib/db";
import { planById } from "@/lib/market/plans";
import {
  PRO_COOKIE,
  paymentMode,
  resolvePlans,
  signProCookie,
  verifyProCookie,
} from "@/lib/market/pro";

export const dynamic = "force-dynamic";

/**
 * Aktivasi langsung (tanpa order pembayaran):
 * - mode demo: semua paket langsung aktif (simulasi lokal/dev)
 * - mode usdt: HANYA paket gratis (trial) — paket berbayar wajib lewat
 *   POST /api/pro/order dan verifikasi transfer.
 *
 * Cookie selalu bertanda tangan HMAC (pro.ts). Aktivasi tidak pernah
 * memperpendek masa Pro yang sedang berjalan.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const plan = planById(
    resolvePlans(),
    typeof body.plan === "string" ? body.plan : undefined
  );
  const mode = paymentMode();

  if (mode === "usdt" && plan.usd > 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "payment-required",
        mode,
        hint: "Buat order via POST /api/pro/order",
      },
      { status: 402 }
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const jar = await cookies();
  const existing = verifyProCookie(jar.get(PRO_COOKIE)?.value, now);
  const candidateUntil = now + plan.hours * 3600;

  // Pro yang sedang aktif lebih panjang: jangan ditimpa & jangan dicatat
  // sebagai pembelian/trial baru.
  if (existing && existing.until >= candidateUntil) {
    return NextResponse.json({
      ok: true,
      plan: existing.plan,
      pro_until: existing.until,
      mode,
      unchanged: true,
    });
  }

  const value = signProCookie(candidateUntil, plan.id);
  if (!value) {
    return NextResponse.json(
      { ok: false, error: "pro-secret-not-configured", mode },
      { status: 503 }
    );
  }

  jar.set(PRO_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: plan.hours * 3600,
  });

  pushEvent({ name: "pay_success", meta: plan.id, path: "/", ts: now });
  db.trackEvent
    .create({ data: { name: "pay_success", meta: plan.id, path: "/", ts: now } })
    .catch(() => {});

  return NextResponse.json({
    ok: true,
    plan: plan.id,
    pro_until: candidateUntil,
    mode,
  });
}
