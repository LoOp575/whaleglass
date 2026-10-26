/**
 * Test murni monetisasi Pro (tanpa jaringan/DB):
 *  npx tsx scripts/test_pro.ts
 *
 * Menutup regresi paling berbahaya:
 *  - cookie Pro format lama / ditempa manual harus ditolak
 *  - kode admin hanya menerima nilai yang persis sama
 *  - pencocokan SOL harus exact di level lamports & signature tak bisa dobel
 */
import assert from "node:assert/strict";
import {
  ADMIN_PLAN,
  addOrderClaimCookie,
  adminConfigured,
  adminDurationDays,
  cronSecretConfigured,
  demoToolsAllowed,
  hasOrderClaim,
  paymentMode,
  resolvePlans,
  signProCookie,
  signTrialCookie,
  solAddress,
  verifyAdminCode,
  verifyCronSecret,
  verifyProCookie,
  verifyTrialCookie,
} from "../src/lib/market/pro";
import {
  extractSolTransfer,
  findSolPayment,
  formatSol,
  parseSignatureInfos,
  usdToLamports,
} from "../src/lib/market/solana";

// Fungsi pro.ts membaca env saat dipanggil (bukan saat import), jadi urutan ini aman.
process.env.WG_PRO_SECRET = "test-pro-secret";
process.env.WG_PRICE_PRO_1D = "3.5";
process.env.WG_PAYMENT_MODE = "sol";
process.env.WG_SOL_ADDRESS = "11111111111111111111111111111111";
process.env.WG_ADMIN_CODE = "kode-admin-rahasia-123";
process.env.WG_ADMIN_DAYS = "400";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const now = Math.floor(Date.now() / 1000);
const recipient = "11111111111111111111111111111111";

test("cookie bertanda tangan valid", () => {
  const raw = signProCookie(now + 3600, "pro_1d");
  assert.ok(raw);
  assert.deepEqual(verifyProCookie(raw, now), {
    until: now + 3600,
    plan: "pro_1d",
  });
});

test("cookie lama timestamp polos ditolak", () => {
  assert.equal(verifyProCookie("9999999999", now), null);
});

test("cookie yang diutak-atik ditolak", () => {
  const raw = signProCookie(now + 3600, "trial_1h")!;
  const parts = raw.split(".");
  parts[1] = String(now + 999_999);
  assert.equal(verifyProCookie(parts.join("."), now), null);
});

test("cookie kedaluwarsa ditolak walau tanda tangan benar", () => {
  const raw = signProCookie(now - 1, "pro_3d");
  assert.equal(verifyProCookie(raw, now), null);
});

test("penanda trial mempertahankan batas awal dan menolak pemalsuan", () => {
  const raw = signTrialCookie(now, now + 3600);
  assert.ok(raw);
  assert.deepEqual(verifyTrialCookie(raw), { start: now, until: now + 3600 });

  const forged = raw.replace(String(now + 3600), String(now + 86400));
  assert.equal(verifyTrialCookie(forged), null);
});

test("cookie kepemilikan order hanya menerima order yang dibuat browser itu", () => {
  const first = addOrderClaimCookie(null, "order123456", now);
  assert.ok(first);
  assert.equal(hasOrderClaim(first, "order123456", now), true);
  assert.equal(hasOrderClaim(first, "order999999", now), false);

  const second = addOrderClaimCookie(first, "order999999", now);
  assert.ok(second);
  assert.equal(hasOrderClaim(second, "order123456", now), true);
  assert.equal(hasOrderClaim(second, "order999999", now), true);
  assert.equal(hasOrderClaim(second, "order123456", now + 8 * 24 * 3600), false);
});

test("kode admin exact + cookie plan admin valid", () => {
  assert.equal(adminConfigured(), true);
  assert.equal(verifyAdminCode("kode-admin-rahasia-123"), true);
  assert.equal(verifyAdminCode("kode-admin-rahasia-124"), false);
  assert.equal(verifyAdminCode(123), false);
  assert.equal(adminDurationDays(), 400);

  const raw = signProCookie(now + 400 * 86_400, ADMIN_PLAN);
  assert.deepEqual(verifyProCookie(raw, now), {
    until: now + 400 * 86_400,
    plan: "admin",
  });
});

test("override harga, mode SOL, dan alamat dari env", () => {
  assert.equal(paymentMode(), "sol");
  assert.equal(solAddress(), recipient);
  assert.equal(resolvePlans().find((p) => p.id === "pro_1d")?.usd, 3.5);
});

test("konversi USD ke lamports dan format SOL eksak", () => {
  assert.equal(usdToLamports(2, 200).toString(), "10000000");
  assert.equal(usdToLamports(5, 200).toString(), "25000000");
  assert.equal(formatSol("10042123"), "0.010042123");
  assert.equal(formatSol("1000000000"), "1");
  assert.equal(formatSol("1500000000"), "1.5");
});

