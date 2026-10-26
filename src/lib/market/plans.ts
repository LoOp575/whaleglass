/**
 * Definisi paket Pro — satu-satunya sumber kebenaran harga/durasi.
 * Aman diimpor klien (tanpa node:*). Override harga runtime via env
 * WG_PRICE_<PLAN_ID_UPPER> di-resolve server (pro.ts) dan dikirim ke klien
 * lewat /api/pro/me, jadi tampilan tidak pernah basi.
 *
 * Jangkar harga: PumpGlass Pro $50/bln ≈ $1,7/hari (pumpglass_pricing).
 * WhaleGlass mulai lebih murah untuk durasi pendek gaya "tanpa akun".
 */
export interface PlanDef {
  id: string;
  label: string;
  hours: number;
  usd: number; // 0 = gratis (trial)
  note: string;
  hot: boolean;
}

export const PLAN_DEFAULTS: PlanDef[] = [
  { id: "trial_1h", label: "1 JAM", hours: 1, usd: 0, note: "gratis, coba mekanismenya", hot: false },
  { id: "pro_1d", label: "1 HARI", hours: 24, usd: 2, note: "uji penuh seharian", hot: true },
  { id: "pro_3d", label: "3 HARI", hours: 72, usd: 5, note: "paling hemat per hari", hot: false },
];

export function planById(plans: PlanDef[], id: string | undefined | null): PlanDef {
  return plans.find((p) => p.id === id) ?? plans.find((p) => p.id === "pro_1d") ?? plans[0];
}
