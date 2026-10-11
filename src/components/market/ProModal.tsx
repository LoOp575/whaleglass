"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { track } from "./usePro";

const PLANS = [
  { id: "trial_1h", label: "1 JAM", price: "GRATIS", note: "coba mekanismenya", hot: false },
  { id: "pro_1d", label: "1 HARI", price: "SIMULASI", note: "uji coba penuh", hot: true },
  { id: "pro_3d", label: "3 HARI", price: "SIMULASI", note: "paling lama", hot: false },
];

export default function ProModal({
  open,
  onOpenChange,
  onPaid,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPaid: () => void;
}) {
  const [plan, setPlan] = useState("pro_1d");
  const [busy, setBusy] = useState(false);

  const pay = async () => {
    setBusy(true);
    track("plan_select", plan);
    try {
      await fetch("/api/pro/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      onPaid();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[#0E110E] border-[#2A302A] text-[#F2F5F2] max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="text-[#96E75B]">⚡</span> WhaleGlass Pro
          </DialogTitle>
          <DialogDescription className="text-[#8A928A] text-sm">
            Mekanisme persis PumpGlass: tanpa akun, bayar → Pro terbuka otomatis di browser ini
            (cookie), tanpa auto-renewal. Di tahap uji coba, &quot;pembayaran&quot; disimulasikan —
            tidak ada USDT sungguhan.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-1">
          {PLANS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPlan(p.id)}
              className={`w-full flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                plan === p.id
                  ? "border-[#96E75B]/60 bg-[#96E75B]/10"
                  : "border-[#2A302A] hover:border-[#3A423A]"
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full border-2 flex-none ${
                  plan === p.id ? "border-[#96E75B] bg-[#96E75B]/40" : "border-[#4A5048]"
                }`}
              />
              <span className="font-mono font-bold text-sm text-[#F2F5F2]">{p.label}</span>
              <span className="ml-auto text-xs text-[#96E75B] font-semibold">{p.price}</span>
              <span className="text-[10px] text-[#6A726A]">{p.note}</span>
            </button>
          ))}
        </div>

        <div className="text-[11px] text-[#6A726A] space-y-1">
          <div>✓ Whale entries &amp; net position terbuka</div>
          <div>✓ Sinyal Pump Catcher real-time</div>
          <div>✓ Data whale berhenti di server untuk mode tamu — bukan sekadar disembunyikan</div>
        </div>

        <Button
          onClick={pay}
          disabled={busy}
          className="w-full h-11 bg-[#E2E5E0] text-[#070807] hover:bg-white font-bold font-mono tracking-wide"
        >
          {busy ? "MENGONFIRMASI TX…" : `BAYAR DENGAN USDT (SIMULASI) — ${plan.toUpperCase()}`}
        </Button>
        <p className="text-center text-[10px] text-[#5A625A]">
          Simulasi: TRON TX dikonfirmasi → Pro terbuka. Tidak ada transaksi nyata.
        </p>
      </DialogContent>
    </Dialog>
  );
}
