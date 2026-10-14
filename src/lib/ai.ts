/**
 * Klien AI (LLM) WhaleGlass — fetch langsung ke endpoint chat-completions
 * OpenAI-style (pola telegram.ts: env-driven, silent boundary di route).
 *
 * Env produksi (Vercel):
 *   ZAI_BASE_URL — mis. https://host.tld/v1  (tanpa trailing slash)
 *   ZAI_API_KEY  — Bearer key
 *   ZAI_MODEL    — default z-ai/glm-4.6v-flash-free
 * Env belum lengkap → aiConfigured() false → route menjawab "ai-not-configured"
 * dengan rapi (fitur tampil nonaktif, aplikasi lain tak terpengaruh).
 */
const BASE = (process.env.ZAI_BASE_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.ZAI_API_KEY ?? "";
const MODEL = process.env.ZAI_MODEL || "z-ai/glm-4.6v-flash-free";

export function aiConfigured(): boolean {
  return Boolean(BASE && KEY);
}

export const AI_MODEL = MODEL;

export interface AiMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Satu panggilan chat-completions. Timeout 45 dtk; throw bila gagal —
 * pemanggil (route) yang memutuskan bentuk error-nya ke user.
 */
export async function aiChat(messages: AiMsg[], maxTokens = 700): Promise<string> {
  if (!aiConfigured()) throw new Error("ai-not-configured");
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
        model: MODEL,
        messages,
        thinking: { type: "disabled" },
        max_tokens: maxTokens,
        temperature: 0.4,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`ai-http-${res.status}`);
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
