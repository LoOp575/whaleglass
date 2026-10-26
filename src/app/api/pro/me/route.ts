import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  ADMIN_PLAN,
  PRO_COOKIE,
  TRIAL_COOKIE,
  paymentInfo,
  verifyProCookie,
  verifyTrialCookie,
} from "@/lib/market/pro";

export const dynamic = "force-dynamic";

/**
 * Status Pro browser ini + konfigurasi pembayaran efektif untuk UI.
 * Cookie wg_pro wajib bertanda tangan HMAC; cookie polos format lama
 * (timestamp mentah) dianggap tidak sah.
 */
export async function GET() {
  const jar = await cookies();
  const now = Math.floor(Date.now() / 1000);
  const claims = verifyProCookie(jar.get(PRO_COOKIE)?.value, now);
  const trial = verifyTrialCookie(jar.get(TRIAL_COOKIE)?.value);
  return NextResponse.json({
    enabled: true,
    signed_in: true,
    pro: !!claims,
    pro_until: claims?.until ?? null,
    plan: claims?.plan ?? null,
    admin: claims?.plan === ADMIN_PLAN,
    trial: trial
      ? {
          used: now >= trial.until,
          active: now < trial.until,
          until: trial.until,
        }
      : { used: false, active: false, until: null },
    payment: paymentInfo(),
  });
}
