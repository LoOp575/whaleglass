/**
 * Test kandidat model FREE OpenRouter utk WhaleGlass (Task 19 - swap provider).
 * Pakai prompt mirip SYSTEM_PROMPT Bedah AI (anti-halusinasi + bahasa Indonesia).
 * Ukur: status, latensi, kualitas singkat.
 */
// Keamanan: key TIDAK disimpan di repo. Set via env saat pakai:
//   OPENROUTER_API_KEY=sk-or-v1-... node scripts/test_openrouter.mjs
const KEY = process.env.OPENROUTER_API_KEY || "";
const BASE = "https://openrouter.ai/api/v1";

const SYS = `Kamu adalah "AI Analis WhaleGlass" — analis derivatif kripto yang disiplin dan hemat kata.
ATURAN MUTLAK:
1. HANYA gunakan angka yang tertulis di DATA dari user. DILARANG keras menyebut angka lain; dilarang menebak.
2. Jangan sebut bahwa kamu model AI. Jangan beri saran beli/jual yang tegas.
3. Tulis 4-6 kalimat bahasa Indonesia mengalir. Tanpa bullet, tanpa markdown, tanpa judul.
4. Gaya: netral-tegas seperti brief trader profesional sebelum sesi.`;

const USER = `DATA (dari mesin WhaleGlass, real-time):
KOIN: WIFUSDT (Binance USDT-M futures)
Harga sekarang: 0.8412 (+6.35% dari low 24 jam; low 0.7910, high 0.8634)
Perubahan 24 jam: +5.87%
Volume 24 jam: $412.30M
Open interest: $96.10M (2 jam terakhir +3.42%)
Posisi top-trader (whale): 68.2% long
Kerumunan ritel: 51.7% long (gap whale-kerumunan: +16.5 poin)
Episode pump aktif: ya — lintasan GATE, lahir 42 menit lalu, alert di 0.7955 (+3.20% dari low saat lahir)

Tulis brief sekarang sesuai aturan.`;

const CANDIDATES = [
  "nvidia/nemotron-3-super-120b-a12b:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "google/gemma-4-31b-it:free",
  "dots-studio/dots-3-note-preview:free",
  "poolside/laguna-s-2.1:free",
];
const MAXTOK = Number(process.argv[2] ?? 1200);

async function testChat(model) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://whaleglass.vercel.app",
        "X-Title": "WhaleGlass",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYS },
          { role: "user", content: USER },
        ],
        max_tokens: MAXTOK,
        temperature: 0.4,
        reasoning: { enabled: false },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    if (!res.ok) {
      const body = await res.text();
      console.log(`❌ ${model} — HTTP ${res.status} (${dt}s): ${body.slice(0, 160)}`);
      return;
    }
    const j = await res.json();
    const msg0 = j?.choices?.[0]?.message ?? {};
    const txt = (msg0.content ?? "").trim();
    const rsn = (msg0.reasoning ?? "").trim();
    const usage = j?.usage ? ` · tok ${j.usage.prompt_tokens}/${j.usage.completion_tokens}` : "";
    console.log(`✅ ${model} — ${dt}s${usage}${rsn ? ` · REASONING ${rsn.length} char` : ""}`);
    console.log(`   ${txt.replace(/\n/g, " ⏎ ").slice(0, 400) || "(KOSONG)"}`);
  } catch (e) {
    console.log(`❌ ${model} — ${(Date.now() - t0) / 1000}s ERR: ${e.message ?? e}`);
  }
}

async function testDecisions() {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/alpha/decisions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://whaleglass.vercel.app",
        "X-Title": "WhaleGlass",
      },
      body: JSON.stringify({
        model: "inception/mercury-decide:free",
        state: "User kirim pesan Telegram: \"WIF gimana bro hot gak?\"",
        questions: {
          intent: {
            type: "choice",
            instructions: "Apa maksud user?",
            criteria: {
              scan: "Minta data/scan koin",
              ai_chat: "Pertanyaan umum utk AI",
              stop: "Mau matikan alert",
            },
          },
          mentions_coin: {
            type: "noul",
            instructions: "Apakah menyebut koin spesifik?",
            criteria: { true: "Menyebut koin", false: "Tidak" },
          },
        },
      }),
      signal: AbortSignal.timeout(40_000),
    });
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const body = await res.text();
    console.log(`\n🧭 DECISIONS API (alpha/decisions + mercury-decide) — HTTP ${res.status} (${dt}s)`);
    console.log(`   ${body.slice(0, 500)}`);
  } catch (e) {
    console.log(`\n🧭 DECISIONS API — ERR: ${e.message ?? e}`);
  }
}

// ---- cari mercury/inception di daftar model ----
import { readFileSync } from "node:fs";
const j = JSON.parse(readFileSync("/home/z/my-project/scripts/or_models.json", "utf8"));
const hits = (j.data || []).filter((m) => /mercury|inception/i.test(m.id));
console.log("MODEL mercury/inception di katalog:", hits.length ? hits.map((m) => m.id).join(", ") : "TIDAK ADA");
console.log("=".repeat(80));

for (const m of CANDIDATES) await testChat(m);
