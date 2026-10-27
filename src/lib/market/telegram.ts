/**
 * Kurir Telegram — notifikasi episode WhaleGlass (Task 15).
 *
 * Prinsip yang dipegang (hasil diskusi):
 *  1. IRON RULE: Telegram TIDAK BOLEH bisa membunuh scanner. Semua kirim
 *     silent-fail (try/catch + timeout 5 dtk) — gagal kirim = log + lanjut.
 *  2. Ikat ke transisi DB: BORN hanya dikirim bila bornEpisode() menang INSERT
 *     (unique index anti-dobel antar instance); SURVIVED hanya bila UPDATE
 *     baris state='alive' sukses (updateMany atomik). Mustahil dobel kabar.
 *  3. ELIMINATED tidak dikirim (paling sering terjadi — biar tidak berisik);
 *     masih hidup sebagai data di web + Track Record.
 *  4. Burst digest: banyak episode dalam satu tick = satu pesan gabungan.
 *  5. Pesan HTML mode (escape ketat), tanpa preview link.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (angka chat / -100… channel).
 * Belum diset → tgConfigured() false → queue dibuang → tick tetap sehat.
 */
import { getExchangeMeta } from "./binance";
import { fmtPrice, fmtUsd } from "./format";
import { EP_SURVIVE_SEC } from "./episode";
import { mfiLabel } from "./mfi";
import { db } from "@/lib/db";

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID ?? "";
const SITE = "https://whaleglass.vercel.app";

export function tgConfigured(): boolean {
  return Boolean(TG_TOKEN && TG_CHAT);
}

// ---- toggle alert otomatis (/stop //start dari bot) ------------------------
// Flag disimpan di TrackEvent (name tg_alerts_off / tg_alerts_on) — table
// analytics yang sudah ada, nol migration. Cache 30 dtk biar tick scanner
// tidak nge-hit DB tiap event.

const gAlerts = globalThis as unknown as { __wg_tg_alerts?: { val: boolean; at: number } };

export async function alertsEnabled(): Promise<boolean> {
  const c = gAlerts.__wg_tg_alerts;
  if (c && Date.now() - c.at < 30_000) return c.val;
  let val = true; // default: NYALA (belum pernah di-stop)
  try {
    const last = await db.trackEvent.findFirst({
      where: { name: { in: ["tg_alerts_off", "tg_alerts_on"] } },
      orderBy: { ts: "desc" },
    });
    if (last) val = last.name !== "tg_alerts_off";
  } catch {
    /* DB gagal → anggap nyala (kurir jalan normal) */
  }
  gAlerts.__wg_tg_alerts = { val, at: Date.now() };
  return val;
}

export async function setAlertsEnabled(on: boolean): Promise<void> {
  await db.trackEvent.create({
    data: { name: on ? "tg_alerts_on" : "tg_alerts_off", meta: "telegram", path: "/tg", ts: Math.floor(Date.now() / 1000) },
  }).catch(() => {});
  gAlerts.__wg_tg_alerts = { val: on, at: Date.now() }; // cache langsung segar
}

/** Kirim satu pesan HTML. chatId kosong → default TG_CHAT (kurir). */
export async function tgSendTo(text: string, chatId?: string | number): Promise<boolean> {
  if (!tgConfigured()) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId ?? TG_CHAT,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        link_preview_options: { is_disabled: true },
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      console.warn("[tg] sendMessage gagal:", res.status);
      return false;
    }
    return true;
  } catch (e) {
    console.warn("[tg] sendMessage error:", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Alias kompatibilitas kurir (ke chat default). */
export async function tgSend(text: string): Promise<boolean> {
  return tgSendTo(text);
}

/** Indikator "typing…" di chat (kadaluarsa ±5 dtk, cukup buat feedback). */
export async function tgTyping(chatId?: string | number): Promise<void> {
  if (!tgConfigured()) return;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendChatAction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId ?? TG_CHAT, action: "typing" }),
      signal: ctrl.signal,
    }).catch(() => {});
    clearTimeout(timer);
  } catch {
    /* silent — kosmetik saja */
  }
}

// ---- buffer events per tick (di-flush di akhir tickOnce) -------------------

export interface TgBornEvent {
  symbol: string;
  source: string; // "catcher" | "gate"
  alertPrice: number;
  risePct: number;
  price: number;
  vol24: number; // quote volume 24 jam (USD)
  oiUsd: number; // OI dalam USD (unit kontrak × harga)
  mfi: number | null; // shadow MFI(14) 15m saat BORN — tag doang, bukan keputusan
}

export interface TgSurvivedEvent {
  symbol: string;
  source: string;
  alertPrice: number;
  price: number | null; // harga live saat survived (null bila bulk tak tersedia)
}

/** PUMP RATE — candle bakar tertangkap (lintasan ketiga, rumus MFI+volume). */
export interface TgRateEvent {
  symbol: string;
  alertPrice: number;
  chgPct: number; // % kenaikan candle bakar
  volX: number; // volume bakar / MA20
  mfi: number; // MFI14 candle sebelum bakar (< 30)
  price: number; // harga live saat event dibuat
  vol24: number;
  oiUsd: number;
}

type TgEvent =
  | { kind: "born"; ev: TgBornEvent }
  | { kind: "survived"; ev: TgSurvivedEvent }
  | { kind: "rate"; ev: TgRateEvent };

const gTg = globalThis as unknown as { __wg_tg?: { queue: TgEvent[] } };

