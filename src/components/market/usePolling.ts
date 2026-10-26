"use client";

import { useEffect, useRef } from "react";

export type PollCallback = (signal: AbortSignal) => void | Promise<void>;

/**
 * Polling UI yang aman:
 * - request baru tidak ditumpuk saat request sebelumnya belum selesai;
 * - tab tersembunyi tidak memicu fetch berkala;
 * - tab yang kembali terlihat langsung refresh sekali;
 * - unmount/ganti dependensi membatalkan fetch yang sedang berjalan.
 */
export function usePolling(
  callback: PollCallback,
  intervalMs: number,
  deps: readonly unknown[] = [],
  enabled = true
): void {
  const callbackRef = useRef(callback);

  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    let alive = true;
    let inFlight = false;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const run = async () => {
      if (!alive || inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      inFlight = true;
      controller = new AbortController();
      try {
        await callbackRef.current(controller.signal);
      } catch {
        // Callback menangani error fetch masing-masing; hook hanya menjaga
        // agar kegagalan tidak menjadi unhandled rejection dari timer.
      } finally {
        if (controller?.signal.aborted) controller = null;
        inFlight = false;
      }
    };

    const startTimer = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => void run(), intervalMs);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void run();
        startTimer();
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    void run();
    startTimer();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer) clearInterval(timer);
      controller?.abort();
    };
    // Dependensi sengaja diteruskan pemanggil agar polling dapat restart
    // saat simbol/tab/reload berubah; callback terbaru dibaca lewat ref.
  }, [enabled, intervalMs, ...deps]);
}
