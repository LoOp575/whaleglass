"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlanDef } from "@/lib/market/plans";

export interface PaymentState {
  mode: "sol" | "demo";
  configured: boolean;
  adminConfigured?: boolean;
  demoTools?: boolean;
  plans: PlanDef[];
}

export interface ProState {
  enabled: boolean;
  signed_in: boolean;
  pro: boolean;
  pro_until: number | null;
  plan: string | null;
  admin: boolean;
  payment: PaymentState | null;
  loading: boolean;
}

interface MeResponse {
  enabled?: boolean;
  signed_in?: boolean;
  pro?: boolean;
  pro_until?: number | null;
  plan?: string | null;
  admin?: boolean;
  payment?: PaymentState | null;
}

function applyMe(d: MeResponse): ProState {
  return {
    enabled: !!d.enabled,
    signed_in: !!d.signed_in,
    pro: !!d.pro,
    pro_until: d.pro_until ?? null,
    plan: d.plan ?? null,
    admin: !!d.admin,
    payment: d.payment ?? null,
    loading: false,
  };
}

/** Mirror of PumpGlass pg-account.js: render from cache, confirm with /pro/me. */
export function usePro() {
  const [state, setState] = useState<ProState>({
    enabled: true,
    signed_in: true,
    pro: false,
    pro_until: null,
    plan: null,
    admin: false,
    payment: null,
    loading: true,
  });

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/pro/me", { cache: "no-store" });
      const d = (await r.json()) as MeResponse;
      setState(applyMe(d));
    } catch {
      setState((s) => ({ ...s, loading: false }));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/pro/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: MeResponse) => {
        if (alive) setState(applyMe(d));
      })
      .catch(() => {
        if (alive) setState((s) => ({ ...s, loading: false }));
      });
    return () => {
      alive = false;
    };
  }, []);

  const activate = useCallback(
    async (plan: string) => {
      const r = await fetch("/api/pro/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const d = await r.json();
      await refresh();
      return d;
    },
    [refresh]
  );

  const reset = useCallback(async () => {
    await fetch("/api/pro/reset", { method: "POST" });
    await refresh();
  }, [refresh]);

  return { ...state, refresh, activate, reset };
}

/** pgTrack clone: funnel events to /api/track. */
export function track(e: string, m = "") {
  fetch("/api/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ e, m, p: "/" }),
  }).catch(() => {});
}
