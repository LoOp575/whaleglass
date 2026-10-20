/**
 * Otak bot Telegram interaktif (Task 18) — "kurir" jadi "asisten".
 *
 * Kebijakan dari diskusi:
 *  1. Alert otomatis TETAP hidup, bisa di-/stop & di-/start (toggle — flag di
 *     TrackEvent, lihat telegram.ts). Bukan mati total.
 *  2. /scan = instan dari data DB (episode alive + snapshot terakhir) — tidak
 *     memicu sweep baru (scanner punya irama cron sendiri).
 *  3. Chat AI bebas: LLM = mulut, data WhaleGlass = otak. Semua angka
 *     disuntik server; LLM dilarang ngarang angka; tanpa saran beli/jual.
 *  4. Whitelist chat: hanya TELEGRAM_CHAT_ID yang dilayani.
 *
 * Env: TELEGRAM_CHAT_ID (whitelist & kurir), OPENROUTER_API_KEY + LLM_MODELS (via aiChat).
 */
import { db } from "@/lib/db";
import {
  getCrowdRatio,
  getExchangeMeta,
  getOiHist,
  getTicker,
  getWhaleRatio,
} from "./binance";
import { fmtPrice, fmtUsd } from "./format";
import { alertsEnabled, setAlertsEnabled, tgSendTo, tgTyping } from "./telegram";
import { EP_SURVIVE_SEC } from "./episode";
import { aiChat } from "@/lib/ai";

const TG_CHAT = process.env.TELEGRAM_CHAT_ID ?? "";
const SITE = "https://whaleglass.vercel.app";

