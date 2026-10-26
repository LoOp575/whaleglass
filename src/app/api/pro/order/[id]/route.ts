import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { ensurePaymentGuards, isUniqueViolation } from "@/lib/market/payment-db";
import { planById } from "@/lib/market/plans";
import {
  ORDER_CLAIM_COOKIE,
  PRO_COOKIE,
  hasOrderClaim,
  resolvePlans,
  secureCookieOptions,
  signProCookie,
  verifyProCookie,
} from "@/lib/market/pro";
import {
  fetchSolTransferBySignature,
  fetchSolTransfers,
  findSolPayment,
  formatSol,
  type SolTransfer,
} from "@/lib/market/solana";
import { pushEvent } from "@/lib/market/store";

export const dynamic = "force-dynamic";

// Throttle cek Solana RPC per order (klien polling tiap 8 dtk; instance lain
// punya map sendiri — cukup untuk menahan spam, bukan gerbang keamanan).
const g = globalThis as unknown as {
  __wg_payCheck?: Map<string, number>;
  __wg_sigCheck?: Map<string, number[]>;
};
const lastCheck = (g.__wg_payCheck ??= new Map());
const directChecks = (g.__wg_sigCheck ??= new Map());
const CHECK_GAP_MS = 8_000;
const DIRECT_CHECK_WINDOW_MS = 60_000;
const DIRECT_CHECK_MAX = 6;
const RECONCILE_WINDOW_SEC = 7 * 24 * 3600;

function allowDirectSignatureCheck(orderId: string): boolean {
  const nowMs = Date.now();
  const hits = (directChecks.get(orderId) ?? []).filter(
    (t) => nowMs - t < DIRECT_CHECK_WINDOW_MS
  );
  if (hits.length >= DIRECT_CHECK_MAX) {
    directChecks.set(orderId, hits);
    return false;
  }
  hits.push(nowMs);
  directChecks.set(orderId, hits);
  return true;
}

type PaymentIntentRow = Awaited<ReturnType<typeof db.paymentIntent.findUnique>>;

async function grant(planId: string, until: number): Promise<boolean> {
  const value = signProCookie(until, planId);
  if (!value) return false;
  const jar = await cookies();
  jar.set(PRO_COOKIE, value, secureCookieOptions(until - Math.floor(Date.now() / 1000)));
  return true;
}

function trackPaySuccess(planId: string, now: number) {
  pushEvent({ name: "pay_success", meta: planId, path: "/", ts: now });
  db.trackEvent
    .create({ data: { name: "pay_success", meta: planId, path: "/", ts: now } })
    .catch(() => {});
}

