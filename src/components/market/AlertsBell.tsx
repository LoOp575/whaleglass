"use client";

/**
 * AlertsBell — bel notifikasi whale ala PumpGlass timeline:
 * - Polling /api/alerts tiap 15 dtk
 * - Badge unread + panel feed (Sheet)
 * - Notifikasi browser (opt-in)
 * - Nominal USD whale entry dikunci untuk tamu (paywall server-side tetap sumber kebenaran)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import Receipt from "./Receipt";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";
import { usePolling } from "./usePolling";

export interface AlertRow {
  id: string;
  symbol: string;
  type:
    | "whale_flip_long"
    | "whale_flip_short"
    | "whale_add"
    | "whale_cut"
    | "whale_entry"
    | "whale_print"
    | "whale_liq"
    | "whale_extreme_long"
    | "whale_extreme_short";
  text: string;
  side: "long" | "short" | "";
  usd: number | null;
  /** true bila server menahan nominal presisi untuk tamu (paywall). */
  usdLocked?: boolean;
  price: number;
  ts: number;
}

const STYLE: Record<string, { icon: string; cls: string; label: string }> = {
  whale_flip_long: { icon: "⟳▲", cls: "text-[#96E75B]", label: "Flip Long" },
  whale_flip_short: { icon: "⟳▼", cls: "text-[#F2555A]", label: "Flip Short" },
  whale_add: { icon: "▲", cls: "text-[#96E75B]", label: "Tambah Long" },
  whale_cut: { icon: "▼", cls: "text-[#F2555A]", label: "Pangkas Long" },
  whale_entry: { icon: "⚡", cls: "text-[#E7C75B]", label: "Net Taker Flow" },
  whale_print: { icon: "◆", cls: "", label: "Cetakan Besar" }, // warna ikut side
  whale_liq: { icon: "✖", cls: "", label: "Likuidasi" },
  whale_extreme_long: { icon: "▲▲", cls: "text-[#96E75B]", label: "Ekstrem Long" },
  whale_extreme_short: { icon: "▼▼", cls: "text-[#F2555A]", label: "Ekstrem Short" },
};

function styleOf(r: AlertRow) {
  const st = STYLE[r.type] ?? STYLE.whale_entry;
  // print & likuidasi diwarnai sesuai arah sinyalnya
  if (r.type === "whale_print" || r.type === "whale_liq") {
    const long = r.side === "long";
    // likuidasi LONG = merah (bearish), likuidasi SHORT = hijau
    const green = r.type === "whale_print" ? long : !long;
    return { ...st, cls: green ? "text-[#96E75B]" : "text-[#F2555A]" };
  }
  return st;
}

