"use client";

const STEPS = [
  {
    n: "01",
    title: "Data langsung dari Binance",
    body:
      "Harga & candle: REST fapi.binance.com (klines) + WebSocket fstream.binance.com streaming live — persis pendekatan PumpGlass, tanpa perantara. Open interest dari /futures/data/openInterestHist.",
    tag: "binance.ts",
  },
  {
    n: "02",
    title: "Klasifikasi whale vs crowd",
    body:
      "Binance tidak membuka posisi per-akun, jadi whale = topLongShortPositionRatio (posisi top-trader, proxy publik terdekat) dan crowd = globalLongShortAccountRatio (seluruh akun). Panjang sisi long dihitung: long% = ratio/(1+ratio)×100.",
    tag: "scanner.ts",
  },
  {
    n: "03",
    title: "Scanner berkala + persistensi",
    body:
      "Loop background menyapu seluruh 525+ perp USDT (prioritas token likuid), 6 token per 30 detik dengan global pacing 400ms/request → sweep penuh ±45 menit, token populer refresh tiap ±3 menit. Setiap snapshot masuk memori + SQLite (Prisma), dipangkas tiap 10 menit — meniru '76.000+ scan/hari' milik mereka. Bonus pelajaran nyata: Binance mem-ban IP yang terlalu agresif, jadi rate-limit pencegahan wajib.",
    tag: "scanner.ts",
  },
  {
    n: "04",
    title: "Analisis gap",
    body:
      "Gap = |whale long% − crowd long%| — formula yang kami verifikasi 741/741 baris di data asli PumpGlass. Gap besar = whale dan crowd berseberangan; itu sinyal konteks utama di board.",
    tag: "Board.tsx",
  },
  {
    n: "05",
    title: "Pump Catcher",
    body:
      "Deteksi kenaikan ≥3% dari rolling low 24 jam (threshold identik). Sinyal baru <24 jam diberi badge PRO (tease), sinyal lama bebas — persis tiering free vs Pro mereka.",
    tag: "scanner.ts",
  },
  {
    n: "06",
    title: "Paywall server-side + fake blur",
    body:
      "Endpoint /api/token menahan data whale entry untuk tamu (locked:true) — data tidak pernah dikirim. Klien menampilkan bar palsu dari formula sinus fakeLocked asli: 0.55+0.25·sin(i/9)+0.12·sin(i/3.7) dengan blur. Membayar SOL dengan jumlah lamports unik → server memverifikasi signature & delta saldo via Solana RPC → cookie wg_pro bertanda tangan HMAC → server langsung mengirim data nyata.",
    tag: "token/route.ts",
  },
  {
    n: "07",
    title: "Funnel analytics",
    body:
      "pgTrack clone: pricing_view, unlock_click (dengan lokasi CTA), plan_select, pay_success — semua masuk SQLite + memori, meniru instrumentasi konversi mereka.",
    tag: "track/route.ts",
  },
];

export default function HowItWorks() {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-5">
        <h2 className="text-lg font-bold text-[#F2F5F2]">Cara kerja sistem ini (uji coba mekanisme PumpGlass)</h2>
        <p className="mt-2 text-sm text-[#8A928A] leading-relaxed">
          Setiap mekanisme di bawah direplikasi dari hasil bedah sistem PumpGlass: arsitektur datanya,
          definisi metriknya, pipeline scanner-nya, mekanisme paywall server-side-nya, sampai funnel
          tracking-nya. Data pasar 100% asli dari Binance; lapisan analitik &quot;whale&quot; memakai proxy
          publik yang transparan (bukan metode proprietary mereka).
        </p>
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        {STEPS.map((s) => (
          <div key={s.n} className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
            <div className="flex items-center gap-2">
              <span className="text-[#96E75B] font-bold font-mono text-sm">{s.n}</span>
              <h3 className="font-semibold text-[#F2F5F2] text-sm">{s.title}</h3>
              <span className="ml-auto text-[10px] font-mono text-[#5A625A]">{s.tag}</span>
            </div>
            <p className="mt-2 text-xs text-[#8A928A] leading-relaxed">{s.body}</p>
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-[#E0A23A]/30 bg-[#E0A23A]/5 p-4 text-xs text-[#E0A23A] leading-relaxed">
        <b>Batasan uji coba:</b> proxy &quot;whale&quot; dari Binance adalah rasio agregat top-trader, bukan
        pelacakan akun individual ala PumpGlass. Angka posisi whale &amp; crowd valid sebagai data publik
        Binance, tetapi makna &quot;siapa whale&quot; bergantung definisi — sama seperti catatan kritis kita
        terhadap sistem aslinya.
      </div>
    </div>
  );
}
