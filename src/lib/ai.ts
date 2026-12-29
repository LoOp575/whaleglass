/**
 * WhaleGlass AI provider chain:
 * 1) OpenRouter (primary, model rotation)
 * 2) Xiaomi MiMo Flash (fallback)
 *
 * One shared deadline keeps both providers inside the route's Vercel
 * maxDuration=60s. No provider failure can break the caller's stale-cache path.
 */
const OPENROUTER_BASE = (process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY ?? "";
const MIMO_BASE = (process.env.MIMO_BASE_URL || "https://api.xiaomimimo.com/v1").replace(/\/+$/, "");
const MIMO_KEY = process.env.MIMO_API_KEY ?? "";
const MIMO_MODEL = process.env.MIMO_MODEL || "mimo-v2.6-flash";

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

const TOTAL_DEADLINE_MS = 42_000;
const OPENROUTER_PHASE_MS = 25_000;

export function aiConfigured(): boolean {
  return Boolean((OPENROUTER_KEY && chainModels().length) || MIMO_KEY);
}

/** Default/primary model label; actual responding model is returned per request. */
export const AI_MODEL = OPENROUTER_KEY
  ? (chainModels()[0] ?? "")
  : (MIMO_KEY ? MIMO_MODEL : "");

export interface AiMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiResult {
  text: string;
  model: string;
  provider: "openrouter" | "mimo";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * OpenRouter is always attempted first when configured. If all bounded
 * attempts fail, MiMo is tried with the remaining shared time budget.
 */
export async function aiChat(messages: AiMsg[], maxTokens = 700): Promise<AiResult> {
  if (!aiConfigured()) throw new Error("ai-not-configured");

  const deadline = Date.now() + TOTAL_DEADLINE_MS;
  let primaryError: unknown = new Error("openrouter-not-configured");

  if (OPENROUTER_KEY && chainModels().length) {
    const chain = chainModels();
    const g = globalThis as unknown as { __wg_llm_rot?: number };
    const rot = (g.__wg_llm_rot ?? Math.floor(Math.random() * chain.length)) % chain.length;
    g.__wg_llm_rot = (rot + 1) % chain.length;
    const phaseDeadline = Math.min(deadline, Date.now() + OPENROUTER_PHASE_MS);
    const delays = [0, 1_200, 2_400];

    for (let i = 0; i < delays.length; i++) {
      const wait = delays[i];
      if (i > 0) {
        if (Date.now() + wait >= phaseDeadline) break;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      const remaining = phaseDeadline - Date.now();
      if (remaining < 1_000) break;

      const model = chain[(rot + i) % chain.length];
      try {
        const text = await requestChat({
          url: `${OPENROUTER_BASE}/chat/completions`,
          headers: {
            Authorization: `Bearer ${OPENROUTER_KEY}`,
            "HTTP-Referer": "https://whaleglass.vercel.app",
            "X-Title": "WhaleGlass",
          },
          body: {
            model,
            messages,
            reasoning: { enabled: false },
            max_tokens: maxTokens,
            temperature: 0.4,
          },
          timeoutMs: Math.min(7_000, remaining),
        });
        return { text, model, provider: "openrouter" };
      } catch (error) {
        primaryError = error;
      }
    }
  }

  if (MIMO_KEY && Date.now() < deadline - 500) {
    try {
      const text = await requestChat({
        url: `${MIMO_BASE}/chat/completions`,
        headers: { "api-key": MIMO_KEY },
        body: {
          model: MIMO_MODEL,
          messages,
          thinking: { type: "disabled" },
          max_completion_tokens: maxTokens,
          temperature: 0.4,
        },
        timeoutMs: Math.min(14_000, deadline - Date.now()),
      });
      return { text, model: MIMO_MODEL, provider: "mimo" };
    } catch (fallbackError) {
      throw new Error(
        `ai-providers-failed: openrouter=${errorMessage(primaryError).slice(0, 180)}; mimo=${errorMessage(fallbackError).slice(0, 180)}`
      );
    }
  }

  throw primaryError instanceof Error ? primaryError : new Error(errorMessage(primaryError));
}

async function requestChat(args: {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  timeoutMs: number;
}): Promise<string> {
  const controller = new AbortController();
  const timeoutMs = Math.max(500, args.timeoutMs);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(args.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...args.headers,
      },
      body: JSON.stringify(args.body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`ai-http-${response.status}: ${body.slice(0, 240)}`);
    }

    const payload = (await response.json()) as {
      model?: string;
      choices?: { message?: { content?: string | null } }[];
    };
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("ai-empty-response");
    }
    return content.trim();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("ai-timeout");
    }
    if (error instanceof Error && /fetch failed|network|ECONN|EAI_AGAIN/i.test(error.message)) {
      throw new Error(`ai-network: ${error.message}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