export default function AlertsBell({
  onOpenToken,
  pro,
  onUnlockPro,
  demoAllowed = false,
}: {
  onOpenToken: (s: string) => void;
  pro: boolean;
  onUnlockPro: () => void;
  /** Tombol alert demo hanya tampil di mode pembayaran demo/lokal. */
  demoAllowed?: boolean;
}) {
  const [rows, setRows] = useState<AlertRow[]>([]);
  const [open, setOpen] = useState(false);
  const [seenTs, setSeenTs] = useState(0);
  const [perm, setPerm] = useState<string>("default");
  const [sending, setSending] = useState(false);
  const [struk, setStruk] = useState<string | null>(null); // id alert dgn struk terbuka
  const maxTs = useRef(0);
  const primed = useRef(false);
  const loadInFlight = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    try {
      const res = await fetch("/api/alerts", { cache: "no-store", signal });
      if (!res.ok) return;
      const data = (await res.json()) as { rows: AlertRow[] };
      if (signal?.aborted) return;
      setRows(data.rows ?? []);
      const top = data.rows?.[0]?.ts ?? 0;
      if (top > maxTs.current) {
        // notify hanya untuk alert baru SETELAH halaman terbuka (bukan load pertama)
        if (primed.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
          const a = data.rows[0];
          try {
            new Notification(`🐋 ${a.symbol} — whale alert`, { body: a.text });
          } catch {
            /* ignore */
          }
        }
        maxTs.current = top;
      }
      primed.current = true;
    } catch {
      /* offline — coba lagi di tick berikutnya */
    } finally {
      loadInFlight.current = false;
    }
  }, []);

  usePolling((signal) => load(signal), 15_000, [load]);

  useEffect(() => {
    const hydrate = window.setTimeout(() => {
      try {
        const v = parseInt(localStorage.getItem("wg_alerts_seen") || "0", 10);
        setSeenTs(v);
        if (typeof Notification !== "undefined") setPerm(Notification.permission);
      } catch {
        /* ignore */
      }
    }, 0);
    return () => window.clearTimeout(hydrate);
  }, []);

  const markSeen = () => {
    const now = Math.floor(Date.now() / 1000);
    setSeenTs(now);
    try {
      localStorage.setItem("wg_alerts_seen", String(now));
    } catch {
      /* ignore */
    }
  };

  const unread = rows.filter((r) => r.ts > seenTs).length;

  const askPermission = async () => {
    if (typeof Notification === "undefined") return;
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p === "granted") {
        new Notification("🐋 WhaleGlass", { body: "Notifikasi whale aktif. Alert baru akan muncul di sini." });
      }
    } catch {
      /* ignore */
    }
  };

  const sendDemo = async () => {
    setSending(true);
    try {
      track("alert_demo", "bell");
      await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo: true }),
      });
      await load();
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) markSeen();
      }}
    >
      <SheetTrigger asChild>
        <button
          aria-label={`Alert whale${unread ? ` — ${unread} baru` : ""}`}
          className="relative flex items-center justify-center rounded-lg border border-[#2A302A] bg-[#0E110E] px-2.5 py-1.5 text-sm text-[#F2F5F2] hover:border-[#96E75B]/50 transition-colors"
        >
          🔔
          {unread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#96E75B] px-1 text-[10px] font-bold text-[#070807]">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="w-full sm:max-w-md bg-[#0A0C0A] border-[#1E231E] text-[#F2F5F2] font-mono p-0 flex flex-col"
      >
        <SheetHeader className="border-b border-[#1E231E] px-4 py-3">
          <SheetTitle className="text-sm font-bold flex items-center gap-2">
            🔔 Alert Whale
            <span className="text-[10px] font-normal text-[#7E887E]">· auto-refresh 15 dtk</span>
          </SheetTitle>
          <SheetDescription className="text-[11px] text-[#8A928A]">
            Flip posisi · gerak tajam · net taker flow (nominal USD khusus Pro).
          </SheetDescription>
        </SheetHeader>

        <div className="px-4 py-2 border-b border-[#1E231E] flex items-center gap-2">
          {perm !== "granted" ? (
            <button
              onClick={askPermission}
              className="rounded border border-[#2A302A] px-2.5 py-1 text-[11px] text-[#8A928A] hover:text-[#F2F5F2] hover:border-[#96E75B]/50 transition-colors"
            >
              🔔 Aktifkan notifikasi browser
            </button>
          ) : (
            <span className="text-[11px] text-[#96E75B]">● Notifikasi browser aktif</span>
          )}
          {demoAllowed && (
            <button
              onClick={sendDemo}
              disabled={sending}
              className="ml-auto rounded border border-[#2A302A] px-2.5 py-1 text-[11px] text-[#8A928A] hover:text-[#F2F5F2] hover:border-[#E7C75B]/50 transition-colors disabled:opacity-50"
            >
              {sending ? "mengirim…" : "kirim alert uji (demo)"}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto wg-scroll px-3 py-2">
          {rows.length === 0 && (
            <div className="py-10 text-center text-[11px] text-[#7E887E]">
              Belum ada alert.
              <br />
              {demoAllowed
                ? "Scanner menunggu pemulihan rate-limit Binance — atau coba tombol demo di atas."
                : "Alert baru akan muncul di sini begitu scanner mendeteksi pergerakan whale."}
            </div>
          )}
          {rows.map((r) => {
            const st = styleOf(r);
            const isNew = r.ts > seenTs;
            const isUsd = (r.usd != null || r.usdLocked) && (r.type === "whale_entry" || r.type === "whale_print" || r.type === "whale_liq");
            return (
              <div
                key={r.id}
                className={`mb-1.5 rounded-lg border px-3 py-2 transition-colors ${
                  isNew ? "border-[#96E75B]/40 bg-[#96E75B]/5" : "border-[#1E231E] bg-[#0E110E]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold ${st.cls}`}>
                    {st.icon} {st.label}
                  </span>
                  <button
                    onClick={() => {
                      onOpenToken(r.symbol);
                      setOpen(false);
                    }}
                    className="rounded bg-[#1A1E1A] px-1.5 py-0.5 text-[10px] font-bold text-[#F2F5F2] hover:bg-[#96E75B] hover:text-[#070807] transition-colors"
                  >
                    {r.symbol}
                  </button>
                  <span className="ml-auto text-[10px] text-[#7E887E]">{timeAgo(r.ts)}</span>
                </div>
                <div className="mt-1 text-[11px] leading-relaxed text-[#C9CFC9]">
                  {r.text.startsWith("DEMO") ? (
                    <span className="text-[#E7C75B]">{r.text}</span>
                  ) : (
                    r.text
                  )}
                </div>
                <div className="mt-1 flex items-center gap-3 text-[10px] text-[#7E887E]">
                  {r.price > 0 && <span>harga {fmtPrice(r.price)}</span>}
                  {r.price > 0 && r.type !== "whale_liq" && (
                    <button
                      onClick={() => {
                        setStruk(struk === r.id ? null : r.id);
                        if (struk !== r.id) track("receipt_open", `bell@${r.symbol}`);
                      }}
                      className={`rounded border px-1.5 py-0.5 transition-colors ${
                        struk === r.id
                          ? "border-[#E7C75B]/60 bg-[#E7C75B]/10 text-[#E7C75B]"
                          : "border-[#2A302A] text-[#8A928A] hover:border-[#E7C75B]/50 hover:text-[#E7C75B]"
                      }`}
                      title="Bukti pergerakan: harga sejak alert, puncak searah, dan status target"
                    >
                      🧾 struk
                    </button>
                  )}
                  {isUsd && (
                    <span className="ml-auto">
                      {pro && r.usd != null ? (
                        <span className="font-bold text-[#96E75B]">{fmtUsd(r.usd)}</span>
                      ) : (
                        <button
                          onClick={() => {
                            track("unlock_click", `alert_entry@${r.symbol}`);
                            setOpen(false);
                            onUnlockPro();
                          }}
                          className="rounded border border-[#2A302A] px-2 py-1 font-bold text-[#8A928A] transition-colors hover:border-[#96E75B]/60 hover:text-[#96E75B]"
                          title="Nominal presisi khusus Pro — klik untuk membuka"
                        >
                          $••• 🔒 PRO
                        </button>
                      )}
                    </span>
                  )}
                </div>
                {struk === r.id && r.price > 0 && r.type !== "whale_liq" && (
                  <div className="mt-1.5">
                    <Receipt kind="whale" id={r.id} symbol={r.symbol} price={r.price} ts={r.ts} side={r.side} heightPx={60} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="border-t border-[#1E231E] px-4 py-2 text-[10px] text-[#7E887E]">
          Alert dihitung server-side dari scan berkelanjutan · demo tidak masuk basis data
        </div>
      </SheetContent>
    </Sheet>
  );
}