function tq() {
  return (gTg.__wg_tg ??= { queue: [] });
}

export function tgQueueBorn(ev: TgBornEvent): void {
  tq().queue.push({ kind: "born", ev });
}

export function tgQueueSurvived(ev: TgSurvivedEvent): void {
  tq().queue.push({ kind: "survived", ev });
}

export function tgQueueRate(ev: TgRateEvent): void {
  tq().queue.push({ kind: "rate", ev });
}

// ---- formatting -------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function trackLabel(source: string): string {
  return source === "gate"
    ? "GATE 🧪"
    : source === "rate"
      ? "RATE V1 ⚡"
      : source === "rate2"
        ? "RATE V2 🧪"
        : "CATCHER";
}

function ageLabel(days: number): string {
  if (days >= 365) return `${(days / 365).toFixed(1)} thn`;
  if (days >= 30) return `${Math.floor(days / 30)} bln`;
  return `${Math.max(1, Math.floor(days))} hr`;
}

function bornBlock(ev: TgBornEvent, ageDays: number | null): string {
  const lines = [
    `🔫 <b>${esc(ev.symbol)}</b> · ${trackLabel(ev.source)}`,
    `<b>+${ev.risePct.toFixed(2)}%</b> dari low 24 jam`,
    `Harga alert: <code>${fmtPrice(ev.alertPrice)}</code> → sekarang <code>${fmtPrice(ev.price)}</code>`,
    `Vol 24j: <b>${fmtUsd(ev.vol24)}</b> · OI: ${ev.oiUsd > 0 ? `<b>${fmtUsd(ev.oiUsd)}</b>` : "—"}`,
  ];
  // Shadow MFI (Mesin Alert v2): tag arus duit — KUAT/NETRAL/LEMES.
  // null (kline tak tersedia) → baris dilewati, pesan tetap bersih.
  const mf = mfiLabel(ev.mfi);
  if (mf) lines.push(mf);
  if (ageDays !== null) lines.push(`Umur koin: ${ageLabel(ageDays)}`);
  lines.push(SITE);
  return lines.join("\n");
}

function survivedBlock(ev: TgSurvivedEvent): string {
  const nowTxt =
    ev.price && ev.price > 0
      ? `<code>${fmtPrice(ev.price)}</code> (${(((ev.price - ev.alertPrice) / ev.alertPrice) * 100 >= 0 ? "+" : "")}${(((ev.price - ev.alertPrice) / ev.alertPrice) * 100).toFixed(2)}%)`
      : "—";
  const hours = Math.round(EP_SURVIVE_SEC / 3600);
  return [
    `🛡 <b>${esc(ev.symbol)}</b> hidup <b>${hours} JAM</b> · ${trackLabel(ev.source)}`,
    `Alert: <code>${fmtPrice(ev.alertPrice)}</code> → sekarang ${nowTxt}`,
    SITE,
  ].join("\n");
}

/** Blok PUMP RATE: candle bakar tertangkap setelah MFI oversold + 2 candle senyap. */
function rateBlock(ev: TgRateEvent): string {
  const lines = [
    `⚡ <b>${esc(ev.symbol)}</b> · ${trackLabel("rate")}`,
    `Candle bakar 15m: <b>+${ev.chgPct.toFixed(2)}%</b> (vol ${ev.volX.toFixed(1)}× rata-rata)`,
    `Setelah MFI oversold ${ev.mfi.toFixed(0)} (<30) + 2 candle senyap`,
    `Harga alert: <code>${fmtPrice(ev.alertPrice)}</code> → sekarang <code>${fmtPrice(ev.price)}</code>`,
    `Vol 24j: <b>${fmtUsd(ev.vol24)}</b> · OI: ${ev.oiUsd > 0 ? `<b>${fmtUsd(ev.oiUsd)}</b>` : "—"}`,
    SITE,
  ];
  return lines.join("\n");
}

/**
 * Buang semua event satu tick → maksimal 1 pesan (digest bila >1 blok).
 * Dipanggil dari finally tickOnce — selalu .catch() di pemanggil.
 */
export async function tgFlush(): Promise<void> {
  const q = tq();
  if (!q.queue.length) return;
  const items = q.queue.splice(0, q.queue.length);
  if (!tgConfigured()) return; // kredensial belum ada — buang diam-diam
  if (!(await alertsEnabled().catch(() => true))) return; // /stop → buang diam-diam

  // Umur koin (bahan pesan BORN) — exchangeInfo cached 6 jam, murah.
  // Gagal → baris umur dilewati, pesan tetap terkirim.
  let onboard: Map<string, number> | null = null;
  try {
    onboard = (await getExchangeMeta()).onboard;
  } catch {
    /* meta tak tersedia — lanjut tanpa umur */
  }
  const now = Date.now();

  const blocks: string[] = [];
  for (const it of items) {
    if (it.kind === "born") {
      let age: number | null = null;
      const od = onboard?.get(it.ev.symbol);
      if (od && now - od > 0) age = (now - od) / 86_400_000;
      blocks.push(bornBlock(it.ev, age));
    } else if (it.kind === "rate") {
      blocks.push(rateBlock(it.ev));
    } else {
      blocks.push(survivedBlock(it.ev));
    }
  }
  const MAX_BLOCKS = 8;
  const shown = blocks.slice(0, MAX_BLOCKS);
  const rest = blocks.length - shown.length;
  let text = shown.join("\n\n");
  if (rest > 0) text += `\n\n…+${rest} episode lainnya`;
  await tgSend(text);
}
