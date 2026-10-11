import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

/**
 * Mirror of PumpGlass /pro/me: {"enabled": true, "signed_in": false}
 * Full shape: {enabled, signed_in, pro, pro_until}
 * Pro state lives in the wg_pro cookie (like their session cookie).
 */
export async function GET() {
  const jar = await cookies();
  const raw = jar.get("wg_pro")?.value;
  const until = raw ? parseInt(raw, 10) : 0;
  const pro = until > Math.floor(Date.now() / 1000);
  return NextResponse.json({
    enabled: true,
    signed_in: true,
    pro,
    pro_until: pro ? until : null,
  });
}
