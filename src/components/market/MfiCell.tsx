"use client";

/**
 * Sel MFI untuk feed Pump Catcher/Gate (shadow).
 * Nilai = MFI(14) TF 15m live (cache server); label hanya level deskriptif
 * tinggi ≥55 / netral 45-55 / rendah <45. n/a berarti data belum cukup.
 * Pengamat murni: angka ini tidak pernah memutuskan alert.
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
      ? { t: "TINGGI", c: "text-[#96E75B]" }
      : mfi >= 45
        ? { t: "NETRAL", c: "text-[#E7C75B]" }
        : { t: "RENDAH", c: "text-[#F2555A]" };

  return (
    <span
      className={`whitespace-nowrap text-[11px] font-bold tabular-nums ${tier.c}`}
      title={`💵 Money Flow Index 15m: ${tier.t.toLowerCase()} (${mfi.toFixed(0)}) — deskriptif/pengamat, bukan sinyal${born != null ? ` · saat lahir: ${born.toFixed(0)}` : ""}`}
    >
      {mfi.toFixed(0)}{" "}
      <span className="text-[9px] font-semibold opacity-80">{tier.t}</span>
    </span>
  );
}
