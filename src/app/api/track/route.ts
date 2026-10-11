import { NextRequest, NextResponse } from "next/server";
import { pushEvent } from "@/lib/market/store";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Funnel analytics endpoint (pgTrack clone).
 * Events: pricing_view, unlock_click, plan_select, login, pay_success.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = typeof body.e === "string" ? body.e.slice(0, 40) : "";
  if (!name) return NextResponse.json({ ok: false }, { status: 400 });
  const meta = typeof body.m === "string" ? body.m.slice(0, 60) : "";
  const path = typeof body.p === "string" ? body.p.slice(0, 120) : "/";
  const ts = Math.floor(Date.now() / 1000);
  pushEvent({ name, meta, path, ts });
  db.trackEvent.create({ data: { name, meta, path, ts } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
