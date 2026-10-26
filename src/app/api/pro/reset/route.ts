import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { PRO_COOKIE, secureCookieOptions } from "@/lib/market/pro";

export const dynamic = "force-dynamic";

/**
 * Back to guest mode. Hanya entitlement Pro yang dicabut; penanda trial dan
 * kepemilikan order sengaja dipertahankan agar reset tidak menjadi celah
 * trial/klaim tanpa batas.
 */
export async function POST() {
  const jar = await cookies();
  jar.set(PRO_COOKIE, "", secureCookieOptions(0));
  return NextResponse.json({ ok: true, pro: false });
}
