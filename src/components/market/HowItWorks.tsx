"use client";

const STEPS = [
  {
    n: "01",
    title: "Data langsung dari Binance",
    body:
      "Harga & candle diambil dari REST Binance Futures (klines) dan WebSocket fstream untuk harga live di halaman token. Open interest dan rasio posisi berasal dari endpoint /futures/data publik Binance — tidak ada perantara pihak ketiga.",
    tag: "Binance Futures",
  },
  {
    n: "02",
    title: "Klasifikasi whale vs crowd",
    body:
      "Binance tidak membuka posisi per-akun, jadi whale = topLongShortPositionRatio (agregat posisi top-trader, proxy publik terdekat) dan crowd = globalLongShortAccountRatio (seluruh akun). Persen long dihitung long% = ratio/(1+ratio)×100. Keduanya populasi berbeda, jadi perbandingannya bersifat deskriptif.",
    tag: "Proxy publik",
  },
  {
    n: "03",
    title: "Scanner berkala + persistensi",
    body:
      "Scanner menyapu seluruh USDT perpetual secara berkala dengan pacing yang menghormati rate-limit Binance (termasuk cooldown otomatis bila IP dibatasi). Setiap snapshot disimpan ke database, sehingga board konsisten lintas instance dan setelah restart. Badge LIVE/TERLAMBAT/STALE di board menunjukkan umur snapshot terbaru.",
    tag: "Database",
  },
  {
    n: "04",
    title: "Analisis gap",
    body:
      "Gap = whale long% − crowd long% dalam poin persen; tanda + berarti whale lebih long dari crowd. Gap besar berarti kedua kelompok berseberangan — konteks yang berguna, tetapi bukan probabilitas harga akan bergerak ke arah tertentu.",
    tag: "Board",
  },
  {
    n: "05",
    title: "Empat detektor pump",
    body:
      "Pump Catcher: kenaikan ≥3% dari low 24 jam berjalan (semua koin). Pump Gate (eksperimen): ≥2% tetapi hanya koin bervolume ≥$1M dan berumur ≥10 hari. Pump Rate v1 (eksperimen): MFI oversold → dua candle senyap → candle bakar bervolume besar. Pump Rate v2 (lintasan duel terpisah): trough/recovery MFI → base 45 menit dengan baseline prior-only → breakout ternormalisasi ATR + taker-buy + skor kualitas. Keempatnya memakai aturan episode yang sama: tereliminasi hanya bila close candle 1m −5% di bawah harga sinyal; bertahan 24 jam = SURVIVED.",
    tag: "Sinyal",
  },
  {
    n: "06",
    title: "Paywall server-side",
    body:
      "Data khusus Pro (net taker flow di halaman token, nominal USD pada alert, simbol & harga sinyal pump <24 jam) ditahan di server untuk tamu — bukan sekadar diblur di browser. Pembayaran memakai SOL dengan jumlah lamport unik per order; server memverifikasi signature dan delta saldo via Solana RPC, lalu menerbitkan cookie Pro bertanda tangan. Order terikat ke browser pembuatnya.",
    tag: "Pro · SOL",
  },
  {
    n: "07",
    title: "CVD & estimasi net long/short",
    body:
      "CVD dihitung dari delta taker-buy/sell pada candle (2×takerBuyBase − volume) dan diakumulasikan. Estimasi net long/short menggabungkan perubahan OI dengan sisi taker candle: OI naik + buyer agresif diperlakukan sebagai long dibuka, OI naik + seller sebagai short dibuka, dan sebaliknya saat OI turun. Hasilnya adalah estimator dari data agregat — bukan open/exit wallet whale. Karena memakai taker-buy, panel ini tetap ditahan server untuk tamu.",
    tag: "Chart · Pro",
  },
  {
    n: "08",
    title: "Heatmap: model, bukan buku posisi Binance",
    body:
      "Cluster likuidasi dibentuk dengan membagi kenaikan OI masa lalu ke bucket leverage 5×/10×/20×/50× pada sisi taker, menempatkan perkiraan likuidasi di sekitar harga entry candle, menyusutkannya saat OI turun, lalu menggabungkan ke bin 0,25%. Binance tidak mempublikasikan entry/leverage tiap posisi, jadi angka ini peta risiko kasar. Dinding bid/ask berasal dari snapshot order book asli saat itu; heatmap order-book historis memerlukan collector depth yang selalu menyala.",
    tag: "Model transparan",
  },
  {
    n: "09",
    title: "Struk & track record",
    body:
      "Setiap sinyal diukur selama 24 jam dari harga dan waktu deteksinya: apakah target tersentuh lebih dulu, puncak searah (MFE), gerak lawan terburuk (MAE), dip sebelum puncak, waktu mencapai puncak, dan return akhir. Hasilnya tampil sebagai struk publik dan agregat di Track Record — termasuk sinyal yang gagal. Menyentuh target bukan jaminan profit setelah fee, slippage, dan drawdown.",
    tag: "Transparansi",
  },
  {
    n: "10",
    title: "Tool pendukung & batas datanya",
    body:
      "Long/Short memakai snapshot akun global; Funding memakai premiumIndex massal plus fundingInfo untuk interval yang disesuaikan; Pumping memakai bulk ticker 24 jam dan snapshot scanner T−1 jam; Delisting futures memakai deliveryDate resmi pada exchangeInfo; Pre-IPO memakai klasifikasi metadata Binance plus daftar fallback terkurasi. Halaman tiap tool menuliskan cakupan dan hal yang belum bisa dibuktikan dari API publik.",
    tag: "Tool suite",
  },
];

export default function HowItWorks() {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-5">
        <h2 className="text-lg font-bold text-[#F2F5F2]">Cara kerja WhaleGlass</h2>
        <p className="mt-2 font-sans text-sm text-[#8A928A] leading-relaxed">
          WhaleGlass adalah scanner transparan di atas data publik Binance Futures: posisi whale vs
          crowd, empat detektor pump, alert whale, dan struk publik untuk setiap sinyal. Semua rumus
          dan keterbatasannya ditulis terbuka di bawah — tidak ada klaim akurasi yang tidak bisa
          kamu verifikasi sendiri dari Track Record.
        </p>
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        {STEPS.map((s) => (
          <div key={s.n} className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
            <div className="flex items-center gap-2">
              <span className="text-[#96E75B] font-bold font-mono text-sm">{s.n}</span>
              <h3 className="font-semibold text-[#F2F5F2] text-sm">{s.title}</h3>
              <span className="ml-auto text-[10px] font-mono text-[#7E887E]">{s.tag}</span>
            </div>
            <p className="mt-2 font-sans text-xs text-[#8A928A] leading-relaxed">{s.body}</p>
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-[#E0A23A]/30 bg-[#E0A23A]/5 p-4 text-xs text-[#E0A23A] leading-relaxed">
        <b>Batasan penting:</b> proxy &quot;whale&quot; dari Binance adalah rasio agregat top-trader, bukan
        pelacakan akun individual. Angka posisi whale &amp; crowd valid sebagai data publik Binance,
        tetapi makna &quot;siapa whale&quot; bergantung definisi. Sinyal di sini adalah heuristik peringatan
        dini — bukan saran finansial dan belum terbukti memprediksi pump secara konsisten.
      </div>
    </div>
  );
}
