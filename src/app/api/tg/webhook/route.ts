/**
 * POST /api/tg/webhook — penerima update bot Telegram (Task 18).
 *
 * Keamanan 2 lapis:
 *  1. Secret token Telegram (header X-Telegram-Bot-Api-Secret-Token, diset
 *     saat setWebhook) — hanya Telegram asli yang lolos.
 *  2. Whitelist chat di tgHandleUpdate (hanya TELEGRAM_CHAT_ID).
 *
 * Respons 200 SEGERA; pemrosesan (scan/AI sampai ~50 dtk) lewat after() —
 * Telegram gak pernah nunggu, retry-dobel tak mungkin.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { tgHandleUpdate } from "@/lib/market/tgbot";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // chain LLM + data fetch butuh anggaran luas

const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";

export async function POST(req: NextRequest) {
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!SECRET || got !== SECRET) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const update = await req.json().catch(() => null);
  if (!update || typeof update !== "object") {
    return NextResponse.json({ ok: true });
  }
  after(async () => {
    try {
      await tgHandleUpdate(update);
    } catch (e) {
      console.warn("[tgbot] update gagal:", e instanceof Error ? e.message : e);
    }
  });
  return NextResponse.json({ ok: true });
}
