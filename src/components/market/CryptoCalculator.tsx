"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtPrice, fmtUsd } from "@/lib/market/format";
import { calculateLiquidationPrice, calculatePnlRoe, calculatePositionSize, type PositionSide } from "@/lib/market/tools";
import { inputCls, panelCls, signedPct, StatCard, ToolHeader } from "./ToolBits";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

function NumField({
  label,
  value,
  onChange,
  step = "any",
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] tracking-[0.12em] text-[#8A928A]">{label}</span>
      <input type="number" inputMode="decimal" step={step} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} w-full`} />
      {hint && <span className="mt-1 block text-[10px] text-[#5A625A]">{hint}</span>}
    </label>
  );
}

function n(value: string): number {
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function CryptoCalculator({ onOpen }: { onOpen: (sym: string) => void }) {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [side, setSide] = useState<PositionSide>("long");
  const [entry, setEntry] = useState("65000");
  const [leverage, setLeverage] = useState("10");
  const [margin, setMargin] = useState("100");
  const [exit, setExit] = useState("68000");
  const [feePct, setFeePct] = useState("0.05");
  const [mmrPct, setMmrPct] = useState("0.5");
  const [maintAmount, setMaintAmount] = useState("0");
  const [balance, setBalance] = useState("1000");
  const [riskPct, setRiskPct] = useState("1");
  const [stop, setStop] = useState("63000");
  const [takeProfit, setTakeProfit] = useState("70000");
  const [priceMsg, setPriceMsg] = useState("");

  const entryPrice = n(entry);
  const lev = n(leverage);
  const marginUsdt = n(margin);
  const liq = useMemo(() => calculateLiquidationPrice({
    side,
    entryPrice,
    leverage: lev,
    marginUsdt,
    maintenanceMarginRate: n(mmrPct) / 100,
    maintenanceAmountUsdt: n(maintAmount),
  }), [side, entryPrice, lev, marginUsdt, mmrPct, maintAmount]);
  const pnl = useMemo(() => calculatePnlRoe({
    side,
    entryPrice,
    exitPrice: n(exit),
    leverage: lev,
    marginUsdt,
    feeRatePerSide: n(feePct) / 100,
  }), [side, entryPrice, exit, lev, marginUsdt, feePct]);
  const size = useMemo(() => calculatePositionSize({
    side,
    accountBalanceUsdt: n(balance),
    riskPct: n(riskPct),
    entryPrice,
    stopLossPrice: n(stop),
    leverage: lev,
    takeProfitPrice: n(takeProfit) || null,
  }), [side, balance, riskPct, entryPrice, stop, lev, takeProfit]);

  useEffect(() => {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z0-9]{5,24}$/.test(clean)) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/ticker?symbol=${encodeURIComponent(clean)}`, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        if (!cancelled && d.price > 0) {
          setEntry(String(d.price));
          setExit(String(d.price * (side === "long" ? 1.03 : 0.97)));
          setStop(String(d.price * (side === "long" ? 0.98 : 1.02)));
          setTakeProfit(String(d.price * (side === "long" ? 1.06 : 0.94)));
          setPriceMsg(`Harga live ${clean}: ${fmtPrice(d.price)}`);
        }
      } catch {
        if (!cancelled) setPriceMsg("Harga live tidak tersedia; isi manual.");
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Side changes should not refetch and overwrite a user's manual plan.
  }, [symbol]);

  const chartSymbol = normalizeBinanceSymbol(symbol);
  const stopWrongSide = entryPrice > 0 && n(stop) > 0 && ((side === "long" && n(stop) >= entryPrice) || (side === "short" && n(stop) <= entryPrice));
  const quantityText = liq.quantityBase > 0 ? liq.quantityBase.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—";

  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="FUTURES · RISK TOOLS"
        title="Crypto Futures Calculator"
        description="Tiga kalkulator dalam satu set input: estimasi harga likuidasi, PnL/ROE setelah fee, dan ukuran posisi dari risiko akun. Harga likuidasi persis Binance bergantung tier notional dan posisi cross lain."
      />

      <section className={`${panelCls} p-4`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <label className="block">
            <span className="mb-1 block text-[10px] tracking-[0.12em] text-[#8A928A]">SIMBOL</span>
            <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} className={`${inputCls} w-full`} aria-label="Simbol kalkulator" />
          </label>
          <div>
            <span className="mb-1 block text-[10px] tracking-[0.12em] text-[#8A928A]">ARAH</span>
            <div className="flex rounded border border-[#2A302A] p-1">
              {(["long", "short"] as PositionSide[]).map((s) => (
                <button key={s} type="button" onClick={() => setSide(s)} aria-pressed={side === s} className={`flex-1 rounded px-3 py-1.5 text-xs font-bold ${side === s ? s === "long" ? "bg-[#96E75B] text-[#070807]" : "bg-[#F2555A] text-white" : "text-[#8A928A]"}`}>{s.toUpperCase()}</button>
              ))}
            </div>
          </div>
          <NumField label="ENTRY PRICE (USDT)" value={entry} onChange={setEntry} />
          <div>
            <NumField label="LEVERAGE" value={leverage} onChange={setLeverage} step="1" />
            <input aria-label="Geser leverage" type="range" min={1} max={125} step={1} value={Math.max(1, Math.min(125, lev || 1))} onChange={(e) => setLeverage(e.target.value)} className="mt-2 w-full accent-[#96E75B]" />
          </div>
          <NumField label="MARGIN (USDT)" value={margin} onChange={setMargin} hint="Isolated; untuk cross gunakan saldo yang benar-benar tersedia." />
          <NumField label="MAINTENANCE MARGIN RATE %" value={mmrPct} onChange={setMmrPct} hint="Default ilustrasi 0,5%; tier Binance berbeda-beda." />
          <NumField label="MAINTENANCE AMOUNT" value={maintAmount} onChange={setMaintAmount} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[#7E887E]">
          <span>{priceMsg || "Masukkan simbol untuk mengambil harga live."}</span>
          {chartSymbol && (
            <button type="button" onClick={() => onOpen(chartSymbol)} className="text-[#96E75B] underline underline-offset-4">Buka chart {chartSymbol}</button>
          )}
        </div>
      </section>

      <section className="grid gap-3 lg:grid-cols-3">
        <div className={`${panelCls} p-4`}>
          <h2 className="text-sm font-semibold">1 · Harga likuidasi</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <StatCard label="ESTIMASI LIKUIDASI" value={liq.liquidationPrice ? fmtPrice(liq.liquidationPrice) : "—"} sub={liq.distancePct !== null ? `${liq.distancePct.toFixed(2)}% dari entry` : "input belum valid"} tone="warn" />
            <StatCard label="NOTIONAL" value={liq.notionalUsdt ? fmtUsd(liq.notionalUsdt) : "—"} sub={`${quantityText} base`} />
          </div>
          {entryPrice > 0 && liq.liquidationPrice && (
            <div className="mt-4">
              <div className="flex justify-between text-[10px] text-[#7E887E]"><span>Likuidasi</span><span>Entry</span></div>
              <div className="relative mt-1 h-2 rounded bg-gradient-to-r from-[#F2555A] via-[#E0A23A] to-[#96E75B]">
                <span className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-white" style={{ left: side === "long" ? "88%" : "12%" }} />
              </div>
            </div>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">Rumus satu posisi: MMR dan maintenance amount mengikuti tier Binance. Funding, fee, realized PnL, dan margin terpakai posisi lain dapat menggeser harga aktual.</p>
        </div>

        <div className={`${panelCls} p-4`}>
          <h2 className="text-sm font-semibold">2 · PnL & ROE</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <NumField label="EXIT PRICE" value={exit} onChange={setExit} />
            <NumField label="FEE PER ORDER %" value={feePct} onChange={setFeePct} hint="0,05% dipakai untuk entry dan exit." />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <StatCard label="PNL BERSIH" value={fmtUsd(pnl.netPnlUsdt)} sub={`gross ${fmtUsd(pnl.grossPnlUsdt)} · fee ${fmtUsd(pnl.feesUsdt)}`} tone={pnl.netPnlUsdt >= 0 ? "up" : "down"} />
            <StatCard label="ROE" value={signedPct(pnl.roePct, 2)} sub="terhadap margin" tone={pnl.roePct >= 0 ? "up" : "down"} />
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">PnL linear USDT-M sebelum funding dan slippage. ROE tinggi pada leverage tinggi juga berarti kerugian dipercepat dengan faktor yang sama.</p>
        </div>

        <div className={`${panelCls} p-4`}>
          <h2 className="text-sm font-semibold">3 · Ukuran posisi dari risiko</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <NumField label="SALDO AKUN" value={balance} onChange={setBalance} />
            <NumField label="RISIKO %" value={riskPct} onChange={setRiskPct} />
            <NumField label="STOP LOSS" value={stop} onChange={setStop} />
            <NumField label="TAKE PROFIT" value={takeProfit} onChange={setTakeProfit} />
          </div>
          {stopWrongSide && <p className="mt-2 text-[11px] text-[#F2555A]">Stop berada di sisi yang salah untuk posisi {side}; ukuran tidak ditampilkan sebagai rencana valid.</p>}
          <div className="mt-3 grid grid-cols-2 gap-3">
            <StatCard label="NOTIONAL" value={!stopWrongSide && size.notionalUsdt ? fmtUsd(size.notionalUsdt) : "—"} sub={!stopWrongSide ? `risiko ${fmtUsd(size.riskAmountUsdt)} · jarak stop ${size.stopDistancePct.toFixed(2)}%` : ""} />
            <StatCard label="MARGIN" value={!stopWrongSide && size.marginUsdt ? fmtUsd(size.marginUsdt) : "—"} sub={!stopWrongSide && size.takeProfitPnlUsdt !== null ? `TP ${fmtUsd(size.takeProfitPnlUsdt)} · R:R ${size.rewardRisk?.toFixed(2) ?? "—"}` : ""} />
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">Rumus: risiko USDT ÷ jarak stop. Hasil belum memasukkan fee, funding, slippage, atau kemungkinan stop terlampaui saat gap.</p>
        </div>
      </section>
    </div>
  );
}
