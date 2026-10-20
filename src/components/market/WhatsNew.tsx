"use client";

/**
 * Banner "APA YANG BARU" — Mesin Alert v2 (rilis 20 Okt 2026).
 *
 * Muncul terbuka di atas feed Pump Catcher & Pump Gate sampai user menutupnya
 * (disimpan di localStorage). Tujuan: perubahan v2 itu sebagian besar DI DALAM
 * mesin (aturan eliminasi/umur/re-entry) — tanpa banner ini user gak akan
 * pernah sadar ada yang berubah.
 */
import { useEffect, useState } from "react";

const LS_KEY = "wg_whatsnew_v2";

export default function WhatsNew() {
  // "checking" = SSR/belum mount (render null) → setelah mount dibaca localStorage.
  const [state, setState] = useState<"checking" | "show" | "hide">("checking");

  useEffect(() => {
    let show = true;
    try {
      show = localStorage.getItem(LS_KEY) !== "1";
    } catch {
      /* private mode — biarkan tampil */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage cuma ada di client; setState sekali tepat setelah mount adalah pola sah untuk data yang gak mungkin dibaca saat SSR
    setState(show ? "show" : "hide");
  }, []);

  const dismiss = () => {
    setState("hide");
    try {
      localStorage.setItem(LS_KEY, "1");
    } catch {
      /* abaikan */
    }
  };

  if (state !== "show") return null;

  return (
    <div className="rounded-lg border border-[#96E75B]/50 bg-[#101510] p-4 shadow-[0_0_24px_rgba(150,231,91,0.08)]">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-bold tracking-wider bg-[#96E75B] text-[#070807] px-2 py-0.5 rounded">
            BARU
          </span>
          <span className="text-sm font-bold text-[#F2F5F2]">Mesin Alert v2 aktif</span>
          <span className="text-[11px] text-[#6A726A]">rilis 20 Okt 2026</span>
        </div>
        <button
          onClick={dismiss}
          className="text-[11px] text-[#8A928A] hover:text-[#F2F5F2] shrink-0"
          aria-label="Tutup catatan rilis"
        >
          tutup ✕
        </button>
      </div>
      <ul className="mt-2 space-y-1.5 text-sm text-[#C9CEC6] leading-relaxed">
        <li>
          💀 <b className="text-[#F2F5F2]">Kematian tunggal: close candle 1m −5% dari harga alert.</b>{" "}
          Wick cuma nusuk lewat, gak membunuh episode (dulu wick −0,5% langsung mayat — kasus AGT).
        </li>
        <li>
          ⏳ <b className="text-[#F2F5F2]">Umur episode 4 jam → 24 jam.</b> Bertahan seumur hidup tanpa
          tersentuh = badge 🛡 SURVIVED.
        </li>
        <li>
          ♻️ <b className="text-[#F2F5F2]">Eliminasi = tiket balik instan</b> ke kolam scan (cooldown 60
          menit). Blackout 48 jam + re-arm base×1,01 <b className="text-[#F2555A]">DIHAPUS</b> — pump
          lanjutan gak kabur lagi dari radar.
        </li>
        <li>
          💵 <b className="text-[#F2F5F2]">Money Flow (MFI 14) ikut sebagai pengamat.</b> Kolom 💵 MFI di
          feed web (live, cache 10 mnt) + tag 💵 KUAT/NETRAL/LEMES di alert Telegram baru; nilainya
          dicatat tiap fase episode buat mesin prediksi berikutnya. Belum jadi hakim — nol keputusan.
        </li>
      </ul>
    </div>
  );
}
