import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { pushEvent } from "@/lib/market/store";
import { db } from "@/lib/db";
import { planById } from "@/lib/market/plans";
import {
  PRO_COOKIE,
  TRIAL_COOKIE,
  paymentMode,
  resolvePlans,
  secureCookieOptions,
  signProCookie,
  signTrialCookie,
  verifyProCookie,
  verifyTrialCookie,
} from "@/lib/market/pro";

export const dynamic = "force-dynamic";

const TRIAL_MARKER_MAX_AGE = 400 * 24 * 3600;

function trackPaySuccess(planId: string, now: number) {
  pushEvent({ name: "pay_success", meta: planId, path: "/", ts: now });
  db.trackEvent
    .create({ data: { name: "pay_success", meta: planId, path: "/", ts: now } })
    .catch(() => {});
}

/**
 * Aktivasi langsung (tanpa order pembayaran):
 * - mode demo: paket berbayar langsung aktif (simulasi lokal/dev)
 * - mode sol: hanya trial gratis; paket berbayar wajib lewat order SOL
 *
 * Trial ditambatkan ke cookie penanda bertanda tangan yang terpisah.
 * Memanggil endpoint berulang tidak pernah menggeser batas trial ke depan,
 * dan tombol reset Pro tidak menghapus penanda pemakaian trial.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const plan = planById(
    resolvePlans(),
    typeof body.plan === "string" ? body.plan : undefined
  );
  const mode = paymentMode();

  if (mode === "sol" && plan.usd > 0) {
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
  const isTrial = plan.usd <= 0;

  if (isTrial) {
    const duration = Math.max(60, Math.round(plan.hours * 3600));
    const trial = verifyTrialCookie(jar.get(TRIAL_COOKIE)?.value);

    // Paket berbayar/admin yang masih aktif tidak boleh ditimpa atau
    // menghabiskan trial secara diam-diam.
    if (existing && existing.plan !== plan.id) {
      return NextResponse.json({
        ok: true,
        plan: existing.plan,
        pro_until: existing.until,
        mode,
        unchanged: true,
        trialConsumed: false,
      });
    }

    let trialUntil: number;
    let resumed = false;

    if (trial) {
      if (now >= trial.until) {
        return NextResponse.json(
          {
            ok: false,
            error: "trial-used",
            mode,
            trial_until: trial.until,
            hint: "Trial gratis browser ini sudah pernah digunakan",
          },
          { status: 409 }
        );
      }
      trialUntil = trial.until;
      resumed = true;
    } else if (existing?.plan === plan.id) {
      // Migrasi cookie trial lama: tambatkan penanda ke batas yang sudah
      // terbit, bukan memberi durasi baru dari sekarang.
      trialUntil = existing.until;
      const marker = signTrialCookie(Math.max(0, trialUntil - duration), trialUntil);
      if (marker) {
        jar.set(TRIAL_COOKIE, marker, secureCookieOptions(TRIAL_MARKER_MAX_AGE));
      }
      return NextResponse.json({
        ok: true,
        plan: existing.plan,
        pro_until: existing.until,
        mode,
        unchanged: true,
        trial_until: trialUntil,
      });
    } else {
      trialUntil = now + duration;
      const marker = signTrialCookie(now, trialUntil);
      if (!marker) {
        return NextResponse.json(
          { ok: false, error: "pro-secret-not-configured", mode },
          { status: 503 }
        );
      }
      jar.set(TRIAL_COOKIE, marker, secureCookieOptions(TRIAL_MARKER_MAX_AGE));
    }

    if (existing?.plan === plan.id && existing.until >= trialUntil) {
      return NextResponse.json({
        ok: true,
        plan: existing.plan,
        pro_until: existing.until,
        mode,
        unchanged: true,
        resumed,
        trial_until: trialUntil,
      });
    }

    const value = signProCookie(trialUntil, plan.id);
    if (!value) {
      return NextResponse.json(
        { ok: false, error: "pro-secret-not-configured", mode },
        { status: 503 }
      );
    }
    jar.set(PRO_COOKIE, value, secureCookieOptions(trialUntil - now));
    if (!resumed) trackPaySuccess(plan.id, now);

    return NextResponse.json({
      ok: true,
      plan: plan.id,
      pro_until: trialUntil,
      mode,
      resumed,
      trial_until: trialUntil,
    });
  }

  const candidateUntil = now + plan.hours * 3600;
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

  jar.set(PRO_COOKIE, value, secureCookieOptions(candidateUntil - now));
  trackPaySuccess(plan.id, now);

  return NextResponse.json({
    ok: true,
    plan: plan.id,
    pro_until: candidateUntil,
    mode,
  });
}