/**
 * Status order + verifikasi on-demand.
 *
 * OrderId hanya identitas status, bukan kredensial klaim: cookie Pro hanya
 * diterbitkan untuk browser yang memiliki cookie kepemilikan bertanda
 * tangan dari saat order dibuat. Order kedaluwarsa tetap direkonsiliasi:
 * transfer yang masuk sebelum deadline menjadi paid; transfer setelah
 * deadline dicatat paid_late untuk penanganan manual, bukan otomatis Pro.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const now = Math.floor(Date.now() / 1000);
  const requestedSignature = new URL(req.url).searchParams.get("signature")?.trim() || null;

  let intent: PaymentIntentRow;
  try {
    await ensurePaymentGuards();
    intent = await db.paymentIntent.findUnique({ where: { id } });
  } catch {
    return NextResponse.json({ ok: false, error: "db-unavailable" }, { status: 503 });
  }
  if (!intent) return NextResponse.json({ ok: false, error: "not-found" }, { status: 404 });

  const plan = planById(resolvePlans(), intent.plan);
  const jar = await cookies();
  const existing = verifyProCookie(jar.get(PRO_COOKIE)?.value, now);
  const claimable = hasOrderClaim(jar.get(ORDER_CLAIM_COOKIE)?.value, id, now);

  const paidResponse = async (row: NonNullable<PaymentIntentRow>) => {
    const baseUntil = (row.paidTs ?? now) + plan.hours * 3600;
    let proUntil = existing && existing.until > now ? existing.until : null;

    if (claimable && baseUntil > now && baseUntil >= (existing?.until ?? 0)) {
      proUntil = (await grant(plan.id, baseUntil)) ? baseUntil : null;
    } else if (claimable && baseUntil > now && !proUntil) {
      proUntil = baseUntil;
    }

    return NextResponse.json({
      ok: true,
      status: "paid",
      plan: plan.id,
      pro_until: proUntil,
      claimable,
      ...(row.signature ? { signature: row.signature } : {}),
    });
  };

  if (intent.status === "paid" && intent.paidTs) return paidResponse(intent);

  if (intent.status === "paid_late") {
    return NextResponse.json({
      ok: true,
      status: "paid_late",
      plan: plan.id,
      pro_until: existing?.until ?? null,
      claimable: false,
      signature: intent.signature || undefined,
      hint: "Transfer tiba setelah order kedaluwarsa dan memerlukan penanganan admin",
    });
  }

  const reconcilable =
    (intent.status === "pending" || intent.status === "expired") &&
    !intent.signature &&
    (!!requestedSignature || now <= intent.expiresTs + RECONCILE_WINDOW_SEC);

  let check = "throttled";
  const validRequestedSignature =
    requestedSignature && /^[1-9A-HJ-NP-Za-km-z]{32,128}$/.test(requestedSignature)
      ? requestedSignature
      : null;
  if (requestedSignature && !validRequestedSignature) check = "invalid-signature";

  const last = lastCheck.get(id) ?? 0;
  const mayCheck =
    reconcilable &&
    (validRequestedSignature
      ? allowDirectSignatureCheck(id)
      : Date.now() - last >= CHECK_GAP_MS);

  if (mayCheck) {
    lastCheck.set(id, Date.now());
    try {
      const sinceMs = intent.createdAt.getTime() - 5 * 60_000;
      let txs: SolTransfer[];
      if (validRequestedSignature) {
        const direct = await fetchSolTransferBySignature(intent.address, validRequestedSignature);
        txs = direct ? [direct] : [];
        check = direct ? "done" : "signature-not-found";
      } else {
        txs = await fetchSolTransfers(intent.address, sinceMs, {
          maxTransactions: 100,
          maxPages: 5,
        });
        check = "done";
      }

      const usedRows = await db.paymentIntent.findMany({
        where: {
          id: { not: id },
          status: { in: ["paid", "paid_late"] },
          signature: { not: "" },
        },
        select: { signature: true },
      });
      const usedSignatures = new Set(usedRows.map((r) => r.signature));
      const deadlineMs = intent.expiresTs * 1000 + 999;
      const onTime = findSolPayment(txs, {
        lamports: intent.amountLamports,
        sinceMs,
        untilMs: deadlineMs,
        usedSignatures,
      });
      const late = onTime
        ? undefined
        : findSolPayment(txs, {
            lamports: intent.amountLamports,
            sinceMs,
            usedSignatures,
          });
      const match = onTime ?? late;

      if (match) {
        const nextStatus = onTime ? "paid" : "paid_late";
        let updated = 0;
        try {
          const upd = await db.paymentIntent.updateMany({
            where: {
              id,
              status: { in: ["pending", "expired"] },
              signature: "",
            },
            data: { status: nextStatus, signature: match.signature, paidTs: now },
          });
          updated = upd.count;
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          check = "signature-used";
        }

        if (updated === 1 && nextStatus === "paid") {
          trackPaySuccess(plan.id, now);
          if (!claimable) {
            return NextResponse.json({
              ok: true,
              status: "paid",
              plan: plan.id,
              pro_until: existing?.until ?? null,
              claimable: false,
              signature: match.signature,
            });
          }

          // Pembelian saat Pro masih aktif menumpuk dari sisa masa berjalan.
          const until = Math.max(existing?.until ?? 0, now) + plan.hours * 3600;
          const granted = await grant(plan.id, until);
          return NextResponse.json({
            ok: true,
            status: "paid",
            plan: plan.id,
            pro_until: granted ? until : null,
            claimable: true,
            signature: match.signature,
          });
        }

        if (updated === 1 && nextStatus === "paid_late") {
          return NextResponse.json({
            ok: true,
            status: "paid_late",
            plan: plan.id,
            pro_until: existing?.until ?? null,
            claimable: false,
            signature: match.signature,
            hint: "Transfer tiba setelah order kedaluwarsa dan memerlukan penanganan admin",
          });
        }

        if (updated === 0 && check !== "signature-used") {
          const fresh = await db.paymentIntent.findUnique({ where: { id } });
          if (fresh?.status === "paid" && fresh.paidTs) return paidResponse(fresh);
          if (fresh?.status === "paid_late") {
            return NextResponse.json({
              ok: true,
              status: "paid_late",
              plan: plan.id,
              pro_until: existing?.until ?? null,
              claimable: false,
              signature: fresh.signature || undefined,
            });
          }
        }
      }
    } catch {
      check = "unavailable"; // RPC/DB sementara gagal — klien tetap polling
    }
  }

  if (intent.status === "expired" || (intent.status === "pending" && intent.expiresTs < now)) {
    if (intent.status === "pending") {
      await db.paymentIntent
        .updateMany({ where: { id, status: "pending" }, data: { status: "expired" } })
        .catch(() => {});
    }
    return NextResponse.json({
      ok: true,
      status: "expired",
      plan: plan.id,
      claimable,
      check,
    });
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
    claimable,
    check,
  });
}
