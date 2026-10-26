/**
 * Pro entitlement (server-only): cookie wg_pro BERTANDA TANGAN HMAC.
 *
 * Dulu cookie = timestamp polos → siapa pun bisa menempa `wg_pro=9999999999`
 * dan jadi Pro selamanya. Sekarang formatnya `v1.<until>.<plan>.<hmac>` dan
 * semua gate (pro/me, api/token, ai/brief) memverifikasi tanda tangannya.
 * Cookie lama (polos) otomatis tidak sah lagi.
 *
 * Secret: WG_PRO_SECRET (disarankan), fallback TURSO_AUTH_TOKEN (sudah ada
 * sebagai secret server di produksi), di luar produksi fallback dev.
 * Produksi tanpa keduanya = fail-closed (tidak bisa grant, tidak ada yang pro).
 *
 * Mode pembayaran:
 * - "usdt": order USDT-TRC20 jumlah unik + verifikasi TronGrid (order route)
 * - "demo": simulasi lama (klik → langsung pro) — HANYA default di luar Vercel
 * Dipilih via WG_PAYMENT_MODE; tanpa itu: alamat TRC20 terkonfigurasi → usdt;
 * di Vercel (produksi) tanpa alamat → usdt tapi order menjawab 503
 * (tidak ada Pro gratis diam-diam di produksi).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { PLAN_DEFAULTS, type PlanDef } from "./plans";

export const PRO_COOKIE = "wg_pro";

function envVal(name: string): string | undefined {
  const v = process.env[name];
  if (v && v.trim() !== "" && !v.includes("[SENSITIVE]")) return v.trim();
  const b = process.env[`${name}_B64`];
  if (b) {
    try {
      const dec = Buffer.from(b.trim(), "base64").toString("utf8").trim();
      if (dec) return dec;
    } catch {
      /* bukan base64 valid */
    }
  }
  return undefined;
}

export function proSecret(): string | null {
  const s = envVal("WG_PRO_SECRET") || envVal("TURSO_AUTH_TOKEN");
  if (s) return s;
  if (process.env.NODE_ENV !== "production") return "wg-dev-secret-ganti-di-produksi";
  return null;
}

export function signProCookie(until: number, plan: string): string | null {
  const secret = proSecret();
  if (!secret) return null;
  const payload = `v1.${until}.${plan}`;
  const mac = createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${mac}`;
}

export interface ProClaims {
  until: number;
  plan: string;
}

/** Verifikasi cookie wg_pro. Null = tidak sah / kedaluwarsa / format lama. */
export function verifyProCookie(raw: string | undefined | null, nowSec = Math.floor(Date.now() / 1000)): ProClaims | null {
  if (!raw) return null;
  const secret = proSecret();
  if (!secret) return null;
  const parts = raw.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const until = parseInt(parts[1], 10);
  const plan = parts[2];
  if (!Number.isFinite(until) || !plan) return null;
  const expect = createHmac("sha256", secret).update(`v1.${until}.${plan}`).digest("hex");
  const a = Buffer.from(parts[3]);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (until <= nowSec) return null;
  return { until, plan };
}

export type PaymentMode = "usdt" | "demo";

export function trc20Address(): string | null {
  const a = envVal("WG_TRC20_ADDRESS");
  if (!a || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return null;
  return a;
}

export function paymentMode(): PaymentMode {
  const explicit = envVal("WG_PAYMENT_MODE");
  if (explicit === "usdt" || explicit === "demo") return explicit;
  if (trc20Address()) return "usdt";
  // Produksi (Vercel) tanpa alamat terkonfigurasi: tetap mode usdt supaya
  // order menjawab 503 — BUKAN jatuh ke demo yang memberi Pro gratis.
  if (process.env.VERCEL) return "usdt";
  return "demo";
}

/** Harga efektif dengan override env WG_PRICE_<PLAN_ID> (mis. WG_PRICE_PRO_1D=3). */
export function resolvePlans(): PlanDef[] {
  return PLAN_DEFAULTS.map((p) => {
    const raw = envVal(`WG_PRICE_${p.id.toUpperCase()}`);
    if (!raw) return p;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n >= 0 ? { ...p, usd: n } : p;
  });
}

/** Info pembayaran untuk klien (via /api/pro/me). */
export function paymentInfo() {
  const mode = paymentMode();
  return {
    mode,
    configured: mode === "demo" || !!trc20Address(),
    plans: resolvePlans(),
  };
}