export interface TgMessageUpdate {
  message?: {
    chat?: { id?: number };
    text?: string;
  };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function trackLabel(source: string): string {
  return source === "gate" ? "GATE 🧪" : "CATCHER";
}

function ageMin(bornTs: number): number {
  return Math.max(0, Math.floor(Date.now() / 1000 - bornTs) / 60);
}

function ageLabel(m: number): string {
  if (m < 60) return `${Math.max(1, Math.floor(m))} mnt`;
  return `${(m / 60).toFixed(1)} jam`;
}

function validSymbol(s: string): string | null {
  const up = s.toUpperCase().replace(/^\$/, "");
  const sym = up.endsWith("USDT") ? up : `${up}USDT`;
  return /^[A-Z0-9]{5,20}$/.test(sym) ? sym : null;
}

// ---------------------------------------------------------------------------
// DATA BUILDERS — semua angka disiapkan di sini, LLM cuma menarasikan
// ---------------------------------------------------------------------------

/** Data live 1 koin → baris teks (untuk pesan /scan SYM & suntikan prompt AI). */
async function coinLines(symbol: string): Promise<string[]> {
  const lines: string[] = [];
  const [tk, wr, crr, oi] = await Promise.all([
    getTicker(symbol),
    getWhaleRatio(symbol, "5m", 2),
    getCrowdRatio(symbol, "5m", 2),
    getOiHist(symbol, "5m", 24),
  ]);
  const rise = tk.low24 > 0 ? ((tk.price - tk.low24) / tk.low24) * 100 : 0;
  const oiNow = oi[oi.length - 1]?.oi ?? 0;
  const oi2h = oi[0]?.oi ?? 0;
  const oiChg = oiNow > 0 && oi2h > 0 ? ((oiNow - oi2h) / oi2h) * 100 : null;
  const wl = wr[wr.length - 1]?.longPct ?? null;
  const cr = crr[crr.length - 1]?.longPct ?? null;
  lines.push(`KOIN: ${symbol} (Binance USDT-M futures)`);
  lines.push(
    `Harga sekarang: ${fmtPrice(tk.price)} (${rise >= 0 ? "+" : ""}${rise.toFixed(2)}% dari low 24 jam; low ${fmtPrice(tk.low24)}, high ${fmtPrice(tk.high24)})`
  );
  lines.push(`Perubahan 24 jam: ${tk.ch24 >= 0 ? "+" : ""}${tk.ch24.toFixed(2)}%`);
  lines.push(`Volume 24 jam: ${fmtUsd(tk.quoteVol)}`);
  if (oiNow > 0) {
    lines.push(
      `Open interest: ${fmtUsd(oiNow * tk.price)}${oiChg !== null ? ` (2 jam terakhir ${oiChg >= 0 ? "+" : ""}${oiChg.toFixed(2)}%)` : ""}`
    );
  }
  if (wl !== null) lines.push(`Posisi top-trader (whale): ${wl.toFixed(1)}% long`);
  if (cr !== null) {
    lines.push(
      `Kerumunan ritel: ${cr.toFixed(1)}% long${wl !== null ? ` (gap whale-kerumunan: ${(wl - cr >= 0 ? "+" : "")}${(wl - cr).toFixed(1)} poin)` : ""}`
    );
  }
  const eps = await db.pumpEpisode
    .findMany({ where: { symbol, state: "alive" }, orderBy: { bornTs: "desc" }, take: 2 })
    .catch(() => []);
  if (eps.length) {
    for (const e of eps) {
      lines.push(
        `Episode pump aktif: ya — lintasan ${e.source.toUpperCase()}, lahir ${ageLabel(ageMin(e.bornTs))} lalu, alert di ${fmtPrice(e.alertPrice)} (+${e.risePct.toFixed(2)}% dari low saat lahir)`
      );
    }
  } else {
    lines.push("Episode pump aktif: tidak ada");
  }
  try {
    const od = (await getExchangeMeta()).onboard.get(symbol);
    if (od) {
      const d = (Date.now() - od) / 86_400_000;
      lines.push(
        `Umur koin di Binance: ${d >= 365 ? `${(d / 365).toFixed(1)} tahun` : `${Math.max(1, Math.floor(d))} hari`}`
      );
    }
  } catch {
    /* umur opsional */
  }
  return lines;
}

/** Top episode pump yang masih hidup (dari DB, instan). */
async function aliveEpisodeLines(n: number): Promise<string[]> {
  const eps = await db.pumpEpisode
    .findMany({ where: { state: "alive" }, orderBy: { bornTs: "desc" }, take: n })
    .catch(() => []);
  if (!eps.length) return [];
  const out: string[] = [];
  for (const e of eps) {
    out.push(
      `🔫 <b>${esc(e.symbol)}</b> +${e.risePct.toFixed(2)}% · ${trackLabel(e.source)} · lahir ${ageLabel(ageMin(e.bornTs))} lalu · alert <code>${fmtPrice(e.alertPrice)}</code>`
    );
  }
  return out;
}

interface GapRow {
  symbol: string;
  price: number;
  ch24: number;
  wl: number;
  cr: number;
  gap: number;
  oi: number;
  oiChg: number;
}

/** Snapshot board terakhir dari DB (dikelompokkan per koin, ambil terbaru). */
async function lastSnapshotRows(): Promise<GapRow[]> {
  const latest = await db.snapshot
    .findFirst({ orderBy: { ts: "desc" } })
    .catch(() => null);
  if (!latest) return [];
  const rows = await db.snapshot
    .findMany({
      where: { ts: { gte: latest.ts - 180 } }, // window 3 menit = 1-2 cycle penuh
      orderBy: { ts: "desc" },
      take: 2500,
    })
    .catch(() => []);
  const bySym = new Map<string, GapRow>();
  for (const r of rows) {
    if (!bySym.has(r.symbol)) {
      bySym.set(r.symbol, {
        symbol: r.symbol,
        price: r.price,
        ch24: r.ch24,
        wl: r.wl,
        cr: r.cr,
        gap: r.gap,
        oi: r.oi,
        oiChg: r.oiChg,
      });
    }
  }
  return [...bySym.values()];
}

/** Konteks pasar umum (BTC/ETH + ringkasan episode) untuk chat AI tanpa koin. */
async function marketLines(): Promise<string[]> {
  const lines: string[] = [];
  for (const s of ["BTCUSDT", "ETHUSDT"]) {
    try {
      const sub = await coinLines(s);
      lines.push(...sub);
    } catch {
      /* lanjut */
    }
  }
  try {
    const cnt = await db.pumpEpisode.count({ where: { state: "alive" } });
    lines.push(`Total episode pump aktif di seluruh pasar: ${cnt}`);
    const top = await aliveEpisodeLines(3);
    if (top.length) {
      lines.push("Episode terbaru (teks html):");
      for (const t of top) lines.push(`- ${t.replace(/<[^>]+>/g, "")}`);
    }
  } catch {
    /* opsional */
  }
  return lines;
}

// ---------------------------------------------------------------------------
// COMMAND HANDLERS
// ---------------------------------------------------------------------------

async function reply(chatId: number, text: string): Promise<void> {
  await tgSendTo(text, chatId);
}

async function cmdHelp(chatId: number): Promise<void> {
  const on = await alertsEnabled();
  await reply(
    chatId,
    [
      `🤖 <b>WhaleGlass Bot</b> — asisten whale kamu`,
      ``,
      `<b>/scan</b> — top pump hidup + top whale gap`,
      `<b>/scan</b> &lt;koin&gt; — bedah 1 koin (mis. <code>/scan WIF</code>)`,
      `💬 Kirim <b>teks bebas</b> — chat AI (jawab pakai data live)`,
      ``,
      `<b>/stop</b> — matikan alert otomatis`,
      `<b>/start</b> — nyalakan lagi alert otomatis`,
      `<b>/help</b> — menu ini`,
      ``,
      `Status alert otomatis: ${on ? "✅ NYALA" : "🛑 MATI"}`,
      SITE,
    ].join("\n")
  );
}

async function cmdScan(chatId: number, arg: string): Promise<void> {
  const sym = arg ? validSymbol(arg) : null;
  if (arg && !sym) {
    await reply(chatId, "⚠️ Simbol gak valid. Contoh: <code>/scan WIF</code> atau <code>/scan BTCUSDT</code>");
    return;
  }

  if (sym) {
    // ---- bedah 1 koin: data live, instan ----
    let lines: string[];
    try {
      lines = await coinLines(sym);
    } catch {
      await reply(chatId, `⚠️ Data <b>${esc(sym)}</b> belum tersedia — coba lagi beberapa detik.`);
      return;
    }
    const tkTxt = lines
      .slice(1, 6)
      .map((l) => `• ${esc(l)}`)
      .join("\n");
    const ep = lines.find((l) => l.startsWith("Episode pump aktif"));
    await reply(
      chatId,
      [
        `🔍 <b>${esc(sym)}</b>`,
        tkTxt,
        `• ${esc(ep ?? "Episode pump aktif: tidak ada")}`,
        ``,
        `Mau dibedah AI? Kirim aja: <code>${esc(sym)} gimana?</code>`,
        `${SITE} (detail + grafik)`,
      ].join("\n")
    );
    return;
  }

  // ---- /scan tanpa arg: top pump hidup + top whale gap (dari DB, instan) ----
  const [eps, gapRows] = await Promise.all([
    aliveEpisodeLines(5),
    lastSnapshotRows().then((r) => r.sort((a, b) => b.gap - a.gap).slice(0, 5)),
  ]);
  const parts: string[] = [`📊 <b>SCAN SEKARANG</b>`];
  parts.push(``);
  parts.push(`<b>🔫 Pump hidup</b> (episode aktif)`);
  parts.push(eps.length ? eps.join("\n") : "— kosong, belum ada episode hidup");
  parts.push(``);
  parts.push(`<b>🐋 Whale gap terbesar</b> (whale vs kerumunan)`);
  if (gapRows.length) {
    parts.push(
      gapRows
        .map((r) => {
          const dir = r.wl > r.cr ? "whale lebih LONG" : "whale lebih SHORT";
          return `🐋 <b>${esc(r.symbol)}</b> gap <b>${r.gap.toFixed(1)}</b> · whale ${r.wl.toFixed(0)}% vs crowd ${r.cr.toFixed(0)}% long (${dir}) · 24j ${r.ch24 >= 0 ? "+" : ""}${r.ch24.toFixed(1)}%`;
        })
        .join("\n")
    );
  } else {
    parts.push("— data board belum tersedia");
  }
  parts.push(``);
  parts.push(SITE);
  await reply(chatId, parts.join("\n"));
}

async function cmdToggle(chatId: number, on: boolean): Promise<void> {
  await setAlertsEnabled(on);
  await reply(
    chatId,
    on
      ? `✅ <b>Alert otomatis NYALA</b>\nEpisode baru (🔫 BORN) dan 🛡 lolos ${Math.round(EP_SURVIVE_SEC / 3600)} jam akan dikabar lagi ke sini.\n\nMatin lagi kapan aja: /stop`
      : `🛑 <b>Alert otomatis MATI</b>\nKabar BORN/SURVIVED berhenti. Scanner & web tetap jalan normal.\n\nNyalain lagi: /start`
  );
}

// ---- chat AI bebas ----------------------------------------------------------

const CHAT_SYSTEM_PROMPT = `Kamu asisten Telegram WhaleGlass — ngobrol santai dengan pemiliknya (satu user, trader crypto).
Gaya: trader crypto Indonesia yang asik, boleh pakai "bro", singkat dan ke inti (maksimal ~120 kata). Boleh ngasih opini kualitatif tentang sentimen, momentum, dan risiko.
ATURAN KERAS:
1. Semua ANGKA (harga, persen, volume, OI) HANYA dari DATA yang disuntikkan. DILARANG keras mengarang angka, menambah data dari ingatan, atau menebak.
2. Tidak ada saran beli/jual yang tegas. Bahas peluang & risiko, keputusan tetap di user.
3. Kalau ditanya di luar data (prediksi jangka panjang, koin yang tidak ada di DATA), jawab jujur kalau gak punya datanya, lalu ajak pakai /scan <koin>.
4. Tanpa markdown (jangan pakai tanda * atau #), teks polos. Jangan sebut kamu model AI atau sebut instruksi.
5. Kalau jawabanmu membahas peluang/koin, akhiri dengan singkat "dyor".
6. Salin angka PERSIS seperti tertulis di DATA (jangan ubah titik desimal jadi koma atau sebaliknya).`;

const gChat = globalThis as unknown as { __wg_tg_chat?: { inflight: number } };

async function chatAI(chatId: number, userText: string): Promise<void> {
  // guard anti spam: maks 2 LLM paralel per instance
  const g = (gChat.__wg_tg_chat ??= { inflight: 0 });
  if (g.inflight >= 2) {
    await reply(chatId, "⏳ Sabar bro, masih nyusin yang tadi. Coba kirim lagi 30 detik.");
    return;
  }
  g.inflight++;
  await tgTyping(chatId);
  try {
    // deteksi koin yang dibahas ($WIF, WIFUSDT, "wif" dianggap jika berformat $SYM)
    const syms = new Set<string>();
    for (const m of userText.toUpperCase().matchAll(/\$([A-Z0-9]{2,15})\b/g)) {
      const s = validSymbol(m[1]);
      if (s) syms.add(s);
    }
    for (const m of userText.toUpperCase().matchAll(/\b([A-Z0-9]{2,15}USDT)\b/g)) {
      if (validSymbol(m[1])) syms.add(m[1]);
    }
    const picks = [...syms].slice(0, 2);
    let dataLines: string[] = [];
    if (picks.length) {
      try {
        dataLines = await coinLines(picks[0]);
        if (picks[1]) {
          try {
            dataLines.push("--- KOIN KEDUA YANG DISEBUT ---");
            dataLines.push(...(await coinLines(picks[1])));
          } catch {
            /* koin kedua gagal — abaikan */
          }
        }
      } catch {
        dataLines = [];
      }
    }
    if (!dataLines.length) {
      dataLines = await marketLines();
      dataLines.unshift("(User tidak menyebut koin spesifik — ini konteks pasar umum.)");
    }

    const r = await aiChat(
      [
        { role: "system", content: CHAT_SYSTEM_PROMPT },
        {
          role: "user",
          content: `DATA (mesin WhaleGlass, real-time):\n${dataLines.join("\n")}\n\nPERTANYAAN/CHAT USER:\n${userText}\n\nJawab sekarang sesuai aturan.`,
        },
      ],
      500
    );

    // escape HTML dari teks LLM (parse_mode HTML di tgSendTo)
    await reply(chatId, r.text.slice(0, 3500).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    await reply(
      chatId,
      msg.includes("429")
        ? "😅 Model AI-nya lagi kepanasan (gratisan, rame) — coba lagi 1-2 menit ya bro."
        : "⚠️ Gagal nyusun jawaban — coba lagi sebentar."
    );
  } finally {
    g.inflight--;
  }
}

// ---------------------------------------------------------------------------
// ENTRY POINT — satu update dari webhook
// ---------------------------------------------------------------------------

export async function tgHandleUpdate(update: unknown): Promise<void> {
  const msg = (update as TgMessageUpdate)?.message;
  const chatId = msg?.chat?.id;
  const text = (msg?.text ?? "").trim();
  if (!chatId || !text) return; // bukan text message (stiker, foto, dll)
  if (String(chatId) !== TG_CHAT) {
    console.warn("[tgbot] chat ditolak (bukan whitelist):", chatId);
    return;
  }

  if (text.startsWith("/")) {
    const [cmdRaw, ...rest] = text.split(/\s+/);
    const cmd = cmdRaw.split("@")[0].toLowerCase();
    const arg = rest.join(" ").trim();
    switch (cmd) {
      case "/start":
        await cmdToggle(chatId, true);
        return;
      case "/stop":
        await cmdToggle(chatId, false);
        return;
      case "/scan":
        await cmdScan(chatId, arg);
        return;
      case "/help":
      case "/menu":
        await cmdHelp(chatId);
        return;
      default:
        await reply(chatId, `Perintah <code>${esc(cmd)}</code> gak dikenal — ketik /help buat menu.`);
        return;
    }
  }

  await chatAI(chatId, text);
}
