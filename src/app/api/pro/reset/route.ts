import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

/** Back to guest mode (for testing the paywall demo). */
export async function POST() {
  const jar = await cookies();
  jar.set("wg_pro", "", { httpOnly: true, path: "/", maxAge: 0 });
  return NextResponse.json({ ok: true, pro: false });
}
