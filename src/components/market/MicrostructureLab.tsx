"use client";

import { useState } from "react";

type LabTab = "overview" | "data" | "formulas" | "rules" | "experiments" | "execution";

const nav: { id: LabTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "data", label: "Data Integrity" },
  { id: "formulas", label: "Formula Lab" },
  { id: "rules", label: "Entry Rules" },
  { id: "experiments", label: "Experiments" },
  { id: "execution", label: "Execution Replay" },
];

const panel = "rounded-xl border border-[#283028] bg-[#0E110E]";
const muted = "text-[#8A928A]";

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className={panel + " p-4"}>
      <div className={"text-[10px] font-semibold tracking-[0.16em] " + muted}>{label}</div>
      <div className="mt-2 text-xl font-black text-[#F2F5F2]">{value}</div>
      <div className={"mt-1 text-xs " + muted}>{note}</div>
    </div>
  );
}

export default function MicrostructureLab() {
  const [tab, setTab] = useState<LabTab>("overview");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [windowSec, setWindowSec] = useState("60");
  const [horizon, setHorizon] = useState("5");

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[10px] font-bold tracking-[0.2em] text-[#96E75B]">WHALEGLASS / RESEARCH SYSTEM</div>
          <h1 className="mt-2 text-2xl font-black tracking-tight text-[#F2F5F2] sm:text-3xl">Microstructure Lab</h1>
          <p className={"mt-2 max-w-3xl text-sm leading-6 " + muted}>
            Laboratorium independen untuk meneliti tekanan order book, estimasi harga mikro, dan peluang directional lima menit.
            Tidak mengirim order dan tidak mengubah sinyal Scanner utama.
          </p>
        </div>
        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[10px] font-bold tracking-wide text-amber-300">
          RESEARCH ONLY · COLLECTOR BELUM AKTIF
        </span>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[#283028] pb-2" role="tablist" aria-label="Microstructure Lab sections">
        {nav.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={"whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition " +
              (tab === item.id ? "bg-[#96E75B]/15 text-[#96E75B]" : "text-[#8A928A] hover:bg-[#151A15] hover:text-white")}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="DATA FEED" value="NOT CONNECTED" note="Belum ada depth stream kontinu" />
            <Metric label="ORDER BOOK" value="SNAPSHOT ONLY" note="REST depth tersedia, bukan event stream" />
            <Metric label="OFI REPLAY" value="CODE ADDED" note="Replay + builder label 5m tersedia, belum dijalankan" />
            <Metric label="PREDICTION" value="NO SIGNAL" note="Belum ada prediksi atau backtest" />
          </div>
          <div className={panel + " p-5"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-[#F2F5F2]">Konfigurasi eksperimen</h2>
                <p className={"mt-1 text-xs " + muted}>Konfigurasi awal penelitian. Belum mengubah sumber data atau menjalankan sinyal.</p>
              </div>
              <span className="rounded-md border border-[#384338] px-2 py-1 text-[10px] text-[#96E75B]">DRAFT v0.1</span>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <label className="space-y-1.5 text-xs text-[#AEB6AE]">Simbol
                <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="w-full rounded-lg border border-[#303830] bg-[#080B08] px-3 py-2.5 text-sm text-white">
                  <option>BTCUSDT</option><option>ETHUSDT</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs text-[#AEB6AE]">Jendela fitur
                <select value={windowSec} onChange={(e) => setWindowSec(e.target.value)} className="w-full rounded-lg border border-[#303830] bg-[#080B08] px-3 py-2.5 text-sm text-white">
                  <option value="30">30 detik</option><option value="60">60 detik</option><option value="120">120 detik</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs text-[#AEB6AE]">Horizon prediksi
                <select value={horizon} onChange={(e) => setHorizon(e.target.value)} className="w-full rounded-lg border border-[#303830] bg-[#080B08] px-3 py-2.5 text-sm text-white">
                  <option value="5">5 menit</option>
                </select>
              </label>
            </div>
            <div className={"mt-4 rounded-lg border border-[#303830] bg-[#090C09] p-3 text-xs " + muted}>
              Parameter terpilih: <strong className="text-white">{symbol}</strong> · window <strong className="text-white">{windowSec}s</strong> · horizon <strong className="text-white">{horizon}m</strong>. Nilai ini masih konfigurasi UI, belum tersimpan ke backend.
            </div>
          </div>
          <div className={panel + " p-5"}>
            <h2 className="font-bold text-[#F2F5F2]">Alur penelitian</h2>
            <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {["Depth stream + snapshot", "Rekonstruksi order book", "OFI + Micro-Price", "Prediksi → biaya → NO TRADE"].map((s, i) => (
                <div key={s} className="rounded-lg border border-[#303830] bg-[#090C09] p-3">
                  <div className="text-[10px] font-bold text-[#96E75B]">STEP 0{i + 1}</div>
                  <div className="mt-2 text-sm font-semibold text-[#E7ECE7]">{s}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "data" && (
        <div className="space-y-3">
          <div className={panel + " p-5"}>
            <h2 className="font-bold text-white">Status sumber data yang sudah diaudit</h2>
            <div className="mt-4 divide-y divide-[#283028]">
              {[
                ["REST depth snapshot", "TERSEDIA", "getDepth() mengambil bid/ask snapshot dan cache 10 detik."],
                ["aggTrade stream", "TERSEDIA TERBATAS", "Feed saat ini merekam cetakan besar pada daftar SEED, bukan seluruh tape."],
                ["Diff depth collector", "IMPLEMENTASI DI BRANCH", "Worker @depth@100ms dan rekonstruksi book dibuat, belum live."],
                ["Historical L2 archive", "FORMAT ARSIP DIBUAT", "Gzip NDJSON dikelompokkan berdasarkan waktu event; arsip nyata belum terkumpul."],
                ["Five-minute label builder", "CODE ADDED", "Target log-return 300 detik; observasi terlambat melewati toleransi diberi label null."],
                ["Chronological split", "CODE ADDED", "Split waktu 60/20/20; label lintas batas dipurge dan embargo 5 menit."],
                ["Model Duel + Cost", "CODE ADDED", "Empat model OLS; biaya wajib eksplisit; evaluasi validasi dan test menunggu data nyata."],
                ["Momentum + Volatility", "FEATURE ADDED", "Fitur trailing 60 detik dari data masa lalu; volatilitas event-sampled."],
                ["Data integrity monitor", "RULES DIIMPLEMENTASIKAN", "Sequence-gap, stale-feed, dan crossed-book checks; belum diuji live."],
              ].map(([name, status, detail]) => (
                <div key={name} className="grid gap-1 py-3 sm:grid-cols-[190px_150px_1fr] sm:items-center">
                  <div className="text-sm font-semibold text-[#E7ECE7]">{name}</div>
                  <div className="text-[10px] font-bold tracking-wide text-amber-300">{status}</div>
                  <div className={"text-xs leading-5 " + muted}>{detail}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-4 text-xs leading-5 text-amber-100">
            Aturan keselamatan data: jika update ID terputus, urutan tidak valid, atau feed melewati batas stale, tandai DATA_INVALID dan blokir prediksi. Jangan mengisi celah dengan interpolasi.
          </div>
        </div>
      )}

      {tab === "formulas" && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className={panel + " p-5"}>
            <div className="text-[10px] font-bold tracking-widest text-[#96E75B]">MODEL A · OFI</div>
            <h2 className="mt-2 font-bold text-white">Order Flow Imbalance</h2>
            <div className="mt-4 rounded-lg bg-[#080B08] p-4 font-mono text-sm leading-7 text-[#D8E5D4]">OFI(t) = eᵇ(t) + eᵃ(t)<br/>NOFI(W) = Σ OFI / mean top depth</div>
            <p className={"mt-3 text-xs leading-5 " + muted}>Mengukur perubahan antrean best bid/ask per event. Replay offline sudah ditulis; hasil fitur belum diverifikasi dari stream nyata.</p>
          </div>
          <div className={panel + " p-5"}>
            <div className="text-[10px] font-bold tracking-widest text-[#96E75B]">MODEL B · MICRO-PRICE BASELINE</div>
            <h2 className="mt-2 font-bold text-white">Weighted Mid-Price</h2>
            <div className="mt-4 rounded-lg bg-[#080B08] p-4 font-mono text-sm leading-7 text-[#D8E5D4]">M = (Bid + Ask) / 2<br/>I = (Qb - Qa) / (Qb + Qa)<br/>WMP = M + (Ask - Bid) × I / 2</div>
            <p className={"mt-3 text-xs leading-5 " + muted}>Weighted-mid baseline sudah ditulis dalam replay. Ini bukan implementasi penuh model Micro-Price Stoikov dan belum diuji pada data nyata.</p>
          </div>
          <div className={panel + " p-5 lg:col-span-2"}>
            <h2 className="font-bold text-white">Target model directional</h2>
            <div className="mt-3 rounded-lg bg-[#080B08] p-4 font-mono text-sm leading-7 text-[#D8E5D4]">R₅ₘ(t) = ln(M(t + 5m) / M(t))<br/>R̂₅ₘ = α + β₁·NOFI + β₂·MPGap + β₃·Momentum + β₄·Volatility</div>
            <p className={"mt-3 text-xs leading-5 " + muted}>Koefisien harus di-fit pada training set dan diuji pada periode out-of-sample. Belum ada koefisien atau hasil performa yang diklaim.</p>
          </div>
        </div>
      )}

      {tab === "rules" && (
        <div className={panel + " p-5"}>
          <h2 className="font-bold text-white">Aturan keputusan awal</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4">
              <div className="text-xs font-black tracking-widest text-emerald-300">LONG CANDIDATE</div>
              <p className="mt-2 text-xs leading-5 text-[#C4CEC4]">Prediksi return positif, OFI mendukung tekanan beli, MPGap positif, likuiditas memadai, dan expected edge bersih melewati ambang.</p>
            </div>
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-4">
              <div className="text-xs font-black tracking-widest text-rose-300">SHORT CANDIDATE</div>
              <p className="mt-2 text-xs leading-5 text-[#C4CEC4]">Prediksi return negatif, OFI mendukung tekanan jual, MPGap negatif, likuiditas memadai, dan expected edge bersih melewati ambang.</p>
            </div>
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-4">
              <div className="text-xs font-black tracking-widest text-amber-300">NO TRADE</div>
              <p className="mt-2 text-xs leading-5 text-[#C4CEC4]">Feed stale/gap, spread lebar, depth tipis, prediksi tidak yakin, sinyal berkonflik, atau edge tidak menutup biaya.</p>
            </div>
          </div>
          <div className="mt-4 rounded-lg bg-[#080B08] p-4 font-mono text-sm leading-7 text-[#D8E5D4]">Edge LONG = R̂₅ₘ − C_LONG<br/>Edge SHORT = −R̂₅ₘ − C_SHORT<br/>Entry hanya jika Edge &gt; δ</div>
          <p className={"mt-3 text-xs leading-5 " + muted}>δ, stop distance, sizing, dan biaya harus ditentukan lewat validasi historis serta aturan risiko. Tidak ada eksekusi order pada modul ini.</p>
        </div>
      )}

      {tab === "execution" && (
        <div className={panel + " p-5"}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-white">Quote-side Execution Replay</h2>
              <p className={"mt-2 max-w-3xl text-xs leading-5 " + muted}>
                Lapisan evaluasi eksekusi terpisah. Menguji harga yang benar-benar tersedia di top-of-book setelah latency, bukan memakai mid sebagai harga fill.
              </p>
            </div>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[10px] font-bold text-amber-300">CODE ADDED · NOT RUN</span>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-[#303830] bg-[#090C09] p-4">
              <div className="text-[10px] font-bold tracking-widest text-[#96E75B]">LONG</div>
              <div className="mt-2 font-mono text-sm text-[#D8E5D4]">Entry = Ask(t + latency)</div>
              <div className="mt-1 font-mono text-sm text-[#D8E5D4]">Exit = Bid(entry + 5m)</div>
            </div>
            <div className="rounded-lg border border-[#303830] bg-[#090C09] p-4">
              <div className="text-[10px] font-bold tracking-widest text-[#96E75B]">SHORT</div>
              <div className="mt-2 font-mono text-sm text-[#D8E5D4]">Entry = Bid(t + latency)</div>
              <div className="mt-1 font-mono text-sm text-[#D8E5D4]">Exit = Ask(entry + 5m)</div>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-[#303830] bg-[#090C09] p-4">
            <div className="font-mono text-sm leading-7 text-[#D8E5D4]">Net bps = Directional log return − 2 × Fee − 2 × Slippage</div>
            <p className={"mt-2 text-xs leading-5 " + muted}>Spread sudah tercermin dalam harga ask/bid saat masuk dan keluar. Jangan menguranginya lagi sebagai biaya terpisah. Impact, queue position, partial fill, dan market depth walking belum dimodelkan.</p>
          </div>
          <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/5 p-4 text-xs leading-5 text-amber-100">
            Status: simulator menerima NDJSON yang berisi bestBid, bestAsk, dan kolom signal LONG/SHORT atau angka bertanda. Integrasi otomatis dengan prediksi Model Duel belum dibuat. Top-of-book touch bukan jaminan order terisi.
          </div>
        </div>
      )}

      {tab === "experiments" && (
        <div className={panel + " p-5"}>
          <h2 className="font-bold text-white">Rencana duel model</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-[10px] tracking-widest text-[#8A928A]"><tr><th className="py-3 pr-3">MODEL</th><th className="py-3 pr-3">FITUR</th><th className="py-3">STATUS</th></tr></thead>
              <tbody className="divide-y divide-[#283028] text-[#D8E5D4]">
                <tr><td className="py-3 pr-3 font-bold">A</td><td className="py-3 pr-3">OFI only</td><td className="py-3 text-emerald-300">CLI tersedia · data belum ada</td></tr>
                <tr><td className="py-3 pr-3 font-bold">B</td><td className="py-3 pr-3">Weighted mid-price only</td><td className="py-3 text-emerald-300">CLI tersedia · data belum ada</td></tr>
                <tr><td className="py-3 pr-3 font-bold">C</td><td className="py-3 pr-3">OFI + weighted mid-price</td><td className="py-3 text-emerald-300">CLI tersedia · data belum ada</td></tr>
                <tr><td className="py-3 pr-3 font-bold">D</td><td className="py-3 pr-3">C + momentum + volatility</td><td className="py-3 text-emerald-300">CLI tersedia · data belum ada</td></tr>
              </tbody>
            </table>
          </div>
          <p className={"mt-4 text-xs leading-5 " + muted}>Model Duel kini memiliki CLI terpisah untuk membandingkan A (OFI), B (weighted-mid), C (gabungan), dan D (gabungan + momentum + volatilitas). Scaler dan koefisien hanya dipelajari dari Train. Biaya fee, slippage, spread, dan impact wajib diisi. Laporan Validasi dan Test akan dibuat setelah arsip nyata tersedia. Hasil proxy tetap bukan simulasi fill atau PnL akun.</p>
        </div>
      )}

      <div className="border-t border-[#283028] pt-3 text-[10px] leading-5 text-[#687268]">
        Research sandbox · No live orders · No verified backtest results · Status hanya berubah setelah data dan pengujian benar-benar tersedia.
      </div>
    </section>
  );
}
