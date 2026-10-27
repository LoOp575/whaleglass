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
    <div className="relative overflow-hidden rounded-2xl border border-[#2A302A] bg-[#0B0D0B] p-5 sm:p-6">
      <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-[#96E75B]/10 blur-3xl" aria-hidden="true" />
      <div className="relative">
        <div className="text-[10px] font-semibold tracking-[0.22em] text-[#96E75B]">{eyebrow}</div>
        <div className="mt-3 flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-sans text-3xl font-black leading-tight tracking-tight text-[#F2F5F2] sm:text-4xl">{title}</h1>
            <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-[#9AA39A]">{description}</p>
          </div>
          {children && <div className="flex-none">{children}</div>}
        </div>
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
    <div className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-4">
      <div className="text-[9px] font-semibold tracking-[0.16em] text-[#7E887E]">{label}</div>
      <div className={`mt-1.5 break-words font-mono text-[21px] font-black leading-tight tabular-nums ${color}`}>{value}</div>
      {sub !== undefined && <div className="mt-1 font-sans text-[11px] leading-relaxed text-[#7E887E]">{sub}</div>}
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
    return (
      <div className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-6 font-sans text-sm text-[#8A928A]" role="status">
        <span className="wg-live-dot mr-2 inline-block h-2 w-2 rounded-full bg-[#96E75B]" aria-hidden="true" />
        Memuat data Binance…
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2xl border border-[#F2555A]/40 bg-[#F2555A]/5 p-6 font-sans text-sm text-[#F2555A]">
        Gagal memuat data.{" "}
        <button type="button" onClick={onRetry} className="underline underline-offset-4 text-[#96E75B]">
          Coba lagi
        </button>
      </div>
    );
  }
  return <div className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-6 font-sans text-sm text-[#8A928A]">{empty}</div>;
}

export function LongBar({ pct }: { pct: number }) {
  const safePct = Math.max(0, Math.min(100, pct));
  return (
    <div className="flex min-w-[118px] items-center gap-2" title={`${safePct.toFixed(1)}% long · ${(100 - safePct).toFixed(1)}% short`}>
      <div className="relative flex h-2 flex-1 overflow-hidden rounded-full bg-[#F2555A]">
        <div className="h-full bg-[#96E75B]" style={{ width: `${safePct}%` }} />
        <span className="absolute left-1/2 top-0 h-full w-px bg-[#070807]/80" aria-hidden="true" />
      </div>
      <span className="w-11 text-right font-mono text-[11px] tabular-nums text-[#C9CEC6]">{safePct.toFixed(1)}%</span>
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
  "rounded-lg border border-[#2A302A] bg-[#0E110E] px-3 py-2 font-mono text-sm text-[#F2F5F2] placeholder:text-[#7E887E] outline-none focus:border-[#96E75B]/60";
export const panelCls = "rounded-2xl border border-[#2A302A] bg-[#0E110E]";
export const thCls = "px-3 py-2.5 font-medium";
export const tdCls = "px-3 py-2.5";
