import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  ADMIN_PLAN,
  PRO_COOKIE,
  adminConfigured,
  adminDurationDays,
  signProCookie,
  verifyAdminCode,
  verifyProCookie,
} from "@/lib/market/pro";
import { pushEvent } from "@/lib/market/store";

export const dynamic = "force-dynamic";

// Tebakan kode admin dibatasi keras per IP: maks 5 percobaan / 10 menit
// (per instance). Kode benar pun ikut terhitung — admin sah tidak akan
// menembak endpoint ini berulang kali.
const gRate = globalThis as unknown as { __wg_adminRate?: Map<string, number[]> };
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 5;

function allowAttempt(req: NextRequest): boolean {
  const key =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const map = (gRate.__wg_adminRate ??= new Map());
  const nowMs = Date.now();
  const hits = (map.get(key) ?? []).filter((t) => nowMs - t < RATE_WINDOW_MS);
  hits.push(nowMs);
  map.set(key, hits);
  return hits.length <= RATE_MAX;
}

/**
 * Login admin (pemilik situs): TIDAK membayar. Kode rahasia WG_ADMIN_CODE
 * di server ditukar dengan cookie Pro bertanda tangan plan "admin"
 * (default 365 hari). Tanpa env itu endpoint menjawab 503 — fitur mati,
 * bukan terbuka. Kode tidak pernah dicatat ke log/DB.
 */
export async function POST(req: NextRequest) {
  if (!adminConfigured()) {
    return NextResponse.json(
      { ok: false, error: "admin-not-configured" },
      { status: 503 }
    );
  }
  if (!allowAttempt(req)) {
    return NextResponse.json(
      { ok: false, error: "rate-limited" },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => ({}));
  if (!verifyAdminCode(body.code)) {
    return NextResponse.json(
      { ok: false, error: "invalid-admin-code" },
      { status: 401 }
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const jar = await cookies();
  const existing = verifyProCookie(jar.get(PRO_COOKIE)?.value, now);
  const until = Math.max(existing?.until ?? 0, now + adminDurationDays() * 86_400);

  const value = signProCookie(until, ADMIN_PLAN);
  if (!value) {
    return NextResponse.json(
      { ok: false, error: "pro-secret-not-configured" },
      { status: 503 }
    );
  }

  jar.set(PRO_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(0, until - now),
  });

  pushEvent({ name: "admin_login", meta: "", path: "/", ts: now });
  db.trackEvent
    .create({ data: { name: "admin_login", meta: "", path: "/", ts: now } })
    .catch(() => {});

  return NextResponse.json({
    ok: true,
    plan: ADMIN_PLAN,
    admin: true,
    pro_until: until,
  });
}
