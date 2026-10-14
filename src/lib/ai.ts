/**
 * Klien AI (LLM) WhaleGlass — fetch langsung ke endpoint chat-completions
 * OpenAI-style (pola telegram.ts: env-driven, silent boundary di route).
 *
 * Env produksi (Vercel):
 *   ZAI_BASE_URL        — https://zenmux.ai/api/v1 (tanpa trailing slash)
 *   ZAI_API_KEY         — Bearer key (ZenMux, prefix sk-ai-v1-)
 *   ZAI_MODEL           — primary, default z-ai/glm-4.6v-flash-free
 *   ZAI_MODEL_FALLBACK  — opsional; diajak gantian tiap attempt (chain)
 *
 * Model free ZenMux sering 429 "akses terlalu ramai" (bertahan > 1 menit).
 * Karena itu: ALTERNASI model per attempt (primary ↔ fallback) — model yang
 * tidak kepanasan dapat giliran cepat, tanpa menghabiskan waktu di model
 * yang rusuh. Error selain 429 langsung naik. Deadline global 55 dtk menjaga
 * total di bawah maxDuration=60 function serverless.
 *
 * Model reasoning (mis. glm-4.7-flash-free) dibungkam via thinking.disabled
 * — dihormati ZenMux (reasoning_tokens: 0, jawab langsung).
 * Env belum lengkap → aiConfigured() false → route menjawab "ai-not-configured"
 * dengan rapi (fitur tampil nonaktif, aplikasi lain tak terpengaruh).
 */
const BASE = (process.env.ZAI_BASE_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.ZAI_API_KEY ?? "";
const MODEL = process.env.ZAI_MODEL || "z-ai/glm-4.6v-flash-free";
const MODEL_FALLBACK = (process.env.ZAI_MODEL_FALLBACK ?? "").trim();

/** Anggaran waktu total untuk SELURUH aiChat (termasuk semua retry) —
 *  boot + fetch data + ini harus tetap di bawah maxDuration=60. */
const DEADLINE_MS = 48_000;

export function aiConfigured(): boolean {
  return Boolean(BASE && KEY);
}

export const AI_MODEL = MODEL;

export interface AiMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiResult {
  text: string;
  model: string; // model yang benar-benar menjawab
}

/**
 * Chat-completions dengan ketahanan 429 — chain alternasi model:
 * primary → fallback → primary → fallback → primary → fallback,
 * jeda antar attempt 0/4/8/14/22/30 dtk, dipotong deadline 55 dtk.
 */
export async function aiChat(messages: AiMsg[], maxTokens = 700): Promise<AiResult> {
  if (!aiConfigured()) throw new Error("ai-not-configured");
  const deadline = Date.now() + DEADLINE_MS;

  const chain: { model: string; delay: number }[] = [];
  const delays = [0, 4_000, 8_000, 14_000, 22_000, 30_000];
  for (let i = 0; i < delays.length; i++) {
    // ganjil → fallback (bila ada); genap → primary
    const m = i % 2 === 1 && MODEL_FALLBACK ? MODEL_FALLBACK : MODEL;
    // hindari dua attempt beruntun dengan model sama saat fallback kosong
    if (chain.length && chain[chain.length - 1].model === m && i % 2 === 1) continue;
    chain.push({ model: m, delay: delays[i] });
  }

  let lastErr: unknown = new Error("ai-unknown");
  for (const step of chain) {
    if (Date.now() >= deadline) break;
    if (step.delay > 0) {
      const wait = Math.min(step.delay, Math.max(0, deadline - Date.now()));
      if (wait <= 0) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    if (Date.now() >= deadline) break;
    try {
      const text = await aiChatOnce(step.model, messages, maxTokens);
      return { text, model: step.model };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : "";
      if (!msg.startsWith("ai-http-429")) throw e; // selain 429: jangan diulang
    }
  }
  throw lastErr;
}

async function aiChatOnce(
  model: string,
  messages: AiMsg[],
  maxTokens: number
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${KEY}`,
      },
      body: JSON.stringify({
        model,
        messages,
        thinking: { type: "disabled" },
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
  } finally {
    clearTimeout(timer);
  }
}
