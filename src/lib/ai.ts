/**
 * Klien AI (LLM) WhaleGlass — OpenRouter (endpoint chat-completions
 * OpenAI-style). Pola lama dipertahankan: fetch langsung, env-driven,
 * silent boundary di route.
 *
 * Env produksi (Vercel):
 *   OPENROUTER_API_KEY  — Bearer key (prefix sk-or-v1-)
 *   LLM_BASE_URL        — default https://openrouter.ai/api/v1 (opsional)
 *   LLM_MODELS          — chain dipisah koma; kosong → DEFAULT_CHAIN
 *
 * Kenapa chain diputar (rotasi) tiap panggilan + alternasi model per attempt:
 * model free bisa kena 429 upstream sewaktu-waktu (sifat pool gratisan) —
 * model yang sehat dapat giliran cepat tanpa mubazir di model yang rusuh.
 * Retry HANYA untuk 429 / 5xx / error jaringan; error fatal (401/402/403/400)
 * langsung naik supaya route cepat fallback ke cache stale.
 *
 * Model reasoning dibungkam via reasoning:{enabled:false} (dihormati
 * OpenRouter utk Nemotron) — konten langsung, tanpa boros token mikir.
 * Batas akun free OpenRouter: 50 req/hari utk model :free (account-wide)
 * dan 20 req/menit per model — jangan spam.
 *
 * Env belum lengkap → aiConfigured() false → route menjawab
 * "ai-not-configured" dengan rapi (fitur tampil nonaktif, lainnya aman).
 */
const BASE = (process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
const KEY = process.env.OPENROUTER_API_KEY ?? "";

/** Urutan = prioritas. Diuji live 2025-10: sub-detik, brief ID rapi, angka akurat. */
const DEFAULT_CHAIN =
  "nvidia/nemotron-3-ultra-550b-a55b:free," +
  "nvidia/nemotron-3-super-120b-a12b:free," +
  "dots-studio/dots-3-note-preview:free";

function chainModels(): string[] {
  return (process.env.LLM_MODELS || DEFAULT_CHAIN)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Anggaran waktu total untuk SELURUH aiChat (termasuk semua retry) —
 *  boot + fetch data + ini harus tetap di bawah maxDuration=60. */
const DEADLINE_MS = 48_000;

export function aiConfigured(): boolean {
  return Boolean(BASE && KEY && chainModels().length);
}

/** Model utama — hanya label utk respons cache (bukan jaminan yang menjawab). */
export const AI_MODEL = chainModels()[0] ?? "";

export interface AiMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiResult {
  text: string;
  model: string; // model yang benar-benar menjawab
}

/** Status HTTP yang layak dicoba lagi dengan model berikutnya. */
function retryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Chat-completions dengan ketahanan 429 — chain rotasi model:
 * attempt ke-i memakai chain[(rot + i) % n], jeda 0/4/8/14/22/30 dtk,
 * dipotong deadline 48 dtk. `rot` naik tiap panggilan supaya beban &
 * kegagalan gak selalu menimpa model pertama.
 */
export async function aiChat(messages: AiMsg[], maxTokens = 700): Promise<AiResult> {
  if (!aiConfigured()) throw new Error("ai-not-configured");
  const chain = chainModels();
  const deadline = Date.now() + DEADLINE_MS;
  const delays = [0, 4_000, 8_000, 14_000, 22_000, 30_000];

  const g = globalThis as unknown as { __wg_llm_rot?: number };
  const rot = (g.__wg_llm_rot ?? Math.floor(Math.random() * chain.length)) % chain.length;
  g.__wg_llm_rot = (rot + 1) % chain.length;

  let lastErr: unknown = new Error("ai-unknown");
  for (let i = 0; i < delays.length; i++) {
    if (Date.now() >= deadline) break;
    const wait = Math.min(delays[i], Math.max(0, deadline - Date.now()));
    if (i > 0) {
      if (wait <= 0) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    if (Date.now() >= deadline) break;
    const model = chain[(rot + i) % chain.length];
    try {
      const text = await aiChatOnce(model, messages, maxTokens, deadline);
      return { text, model };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : "";
      // Fatal (bukan 429/5xx/jaringan) → jangan buang waktu, raise sekarang.
      if (!/^ai-(http-(429|5\d\d)|timeout|net|empty)/.test(msg)) throw e;
    }
  }
  throw lastErr;
}

async function aiChatOnce(
  model: string,
  messages: AiMsg[],
  maxTokens: number,
  deadline: number
): Promise<string> {
  const ctrl = new AbortController();
  const budget = Math.min(45_000, Math.max(1_000, deadline - Date.now()));
  const timer = setTimeout(() => ctrl.abort(), budget);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${KEY}`,
        "HTTP-Referer": "https://whaleglass.vercel.app",
        "X-Title": "WhaleGlass",
      },
      body: JSON.stringify({
        model,
        messages,
        reasoning: { enabled: false }, // bungkam model reasoning (hemat token & waktu)
        max_tokens: maxTokens,
        temperature: 0.4,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`ai-http-${res.status}: ${body.slice(0, 300)}`);
    }
    const j = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const txt = j?.choices?.[0]?.message?.content;
    if (typeof txt !== "string" || !txt.trim()) throw new Error("ai-empty");
    return txt.trim();
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      // timeout per-attempt → perlakukan spt masalah jaringan: coba model lain
      throw new Error("ai-timeout");
    }
    if (e instanceof Error && /fetch failed|network|ECONN|EAI_AGAIN/i.test(e.message)) {
      throw new Error("ai-net: " + e.message);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
