import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_PLAN, PRO_COOKIE, paymentInfo, verifyProCookie } from "@/lib/market/pro";

export const dynamic = "force-dynamic";

/**
 * Status Pro browser ini + konfigurasi pembayaran efektif untuk UI.
 * Cookie wg_pro wajib bertanda tangan HMAC; cookie polos format lama
 * (timestamp mentah) dianggap tidak sah.
 */
export async function GET() {
  const jar = await cookies();
  const claims = verifyProCookie(jar.get(PRO_COOKIE)?.value);
  return NextResponse.json({
    enabled: true,
    signed_in: true,
    pro: !!claims,
    pro_until: claims?.until ?? null,
    plan: claims?.plan ?? null,
    admin: claims?.plan === ADMIN_PLAN,
    payment: paymentInfo(),
  });
}
