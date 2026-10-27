"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PLAN_DEFAULTS, planById } from "@/lib/market/plans";
import { track, type PaymentState } from "./usePro";
import { usePolling } from "./usePolling";
import { fmtDate } from "@/lib/market/format";

interface PendingOrder {
  orderId: string;
  plan: string;
  amountLabel: string;
  address: string;
  expiresTs: number;
}

const ORDER_STORAGE_KEY = "wg_pending_order_v1";

function readStoredOrder(): PendingOrder | null {
  try {
    const raw = window.localStorage.getItem(ORDER_STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<PendingOrder>;
    if (
      typeof o.orderId === "string" &&
      typeof o.plan === "string" &&
      typeof o.amountLabel === "string" &&
      typeof o.address === "string" &&
      typeof o.expiresTs === "number" &&
      // Simpan sampai jendela rekonsiliasi server berakhir: transfer yang
      // masuk sebelum deadline tetapi baru diperiksa setelah timer habis
      // tetap dapat diklaim dari browser pembuat order.
      o.expiresTs > Math.floor(Date.now() / 1000) - 7 * 24 * 3600
    ) {
      return o as PendingOrder;
    }
  } catch {
    /* storage tidak tersedia / JSON rusak */
  }
  return null;
}

function formatPrice(usd: number): string {
  return usd.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ProModal({
  open,
  onOpenChange,
  onPaid,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPaid: () => void;
}) {
  const [planId, setPlanId] = useState("pro_1d");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [infoLoading, setInfoLoading] = useState(true);
  const [payment, setPayment] = useState<PaymentState | null>(null);
  const [paymentError, setPaymentError] = useState(false);
  const [paymentReloadKey, setPaymentReloadKey] = useState(0);
  const checkInFlightRef = useRef(false);
  const [phase, setPhase] = useState<"plans" | "order" | "admin" | "success">("plans");
  const [order, setOrder] = useState<PendingOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [adminCode, setAdminCode] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const [txSignature, setTxSignature] = useState("");
  const [successUntil, setSuccessUntil] = useState<number | null>(null);
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const plans = payment?.plans?.length ? payment.plans : PLAN_DEFAULTS;
  const mode = payment?.mode ?? "demo";
  const configured = payment?.configured ?? true;
  const paymentKnown = payment !== null && !paymentError;
  const adminConfigured = payment?.adminConfigured ?? false;
  const selected = planById(plans, planId);
  const remaining = order ? Math.max(0, order.expiresTs - nowSec) : 0;
  const orderExpired = order !== null && remaining <= 0;

  const handleOpenChange = useCallback(
    (v: boolean) => {
      if (!v) {
        setBusy(false);
        setChecking(false);
        setAdminBusy(false);
        setAdminCode("");
        setError(null);
        setInfoLoading(true);
        setPayment(null);
        setPaymentError(false);
        setPhase("plans");
        setSuccessUntil(null);
        setLastChecked(null);
      }
      onOpenChange(v);
    },
    [onOpenChange]
  );

  // Muat mode pembayaran efektif + pulihkan order yang belum selesai
  // (mis. modal sempat tertutup saat user membuka aplikasi wallet).
  // State dipulihkan dari callback fetch agar effect tidak memicu render berantai.
  useEffect(() => {
    if (!open) return;
    let alive = true;

    const restore = () => {
      const stored = readStoredOrder();
      if (stored) {
        setOrder(stored);
        setPlanId(stored.plan);
        setPhase("order");
        setNowSec(Math.floor(Date.now() / 1000));
      } else {
        setOrder(null);
        setPhase("plans");
      }
    };

    const controller = new AbortController();
    void (async () => {
      try {
        const r = await fetch("/api/pro/me", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!r.ok) throw new Error(`pro/me ${r.status}`);
        const d = (await r.json()) as { payment?: PaymentState | null };
        const nextPayment = d.payment ?? null;
        if (
          !nextPayment ||
          (nextPayment.mode !== "sol" && nextPayment.mode !== "demo") ||
          typeof nextPayment.configured !== "boolean" ||
          !Array.isArray(nextPayment.plans)
        ) {
          throw new Error("payment-info-invalid");
        }
        if (!alive) return;
        setPayment(nextPayment);
        setPaymentError(false);
      } catch {
        if (!alive || controller.signal.aborted) return;
        // Fail closed: kegagalan info pembayaran tidak boleh diterjemahkan
        // menjadi mode demo/simulasi yang dapat mengaktifkan Pro.
        setPayment(null);
        setPaymentError(true);
        setError(
          "Info pembayaran gagal dimuat. Pembayaran ditutup sementara sampai server dapat diverifikasi."
        );
      } finally {
        if (alive && !controller.signal.aborted) {
          restore();
          setInfoLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [open, paymentReloadKey]);

  const checkOrder = useCallback(async (signature?: string, signal?: AbortSignal) => {
    if (!order || checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    setChecking(true);
    try {
      const query = signature?.trim()
        ? `?signature=${encodeURIComponent(signature.trim())}`
        : "";
      const r = await fetch(`/api/pro/order/${order.orderId}${query}`, {
        cache: "no-store",
        signal,
      });
      const d = await r.json().catch(() => ({}));

      if (d.status === "paid") {
        if (d.pro_until) {
          try {
            window.localStorage.removeItem(ORDER_STORAGE_KEY);
          } catch {
            /* abaikan */
          }
          setSuccessUntil(typeof d.pro_until === "number" ? d.pro_until : null);
          setPhase("success");
          setError(null);
          onPaid();
          window.setTimeout(() => handleOpenChange(false), 3000);
        } else {
          setError(
            d.claimable === false
              ? "Pembayaran terdeteksi, tetapi browser ini tidak memiliki cookie kepemilikan order. Buka WhaleGlass di browser yang dipakai membuat order; jangan kirim ulang."
              : "Pembayaran terdeteksi, tetapi aktivasi Pro gagal di server. Jangan kirim ulang — simpan signature transfermu dan hubungi admin."
          );
        }
        return;
      }

      if (d.status === "paid_late") {
        setError(
          "Transfer ditemukan, tetapi tiba setelah order kedaluwarsa sehingga tidak otomatis mengaktifkan Pro. Jangan kirim ulang — simpan signature transfermu dan hubungi admin."
        );
        return;
      }

      if (d.status === "expired") {
        // Jangan buang konteks order: server masih memberi jendela
        // rekonsiliasi 7 hari dan user mungkin perlu menempel signature
        // transfer yang sebenarnya masuk sebelum deadline.
        setError(
          d.check === "invalid-signature"
            ? "Format signature tidak valid. Salin signature lengkap dari riwayat wallet atau explorer."
            : signature && d.check === "signature-not-found"
              ? "Signature belum ditemukan sebagai transfer SOL terkonfirmasi ke alamat order. Periksa kembali signature atau tunggu konfirmasi."
              : signature && d.check === "signature-used"
                ? "Signature itu sudah terikat ke order lain dan tidak dapat dipakai ulang."
                : signature && d.check === "done"
                  ? "Signature ditemukan, tetapi jumlah/waktu transfer tidak cocok dengan order ini. Jangan kirim ulang sebelum memeriksa detail transaksi."
                  : "Order sudah melewati deadline — jangan transfer lagi. Jika transfer dilakukan sebelum deadline, verifikasi signature di bawah; atau gunakan GANTI PAKET untuk order baru."
        );
        return;
      }

      if (d.check === "invalid-signature" || d.error === "invalid-signature") {
        setError("Format signature tidak valid. Salin signature lengkap dari riwayat wallet atau explorer.");
      } else if (signature && d.check === "signature-not-found") {
        setError("Signature belum ditemukan sebagai transfer SOL terkonfirmasi ke alamat order. Periksa kembali signature atau tunggu konfirmasi.");
      } else if (signature && d.check === "signature-used") {
        setError("Signature itu sudah terikat ke order lain dan tidak dapat dipakai ulang.");
      } else if (signature && d.check === "done") {
        setError("Signature ditemukan, tetapi jumlah/waktu transfer tidak cocok dengan order ini. Jangan kirim ulang sebelum memeriksa detail transaksi.");
      } else if (!r.ok) {
        setError("Status pembayaran belum bisa diperiksa. Sistem akan mencoba lagi otomatis.");
      }
    } catch {
      if (!signal?.aborted) {
        setError("Koneksi pemeriksaan terputus. Sistem akan mencoba lagi otomatis.");
      }
    } finally {
      checkInFlightRef.current = false;
      setChecking(false);
      if (!signal?.aborted) setLastChecked(Math.floor(Date.now() / 1000));
    }
  }, [handleOpenChange, onPaid, order]);

  // Jam hitung mundur lokal (bukan polling jaringan).
  useEffect(() => {
    if (!open || phase !== "order" || !order) return;
    const sync = window.setTimeout(
      () => setNowSec(Math.floor(Date.now() / 1000)),
      0
    );
    const tick = window.setInterval(
      () => setNowSec(Math.floor(Date.now() / 1000)),
      1000
    );
    return () => {
      window.clearTimeout(sync);
      window.clearInterval(tick);
    };
  }, [open, order, phase]);

  usePolling(
    (signal) => checkOrder(undefined, signal),
    8000,
    [checkOrder, open, order?.orderId, phase],
    open && phase === "order" && !!order
  );

  const succeedInstantly = useCallback(() => {
    setSuccessUntil(null);
    setPhase("success");
    onPaid();
    window.setTimeout(() => handleOpenChange(false), 1200);
  }, [handleOpenChange, onPaid]);

  const changePlan = useCallback(() => {
    // Order yang masih dalam deadline tetap disimpan: user mungkin sudah
    // memulai transfer. Hanya order kedaluwarsa yang konteks lokalnya boleh
    // dibuang agar order berikutnya tidak tertahan order lama.
    if (order && order.expiresTs <= Math.floor(Date.now() / 1000)) {
      try {
        window.localStorage.removeItem(ORDER_STORAGE_KEY);
      } catch {
        /* abaikan */
      }
      setOrder(null);
      setTxSignature("");
    }
    setError(null);
    setPhase("plans");
  }, [order]);

  const submitAdmin = async () => {
    const code = adminCode.trim();
    if (adminBusy || !code) return;
    setAdminBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/pro/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        setError(
          d.error === "invalid-admin-code"
            ? "Kode admin tidak cocok."
            : d.error === "rate-limited"
              ? "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi."
              : d.error === "admin-not-configured"
                ? "Login admin belum dikonfigurasi di server."
                : "Login admin gagal. Coba lagi sebentar lagi."
        );
        return;
      }
      setAdminCode("");
      succeedInstantly();
    } catch {
      setError("Koneksi ke server gagal. Periksa jaringanmu lalu coba lagi.");
    } finally {
      setAdminBusy(false);
    }
  };

  const pay = async () => {
    if (busy || infoLoading) return;
    if (!paymentKnown) {
      setError(
        "Info pembayaran belum terverifikasi dari server. Muat ulang info pembayaran sebelum melanjutkan."
      );
      return;
    }
    setBusy(true);
    setError(null);
    track("plan_select", selected.id);

    try {
      // Trial gratis & mode demo: aktivasi langsung (cookie kini bertanda tangan).
      if (selected.usd <= 0 || mode === "demo") {
        const r = await fetch("/api/pro/activate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan: selected.id }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) {
          setError(
            d.error === "trial-used"
              ? "Trial gratis di browser ini sudah pernah digunakan. Pilih paket berbayar untuk melanjutkan Pro."
              : d.error === "pro-secret-not-configured"
                ? "Server belum dikonfigurasi untuk menerbitkan Pro."
                : "Aktivasi gagal. Coba lagi sebentar lagi."
          );
          return;
        }
        succeedInstantly();
        return;
      }

      if (!configured) {
        setError("Pembayaran SOL belum dikonfigurasi di server.");
        return;
      }

      const r = await fetch("/api/pro/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: selected.id }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        setError(
          d.error === "rate-limited"
            ? "Terlalu banyak order dibuat. Tunggu beberapa menit lalu coba lagi."
            : d.error === "payment-not-configured"
              ? "Pembayaran SOL belum dikonfigurasi di server."
              : d.error === "price-unavailable"
                ? "Harga SOL sedang tidak tersedia. Coba lagi sebentar lagi."
                : "Order gagal dibuat. Coba lagi sebentar lagi."
        );
        return;
      }

      const next: PendingOrder = {
        orderId: String(d.orderId),
        plan: String(d.plan ?? selected.id),
        amountLabel: String(d.amountLabel ?? d.amountSol ?? ""),
        address: String(d.address),
        expiresTs: Number(d.expiresTs),
      };
      try {
        window.localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* order tetap jalan dari state selama modal terbuka */
      }
      setOrder(next);
      setNowSec(Math.floor(Date.now() / 1000));
      setPhase("order");
    } catch {
      setError("Koneksi ke server gagal. Periksa jaringanmu lalu coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
    } catch {
      setError("Gagal menyalin otomatis — salin teksnya secara manual.");
    }
  };

  const priceLabel = (usd: number) =>
    usd <= 0
      ? "GRATIS"
      : paymentKnown && mode === "demo"
        ? "SIMULASI"
        : `$${formatPrice(usd)}`;

  const ctaDisabled =
    busy ||
    infoLoading ||
    !paymentKnown ||
    (mode === "sol" && !configured && selected.usd > 0);
  const ctaLabel = infoLoading
    ? "MEMUAT METODE PEMBAYARAN…"
    : paymentError
      ? "METODE PEMBAYARAN TIDAK TERSEDIA"
      : busy
      ? "MEMPROSES…"
      : selected.usd <= 0
        ? "AKTIFKAN TRIAL GRATIS"
        : mode === "demo"
          ? `BAYAR DENGAN SOL (SIMULASI) — ${selected.label}`
          : `BAYAR $${formatPrice(selected.usd)} DENGAN SOL — ${selected.label}`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="bg-[#0E110E] border-[#2A302A] text-[#F2F5F2] max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="text-[#96E75B]">⚡</span> WhaleGlass Pro
          </DialogTitle>
          <DialogDescription className="text-[#8A928A] text-sm">
            {phase === "admin"
              ? "Akses admin tidak memerlukan pembayaran. Masukkan kode admin server untuk membuka Pro di browser ini."
              : phase === "order"
                ? orderExpired
                  ? "Order ini sudah kedaluwarsa. Jangan transfer lagi ke alamat di bawah — verifikasi signature bila transfer sempat dilakukan sebelum deadline, atau buat order baru."
                  : "Selesaikan transfer SOL di bawah ini. Pro terbuka otomatis di browser ini begitu transfer terkonfirmasi — tanpa akun, tanpa auto-renewal."
                : !paymentKnown
                  ? paymentError
                    ? "Metode pembayaran tidak dapat diverifikasi dari server. Pembayaran ditutup sementara; muat ulang info pembayaran untuk mencoba lagi."
                    : "Memeriksa metode pembayaran server…"
                  : mode === "sol"
                    ? "Tanpa akun: buat order, harga USD dikonversi ke SOL, lalu kirim jumlah unik yang ditampilkan. Pro terbuka otomatis di browser ini. Tanpa auto-renewal."
                    : "Mekanisme persis PumpGlass: tanpa akun, bayar → Pro terbuka otomatis di browser ini (cookie bertanda tangan), tanpa auto-renewal. Mode ini simulasi — tidak ada SOL sungguhan."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div role="alert" className="sticky top-0 z-10 rounded-lg border border-red-500/40 bg-[#2A1215] px-3 py-2 text-xs text-red-200">
            {error}
            {order && phase === "order" && (
              <div className="mt-1 font-mono text-[10px] text-red-200/70">ID order: {order.orderId}</div>
            )}
          </div>
        )}

        {phase === "success" && (
          <div className="py-10 text-center">
            <div className="text-5xl text-[#96E75B]">✓</div>
            <div className="mt-3 font-mono font-bold text-lg">PRO AKTIF</div>
            <p className="mt-1 text-xs text-[#8A928A]">
              Semua data whale sekarang terbuka di browser ini.
              {successUntil ? ` Aktif hingga ${fmtDate(successUntil)}.` : ""}
            </p>
          </div>
        )}

        {phase === "plans" && (
          <>
            <div className="space-y-2 py-1" role="radiogroup" aria-label="Pilih paket Pro">
              {plans.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  role="radio"
                  aria-checked={selected.id === p.id}
                  onClick={() => setPlanId(p.id)}
                  className={`w-full flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                    selected.id === p.id
                      ? "border-[#96E75B]/60 bg-[#96E75B]/10"
                      : "border-[#2A302A] hover:border-[#3A423A]"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex-none ${
                      selected.id === p.id
                        ? "border-[#96E75B] bg-[#96E75B]/40"
                        : "border-[#4A5048]"
                    }`}
                  />
                  <span className="font-mono font-bold text-sm text-[#F2F5F2]">{p.label}</span>
                  <span className="ml-auto text-xs text-[#96E75B] font-semibold">
                    {priceLabel(p.usd)}
                  </span>
                  <span className="text-[10px] text-[#7E887E]">{p.note}</span>
                </button>
              ))}
            </div>

            <div className="text-[11px] text-[#7E887E] space-y-1">
              <div>✓ Net taker flow &amp; nominal alert terbuka</div>
              <div>✓ Sinyal pump <b>terbaru terlihat utuh</b> — simbol &amp; harga sinyal &lt;24 jam; tamu hanya melihat versi buram dan baru terbuka setelah 24 jam</div>
              <div>✓ Bedah AI per token</div>
              <div>✓ Data khusus Pro ditahan di server untuk mode tamu — bukan sekadar disembunyikan</div>
              {mode === "sol" && selected.usd > 0 && (
                <div>✓ Konversi SOL live saat order dibuat + kode unik &lt; 0.0001 SOL agar terdeteksi otomatis</div>
              )}
            </div>

            <Button
              type="button"
              onClick={pay}
              disabled={ctaDisabled}
              className="w-full h-11 bg-[#E2E5E0] text-[#070807] hover:bg-white font-bold font-mono tracking-wide disabled:opacity-60"
            >
              {ctaLabel}
            </Button>
            <p className="text-center text-[10px] text-[#7E887E]">
              {!paymentKnown
                ? "Metode pembayaran harus terverifikasi dari server sebelum pembayaran dibuka."
                : mode === "sol"
                  ? "Solana mainnet · Pro menempel pada cookie browser ini · Tidak ada perpanjangan otomatis"
                  : "Simulasi lokal: aktivasi langsung tanpa transaksi Solana nyata."}
            </p>
            {paymentError && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setInfoLoading(true);
                  setPaymentError(false);
                  setPayment(null);
                  setPaymentReloadKey((k) => k + 1);
                }}
                className="mx-auto block text-[11px] font-semibold text-[#96E75B] underline decoration-dotted underline-offset-4 transition-colors hover:text-[#B4F57E]"
              >
                Muat ulang info pembayaran
              </button>
            )}
            {adminConfigured && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPhase("admin");
                }}
                className="mx-auto block text-[11px] text-[#7E887E] underline decoration-dotted underline-offset-4 transition-colors hover:text-[#96E75B]"
              >
                Admin? Masuk dengan kode
              </button>
            )}
          </>
        )}

        {phase === "admin" && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[#2A302A] bg-[#070807] px-4 py-3">
              <label
                htmlFor="wg-admin-code"
                className="text-[10px] tracking-widest text-[#8A928A]"
              >
                KODE ADMIN
              </label>
              <input
                id="wg-admin-code"
                type="password"
                value={adminCode}
                onChange={(e) => setAdminCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitAdmin();
                }}
                autoComplete="current-password"
                autoFocus
                placeholder="Masukkan kode admin"
                className="mt-2 w-full rounded-md border border-[#2A302A] bg-[#0E110E] px-3 py-2 font-mono text-sm text-[#F2F5F2] outline-none transition-colors placeholder:text-[#7E887E] focus:border-[#96E75B]/70"
              />
            </div>
            <p className="text-[11px] leading-relaxed text-[#8A928A]">
              Admin tidak membayar. Kode yang benar menerbitkan akses Pro jangka
              panjang khusus untuk browser ini.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                onClick={() => void submitAdmin()}
                disabled={adminBusy || !adminCode.trim()}
                className="flex-1 bg-[#E2E5E0] text-[#070807] hover:bg-white font-bold font-mono disabled:opacity-60"
              >
                {adminBusy ? "MEMERIKSA…" : "MASUK ADMIN"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setAdminCode("");
                  setPhase("plans");
                }}
                className="border-[#2A302A] bg-transparent text-[#C8D0C8] hover:bg-[#1A1E1A] font-mono"
              >
                KEMBALI
              </Button>
            </div>
          </div>
        )}

        {phase === "order" && order && (
          <div className="space-y-3">
            {orderExpired && (
              <div className="rounded-lg border border-[#F2555A]/50 bg-[#F2555A]/10 px-4 py-3 text-xs font-bold text-[#F2555A]" role="alert">
                ⛔ ORDER KEDALUWARSA — JANGAN TRANSFER KE ALAMAT INI.
                <span className="mt-0.5 block font-normal text-red-200/80">
                  Instruksi salin dinonaktifkan. Bila transfer dilakukan sebelum deadline, verifikasi signature-nya di bawah.
                </span>
              </div>
            )}
            <div className={`rounded-lg border border-[#2A302A] bg-[#070807] px-4 py-3${orderExpired ? " opacity-50" : ""}`}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] tracking-widest text-[#8A928A]">{orderExpired ? "JUMLAH ORDER (KEDALUWARSA)" : "KIRIM TEPAT"}</span>
                <span className={`font-mono text-xs ${orderExpired || remaining < 60 ? "text-[#F2555A]" : "text-[#F2C94C]"}`}>
                  ⏱ {formatCountdown(remaining)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="font-mono text-2xl font-extrabold text-[#96E75B]">
                  {order.amountLabel} SOL
                </span>
                <button
                  type="button"
                  onClick={() => void copy(order.amountLabel, "amount")}
                  disabled={orderExpired}
                  className="rounded border border-[#2A302A] px-2 py-2 text-[10px] font-mono text-[#C8D0C8] hover:border-[#96E75B]/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {copied === "amount" ? "TERSALIN ✓" : "SALIN JUMLAH"}
                </button>
              </div>
            </div>

            <div className={`rounded-lg border border-[#2A302A] bg-[#070807] px-4 py-3${orderExpired ? " opacity-50" : ""}`}>
              <div className="text-[10px] tracking-widest text-[#8A928A]">KE ALAMAT SOLANA</div>
              <div className="mt-1 break-all font-mono text-xs leading-relaxed text-[#F2F5F2]">
                {order.address}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copy(order.address, "address")}
                  disabled={orderExpired}
                  className="rounded border border-[#2A302A] px-2 py-2 text-[10px] font-mono text-[#C8D0C8] hover:border-[#96E75B]/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {copied === "address" ? "TERSALIN ✓" : "SALIN ALAMAT"}
                </button>
                {!orderExpired && (
                  <a
                    href={`solana:${order.address}?amount=${encodeURIComponent(order.amountLabel)}&label=${encodeURIComponent("WhaleGlass Pro")}&message=${encodeURIComponent(`WhaleGlass Pro order ${order.orderId}`)}`}
                    className="rounded border border-[#96E75B]/50 px-2 py-2 text-[10px] font-mono text-[#96E75B] hover:bg-[#96E75B]/10"
                  >
                    BUKA DI WALLET ↗
                  </a>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#8A928A]">
              <span className="tracking-widest">ID ORDER</span>
              <span className="break-all font-mono text-[#C8D0C8]">{order.orderId}</span>
              <button
                type="button"
                onClick={() => void copy(order.orderId, "orderid")}
                className="rounded border border-[#2A302A] px-2 py-1.5 font-mono text-[#C8D0C8] hover:border-[#96E75B]/60"
              >
                {copied === "orderid" ? "TERSALIN ✓" : "SALIN"}
              </button>
              <span className="basis-full">Simpan ID ini bila perlu menghubungi admin soal pembayaran.</span>
            </div>

            <div className="space-y-1 text-[11px] leading-relaxed text-[#8A928A]">
              <div>• Hanya <b className="text-[#F2F5F2]">SOL native di Solana mainnet</b>.</div>
              <div>• Jumlah yang <b className="text-[#F2F5F2]">diterima alamat</b> harus persis {order.amountLabel} SOL — perhatikan fee penarikan dari exchange.</div>
              <div>• Status diperiksa otomatis tiap 8 detik selama modal terbuka. Modal boleh ditutup untuk membuka wallet — order tersimpan di browser ini dan pengecekan lanjut saat modal dibuka lagi.</div>
            </div>

            <div className="flex items-center gap-2 rounded-lg bg-[#96E75B]/10 px-3 py-2 text-xs text-[#C8D0C8]" aria-live="polite">
              <span className={checking ? "animate-pulse" : ""}>◌</span>
              <span>
                {remaining <= 0
                  ? "Waktu order habis — memeriksa status akhir…"
                  : checking
                    ? "Memeriksa blockchain Solana…"
                    : "Menunggu transfer masuk dan terkonfirmasi…"}
                {lastChecked != null && !checking && (
                  <span className="text-[#8A928A]"> · terakhir dicek {new Date(lastChecked * 1000).toLocaleTimeString("id-ID")}</span>
                )}
              </span>
            </div>

            <div className="rounded-lg border border-[#2A302A] bg-[#070807] px-3 py-2">
              <label htmlFor="wg-sol-signature" className="text-[10px] tracking-widest text-[#8A928A]">
                SUDAH TRANSFER TAPI BELUM TERDETEKSI?
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="wg-sol-signature"
                  value={txSignature}
                  onChange={(e) => setTxSignature(e.target.value)}
                  placeholder="Tempel signature transaksi Solana"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-md border border-[#2A302A] bg-[#0E110E] px-2 py-2 font-mono text-[11px] text-[#F2F5F2] outline-none placeholder:text-[#7E887E] focus:border-[#96E75B]/70"
                />
                <Button
                  type="button"
                  onClick={() => void checkOrder(txSignature)}
                  disabled={checking || !txSignature.trim()}
                  className="bg-[#1A1E1A] text-[#F2F5F2] hover:bg-[#242924] font-mono text-[11px] disabled:opacity-50"
                >
                  VERIFIKASI
                </Button>
              </div>
              <p className="mt-1 text-[10px] text-[#7E887E]">
                Signature dapat disalin dari riwayat wallet atau Solana explorer.
              </p>
            </div>

            <div className="flex gap-2">
              <Button
                type="button"
                onClick={() => void checkOrder()}
                disabled={checking}
                className="flex-1 bg-[#E2E5E0] text-[#070807] hover:bg-white font-bold font-mono disabled:opacity-60"
              >
                {checking ? "MEMERIKSA…" : "SAYA SUDAH TRANSFER — CEK"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={changePlan}
                className="border-[#2A302A] bg-transparent text-[#C8D0C8] hover:bg-[#1A1E1A] font-mono"
              >
                GANTI PAKET
              </Button>
            </div>
            <p className="text-center text-[10px] text-[#7E887E]">
              Order tersimpan di browser ini (termasuk jendela pemeriksaan ulang setelah
              deadline), jadi modal boleh ditutup saat membuka wallet — buka lagi untuk
              melanjutkan pengecekan. Jangan transfer setelah timer habis.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