test("parser signature membuang TX gagal dan status processed", () => {
  const infos = parseSignatureInfos({
    result: [
      {
        signature: "sig-confirmed",
        err: null,
        blockTime: 1_800_000_000,
        confirmationStatus: "confirmed",
      },
      {
        signature: "sig-error",
        err: { InstructionError: [0, "Custom"] },
        blockTime: 1_800_000_000,
        confirmationStatus: "confirmed",
      },
      {
        signature: "sig-processed",
        err: null,
        blockTime: 1_800_000_000,
        confirmationStatus: "processed",
      },
    ],
  });
  assert.deepEqual(infos.map((i) => i.signature), ["sig-confirmed"]);
});

function transactionFixture(err: unknown = null) {
  return {
    result: {
      blockTime: 1_800_000_000,
      meta: {
        err,
        preBalances: [100_000_000, 500_000_000],
        postBalances: [89_995_000, 510_042_123],
      },
      transaction: {
        signatures: ["sig-benar"],
        message: {
          accountKeys: [
            { pubkey: "Pengirim111111111111111111111111111111" },
            { pubkey: recipient },
          ],
        },
      },
    },
  };
}

test("ekstraksi transfer memakai delta saldo penerima", () => {
  assert.deepEqual(extractSolTransfer(transactionFixture(), recipient), {
    signature: "sig-benar",
    lamports: "10042123",
    tsMs: 1_800_000_000_000,
  });
  assert.equal(
    extractSolTransfer(transactionFixture({ InstructionError: [0, "Custom"] }), recipient),
    null
  );
});

test("matcher menemukan lamports persis", () => {
  const tx = extractSolTransfer(transactionFixture(), recipient)!;
  const match = findSolPayment([tx], {
    lamports: "10042123",
    sinceMs: 1_799_999_000_000,
    usedSignatures: new Set(),
  });
  assert.equal(match?.signature, "sig-benar");
});

test("matcher menolak selisih satu lamport dan signature bekas", () => {
  const tx = extractSolTransfer(transactionFixture(), recipient)!;
  assert.equal(
    findSolPayment([tx], {
      lamports: "10042124",
      sinceMs: 0,
      usedSignatures: new Set(),
    }),
    undefined
  );
  assert.equal(
    findSolPayment([tx], {
      lamports: "10042123",
      sinceMs: 0,
      usedSignatures: new Set(["sig-benar"]),
    }),
    undefined
  );
});

test("matcher menolak TX sebelum order dibuat", () => {
  const tx = extractSolTransfer(transactionFixture(), recipient)!;
  assert.equal(
    findSolPayment([tx], {
      lamports: "10042123",
      sinceMs: 1_800_000_000_001,
      usedSignatures: new Set(),
    }),
    undefined
  );
});

test("matcher membedakan transfer tepat waktu dan terlambat", () => {
  const tx = extractSolTransfer(transactionFixture(), recipient)!;
  assert.equal(
    findSolPayment([tx], {
      lamports: "10042123",
      sinceMs: 0,
      untilMs: 1_799_999_999_999,
      usedSignatures: new Set(),
    }),
    undefined
  );
  assert.equal(
    findSolPayment([tx], {
      lamports: "10042123",
      sinceMs: 0,
      usedSignatures: new Set(),
    })?.signature,
    "sig-benar"
  );
});

test("alat demo publik hanya hidup pada mode demo non-Vercel", () => {
  assert.equal(demoToolsAllowed(), false); // mode awal test = sol
  process.env.WG_PAYMENT_MODE = "demo";
  delete process.env.VERCEL;
  assert.equal(demoToolsAllowed(), true);
  process.env.VERCEL = "1";
  assert.equal(demoToolsAllowed(), false);
  delete process.env.VERCEL;
  process.env.WG_PAYMENT_MODE = "sol";
});

test("secret cron bersifat transisi lalu wajib exact setelah dipasang", () => {
  delete process.env.WG_CRON_SECRET;
  assert.equal(cronSecretConfigured(), false);
  assert.equal(verifyCronSecret(null), true);

  process.env.WG_CRON_SECRET = "cron-secret-paling-kurang-16";
  assert.equal(cronSecretConfigured(), true);
  assert.equal(verifyCronSecret("cron-secret-paling-kurang-16"), true);
  assert.equal(verifyCronSecret("Bearer cron-secret-paling-kurang-16"), true);
  assert.equal(verifyCronSecret("Bearer cron-secret-yang-salah"), false);
  assert.equal(verifyCronSecret(null), false);
  delete process.env.WG_CRON_SECRET;
});

console.log(`\n${passed} test lolos`);
