import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { planById } from "@/lib/market/plans";
import { PRO_COOKIE, resolvePlans, signProCookie, verifyProCookie } from "@/lib/market/pro";
import { fetchSolTransfers, findSolPayment, formatSol } from "@/lib/market/solana";
import { pushEvent } from "@/lib/market/store";

export const dynamic = "force-dynamic";

// Throttle cek Solana RPC per order (klien polling tiap 8 dtk; instance lain
// punya map sendiri — cukup untuk menahan spam, bukan gerbang keamanan).
const g = globalThis as unknown as { __wg_payCheck?: Map<string, number> };
const lastCheck = (g.__wg_payCheck ??= new Map());
const CHECK_GAP_MS = 8_000;

async function grant(planId: string, until: number): Promise<boolean> {
  const value = signProCookie(until, planId);
  if (!value) return false;
  const jar = await cookies();
  jar.set(PRO_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(0, until - Math.floor(Date.now() / 1000)),
  });
  return true;
}

/**
 * Status order + verifikasi on-demand: polling klien adalah pemicunya
 * (tanpa cron khusus). Solana RPC gagal → tetap "pending"
 * (check: unavailable), tidak pernah 500. Sekali paid, signature terkunci
 * & cookie Pro diterbitkan.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const now = Math.floor(Date.now() / 1000);

  let intent;
  try {
    intent = await db.paymentIntent.findUnique({ where: { id } });
  } catch {
    return NextResponse.json({ ok: false, error: "db-unavailable" }, { status: 503 });
  }
  if (!intent) return NextResponse.json({ ok: false, error: "not-found" }, { status: 404 });

  const plan = planById(resolvePlans(), intent.plan);
  const jar = await cookies();
  const existing = verifyProCookie(jar.get(PRO_COOKIE)?.value, now);

  if (intent.status === "paid" && intent.paidTs) {
    const baseUntil = intent.paidTs + plan.hours * 3600;
    // Jangan pernah memperpendek Pro yang sedang berjalan (mis. hasil
    // penumpukan saat klaim pertama atau pembelian lain yang lebih panjang).
    const until = Math.max(existing?.until ?? 0, baseUntil);
    let proUntil = until > now ? until : null;
    if (baseUntil > now && baseUntil >= (existing?.until ?? 0)) {
      if (!(await grant(plan.id, baseUntil))) proUntil = null;
    }
    return NextResponse.json({ ok: true, status: "paid", plan: plan.id, pro_until: proUntil });
  }
  if (intent.status === "expired" || (intent.status === "pending" && intent.expiresTs < now)) {
    if (intent.status === "pending") {
      await db.paymentIntent
        .updateMany({ where: { id, status: "pending" }, data: { status: "expired" } })
        .catch(() => {});
    }
    return NextResponse.json({ ok: true, status: "expired", plan: plan.id });
  }

  // pending & masih berlaku → coba verifikasi (dithrottle)
  let check = "throttled";
  const last = lastCheck.get(id) ?? 0;
  if (Date.now() - last >= CHECK_GAP_MS) {
    lastCheck.set(id, Date.now());
    try {
      const sinceMs = intent.createdAt.getTime() - 5 * 60_000;
      const txs = await fetchSolTransfers(intent.address, sinceMs);
      const usedRows = await db.paymentIntent.findMany({
        where: { status: "paid", signature: { not: "" } },
        select: { signature: true },
      });
      const usedSignatures = new Set(usedRows.map((r) => r.signature));
      const match = findSolPayment(txs, {
        lamports: intent.amountLamports,
        sinceMs, // toleransi jam; jumlah unik tetap pelindung utama
        usedSignatures,
      });
      check = "done";
      if (match) {
        // klaim atomik: hanya transisi pending→paid pertama yang menang
        const upd = await db.paymentIntent.updateMany({
          where: { id, status: "pending" },
          data: { status: "paid", signature: match.signature, paidTs: now },
        });
        if (upd.count === 1) {
          // Pembelian saat Pro masih aktif menumpuk dari sisa masa berjalan.
          const until = Math.max(existing?.until ?? 0, now) + plan.hours * 3600;
          const granted = await grant(plan.id, until);
          pushEvent({ name: "pay_success", meta: plan.id, path: "/", ts: now });
          db.trackEvent
            .create({ data: { name: "pay_success", meta: plan.id, path: "/", ts: now } })
            .catch(() => {});
          return NextResponse.json({
            ok: true,
            status: "paid",
            plan: plan.id,
            pro_until: granted ? until : null,
            signature: match.signature,
          });
        }
      }
    } catch {
      check = "unavailable"; // Solana RPC tak terjangkau — klien tetap polling
    }
  }
  return NextResponse.json({
    ok: true,
    status: "pending",
    plan: plan.id,
    amountSol: formatSol(intent.amountLamports),
    amountLamports: intent.amountLamports,
    priceUsd: intent.priceUsd,
    solUsdRate: intent.solUsdRate,
    expiresTs: intent.expiresTs,
    check,
  });
}
