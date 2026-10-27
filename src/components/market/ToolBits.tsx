"use client";

import type { ReactNode } from "react";

export function signedPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function pctText(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function ratioFromPct(pct: number): number | null {
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) return null;
  return pct / (100 - pct);
}

export function ToolHeader({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="text-[10px] tracking-[0.22em] text-[#96E75B]">{eyebrow}</div>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#F2F5F2]">{title}</h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#8A928A]">{description}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "neutral" | "up" | "down" | "warn";
}) {
  const color =
    tone === "up" ? "text-[#96E75B]" : tone === "down" ? "text-[#F2555A]" : tone === "warn" ? "text-[#E0A23A]" : "text-[#F2F5F2]";
  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-3">
      <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${color}`}>{value}</div>
      {sub !== undefined && <div className="mt-0.5 text-[10px] leading-relaxed text-[#7E887E]">{sub}</div>}
    </div>
  );
}

export function DataState({
  loading,
  error,
  empty,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  empty: string;
  onRetry: () => void;
}) {
  if (loading) {
    return <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-6 text-sm text-[#8A928A]">Memuat data Binance…</div>;
  }
  if (error) {
    return (
      <div className="rounded-lg border border-[#F2555A]/40 bg-[#F2555A]/5 p-6 text-sm text-[#F2555A]">
        Gagal memuat data.{" "}
        <button type="button" onClick={onRetry} className="underline underline-offset-4 text-[#96E75B]">
          Coba lagi
        </button>
      </div>
    );
  }
  return <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-6 text-sm text-[#8A928A]">{empty}</div>;
}

export function LongBar({ pct }: { pct: number }) {
  return (
    <div className="flex min-w-[104px] items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded bg-[#F2555A]/45">
        <div className="h-full bg-[#96E75B]" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
      <span className="w-11 text-right text-[11px] tabular-nums text-[#C9CEC6]">{pct.toFixed(1)}%</span>
    </div>
  );
}

export function DeltaPp({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="text-[#5A625A]">—</span>;
  return (
    <span className={value > 0 ? "text-[#96E75B]" : value < 0 ? "text-[#F2555A]" : "text-[#8A928A]"}>
      {value > 0 ? "▲ +" : value < 0 ? "▼ " : ""}
      {value.toFixed(1)} pp
    </span>
  );
}

export const inputCls =
  "rounded border border-[#2A302A] bg-[#0E110E] px-3 py-2 text-sm text-[#F2F5F2] placeholder:text-[#7E887E] outline-none focus:border-[#96E75B]/60";
export const panelCls = "rounded-lg border border-[#2A302A] bg-[#0E110E]";
export const thCls = "px-3 py-2.5 font-medium";
export const tdCls = "px-3 py-2.5";
