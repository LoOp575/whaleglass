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
 * - "sol": order SOL native — harga USD dikonversi ke lamports unik lalu
 *   diverifikasi via Solana RPC (order route + solana.ts)
 * - "demo": simulasi lokal (klik → langsung pro) — HANYA default di luar Vercel
 * Dipilih via WG_PAYMENT_MODE; tanpa itu: WG_SOL_ADDRESS terkonfigurasi → sol;
 * di Vercel (produksi) tanpa alamat → sol tapi order menjawab 503
 * (tidak ada Pro gratis diam-diam di produksi).
 *
 * Admin: pemilik situs TIDAK membayar. Set WG_ADMIN_CODE (min. 12 karakter)
 * di server, lalu masuk dari modal Pro → cookie plan "admin" diterbitkan
 * (default 365 hari, WG_ADMIN_DAYS). Kode tidak pernah dikirim ke klien
 * selain saat admin mengetiknya sendiri.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PLAN_DEFAULTS, type PlanDef } from "./plans";

export const PRO_COOKIE = "wg_pro";
export const TRIAL_COOKIE = "wg_trial";
export const ORDER_CLAIM_COOKIE = "wg_order_claim";
export const ADMIN_PLAN = "admin";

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

/** Opsi cookie server yang konsisten untuk semua entitlement/claim. */
export function secureCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || !!process.env.VERCEL,
    sameSite: "lax" as const,
    path: "/",
    maxAge: Math.max(0, Math.floor(maxAge)),
  };
}

