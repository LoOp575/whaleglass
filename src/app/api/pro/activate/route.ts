import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { pushEvent } from "@/lib/market/store";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const PLANS: Record<string, number> = {
  // demo plans: hours of Pro (simulating the USDT TRC20 auto-unlock flow)
  trial_1h: 1 * 3600,
  pro_1d: 24 * 3600,
  pro_3d: 3 * 24 * 3600,
};

/**
 * Simulated payment: "USDT TRC20 confirmed" -> Pro opens immediately in
 * this browser (cookie), no account, no auto-renewal — the PumpGlass way.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const plan = typeof body.plan === "string" && PLANS[body.plan] ? body.plan : "pro_1d";
  const dur = PLANS[plan];
  const until = Math.floor(Date.now() / 1000) + dur;

  const jar = await cookies();
  jar.set("wg_pro", String(until), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: dur,
  });

  pushEvent({ name: "pay_success", meta: plan, path: "/", ts: Math.floor(Date.now() / 1000) });
  db.trackEvent
    .create({ data: { name: "pay_success", meta: plan, path: "/", ts: Math.floor(Date.now() / 1000) } })
    .catch(() => {});

  return NextResponse.json({ ok: true, plan, pro_until: until });
}
