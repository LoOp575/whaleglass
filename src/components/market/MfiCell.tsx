"use client";

/**
 * Sel MFI utk feed Pump Catcher/Gate (Mesin Alert v2 — shadow).
 * Nilai = MFI(14) TF 15m live (cache 10 mnt di server); warna mengikuti tier
 * arus duit (KUAT ≥55 hijau / NETRAL 45-55 kuning / LEMES <45 merah).
 * n/a abu-abu = koin terlalu baru / data kurang / belum terhitung — BUKAN sinyal.
 * Pengamat murni: angka ini tidak pernah memutuskan apapun di mesin.
 */
export default function MfiCell({
  mfi,
  born,
}: {
  mfi: number | null;
  born?: number | null;
}) {
  if (mfi === null || !isFinite(mfi)) {
    return (
      <span
        className="text-[10px] text-[#5A625A]"
        title="MFI belum terhitung — koin baru (warm-up 15m), data kurang, atau belum giliran refresh"
      >
        n/a
      </span>
    );
  }
  const tier =
    mfi >= 55
      ? { t: "KUAT", c: "text-[#96E75B]" }
      : mfi >= 45
        ? { t: "NETRAL", c: "text-[#E7C75B]" }
        : { t: "LEMES", c: "text-[#F2555A]" };
  return (
    <span
      className={`whitespace-nowrap text-[11px] font-bold tabular-nums ${tier.c}`}
      title={`💵 Money Flow Index 15m: ${tier.t} (${mfi.toFixed(0)}) — pengamat, belum jadi hakim${born != null ? ` · saat lahir: ${born.toFixed(0)}` : ""}`}
    >
      {mfi.toFixed(0)}{" "}
      <span className="text-[9px] font-semibold opacity-80">{tier.t}</span>
    </span>
  );
}
