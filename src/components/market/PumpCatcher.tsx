"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { fmtPrice, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";

interface PumpRow {
  symbol: string;
  risePct: number;
  price: number;
  low24: number;
  high24: number;
  ts: number;
  fresh: boolean;
  ageMin: number;
}

export default function PumpCatcher({
  onOpen,
  onUnlockPro,
}: {
  onOpen: (sym: string) => void;
  onUnlockPro: () => void;
}) {
  const [rows, setRows] = useState<PumpRow[]>([]);
  const [meta, setMeta] = useState<{ threshold: number; scanned: number; watchlist: number } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/pump", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
      } catch { /* ignore */ }
    };
    track("pricing_view", "pump-catcher");
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <p className="text-sm text-[#C9CEC6] leading-relaxed">
          Scanner memantau setiap token USDT perpetual dan menandai momen harga naik{" "}
          <b className="text-[#96E75B]">≥ {meta?.threshold ?? 3}% dari low 24 jam berjalan</b> — definisi
          &quot;pump awal&quot; yang sama dengan Pump Catcher. Sinyal <b>baru (&lt;24 jam)</b> diberi badge PRO:
          di sistem aslinya, sinyal real-time berbayar, sinyal lama gratis.
        </p>
        <div className="mt-2 text-[11px] text-[#6A726A]">
          Watchlist {meta?.watchlist ?? "…"} token · {meta?.scanned ?? 0} sudah terscan · auto-refresh 20 dtk
        </div>
      </div>

      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] overflow-hidden">
        <div className="max-h-[480px] overflow-y-auto wg-scroll">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="py-2.5 px-3 font-medium">TOKEN</th>
                <th className="py-2.5 px-3 font-medium text-right">RISE DARI LOW</th>
                <th className="py-2.5 px-3 font-medium text-right">HARGA</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">LOW 24J</th>
                <th className="py-2.5 px-3 font-medium text-right">TERTANGKAP</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#8A928A] text-sm">
                    Belum ada pump tertangkap. Scanner baru menyala — pantau terus.
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr
                  key={r.symbol + r.ts}
                  onClick={() => {
                    if (r.fresh) {
                      track("unlock_click", "pc-row@pump-catcher");
                      onUnlockPro();
                    } else {
                      onOpen(r.symbol);
                    }
                  }}
                  className="border-t border-[#1A1E1A] hover:bg-[#141814] cursor-pointer transition-colors"
                >
                  <td className="py-2.5 px-3 font-semibold font-mono text-[#F2F5F2]">
                    {r.symbol}
                    {r.fresh && (
                      <Badge className="ml-2 bg-[#96E75B] text-[#070807] hover:bg-[#96E75B] font-bold text-[10px]">
                        PRO · BARU
                      </Badge>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#96E75B] font-semibold">
                    +{r.risePct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6]">{fmtPrice(r.price)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#8A928A] hidden md:table-cell">
                    {fmtPrice(r.low24)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#6A726A]">
                    {r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