function signPayload(payload: string): string | null {
  const secret = proSecret();
  if (!secret) return null;
  const mac = createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${mac}`;
}

function verifySignedPayload(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const secret = proSecret();
  if (!secret) return null;
  const cut = raw.lastIndexOf(".");
  if (cut <= 0) return null;
  const payload = raw.slice(0, cut);
  const given = Buffer.from(raw.slice(cut + 1));
  const expect = Buffer.from(
    createHmac("sha256", secret).update(payload).digest("hex")
  );
  if (given.length !== expect.length || !timingSafeEqual(given, expect)) return null;
  return payload;
}

function parseEpochPart(raw: string | undefined): number | null {
  if (!raw || !/^\d{1,12}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export interface TrialClaims {
  start: number;
  until: number;
}

/**
 * Penanda trial yang terpisah dari cookie Pro. Umurnya panjang dan tidak
 * terpengaruh reset Pro; endpoint aktivasi wajib menambatkan trial pada
 * `until` ini, bukan menghitung ulang dari waktu panggilan terakhir.
 */
export function signTrialCookie(start: number, until: number): string | null {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(until) || until <= start) {
    return null;
  }
  return signPayload(`trial.v1.${start}.${until}`);
}

export function verifyTrialCookie(raw: string | undefined | null): TrialClaims | null {
  const payload = verifySignedPayload(raw);
  if (!payload) return null;
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "trial" || parts[1] !== "v1") return null;
  const start = parseEpochPart(parts[2]);
  const until = parseEpochPart(parts[3]);
  if (start === null || until === null || until <= start) return null;
  return { start, until };
}

const ORDER_CLAIM_MAX = 5;
const ORDER_CLAIM_TTL_SEC = 7 * 24 * 3600;

function parseOrderClaimIds(raw: string | undefined | null, nowSec: number): string[] {
  const payload = verifySignedPayload(raw);
  if (!payload) return [];
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "order-claim" || parts[1] !== "v1") return [];
  const exp = parseEpochPart(parts[2]);
  if (exp === null || exp <= nowSec) return [];
  try {
    const decoded = JSON.parse(Buffer.from(parts[3], "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(decoded)) return [];
    return decoded.filter(
      (v): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(v)
    ).slice(-ORDER_CLAIM_MAX);
  } catch {
    return [];
  }
}

/**
 * Cookie kepemilikan order: hanya browser yang membuat order menerima cookie
 * bertanda tangan ini. Mengetahui orderId saja tidak lagi cukup untuk
 * menerbitkan cookie Pro. Maksimum lima order terakhir disimpan.
 */
export function addOrderClaimCookie(
  raw: string | undefined | null,
  orderId: string,
  nowSec = Math.floor(Date.now() / 1000)
): string | null {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(orderId)) return null;
  const ids = [...parseOrderClaimIds(raw, nowSec).filter((id) => id !== orderId), orderId]
    .slice(-ORDER_CLAIM_MAX);
  const encoded = Buffer.from(JSON.stringify(ids), "utf8").toString("base64url");
  return signPayload(`order-claim.v1.${nowSec + ORDER_CLAIM_TTL_SEC}.${encoded}`);
}

export function hasOrderClaim(
  raw: string | undefined | null,
  orderId: string,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  return parseOrderClaimIds(raw, nowSec).includes(orderId);
}

export const ORDER_CLAIM_MAX_AGE = ORDER_CLAIM_TTL_SEC;

// ---- Admin (pemilik situs: gratis, tanpa order) ----

function adminCode(): string | null {
  const c = envVal("WG_ADMIN_CODE");
  return c && c.length >= 12 ? c : null;
}

export function adminConfigured(): boolean {
  return adminCode() !== null;
}

/** Bandingkan kode admin tanpa membocorkan panjang/isi lewat timing. */
export function verifyAdminCode(input: unknown): boolean {
  const code = adminCode();
  if (!code || typeof input !== "string" || input.length === 0 || input.length > 256) {
    return false;
  }
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(code).digest();
  return timingSafeEqual(a, b);
}

/** Masa berlaku sesi admin (hari), default 365 — bisa diperbarui kapan saja. */
export function adminDurationDays(): number {
  const n = parseInt(envVal("WG_ADMIN_DAYS") ?? "", 10);
  if (!Number.isFinite(n)) return 365;
  return Math.min(3650, Math.max(1, n));
}

// ---- Pembayaran SOL ----

export type PaymentMode = "sol" | "demo";

/** Alamat Solana penerima pembayaran (base58, 32–44 karakter). */
export function solAddress(): string | null {
  const a = envVal("WG_SOL_ADDRESS");
  if (!a || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return null;
  return a;
}

export function paymentMode(): PaymentMode {
  const explicit = envVal("WG_PAYMENT_MODE")?.toLowerCase();
  if (explicit === "sol" || explicit === "demo") return explicit;
  if (solAddress()) return "sol";
  // Produksi (Vercel) tanpa alamat terkonfigurasi: tetap mode sol supaya
  // order menjawab 503 — BUKAN jatuh ke demo yang memberi Pro gratis.
  if (process.env.VERCEL) return "sol";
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

/**
 * Alat demo yang dapat mengubah feed publik (alert contoh) hanya boleh hidup
 * pada deployment demo non-Vercel. Menyembunyikan tombol di UI tidak cukup:
 * endpoint server harus mengambil keputusan yang sama.
 */
export function demoToolsAllowed(): boolean {
  return paymentMode() === "demo" && !process.env.VERCEL;
}

// ---- Cron eksternal ----

function cronSecret(): string | null {
  const secret = envVal("WG_CRON_SECRET");
  return secret && secret.length >= 16 ? secret : null;
}

export function cronSecretConfigured(): boolean {
  return cronSecret() !== null;
}

/**
 * Bila WG_CRON_SECRET belum dipasang, perilaku lama dipertahankan agar
 * deployment yang ada tidak mendadak berhenti. Begitu secret dipasang di
 * server, hanya pemanggil dengan header yang benar yang dapat memicu cron.
 */
export function verifyCronSecret(input: string | null | undefined): boolean {
  const secret = cronSecret();
  if (!secret) return true;
  if (!input || input.length === 0 || input.length > 256) return false;
  const candidate = input.startsWith("Bearer ") ? input.slice(7) : input;
  const a = createHash("sha256").update(candidate).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

/** Info pembayaran untuk klien (via /api/pro/me). */
export function paymentInfo() {
  const mode = paymentMode();
  return {
    mode,
    configured: !!proSecret() && (mode === "demo" || !!solAddress()),
    adminConfigured: adminConfigured(),
    demoTools: demoToolsAllowed(),
    plans: resolvePlans(),
  };
}
