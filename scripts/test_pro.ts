/**
 * Test murni monetisasi Pro (tanpa jaringan/DB):
 *  npx tsx scripts/test_pro.ts
 *
 * Menutup regresi paling berbahaya:
 *  - cookie Pro format lama / ditempa manual harus ditolak
 *  - pencocokan pembayaran TRC20 harus jumlah PERSIS & txid tak bisa dobel
 */
import assert from "node:assert/strict";
import {
  paymentMode,
  resolvePlans,
  signProCookie,
  verifyProCookie,
} from "../src/lib/market/pro";
import {
  USDT_TRC20_CONTRACT,
  amountToSun,
  findPaymentTx,
  parseTronGridTransfers,
} from "../src/lib/market/tron";

// Fungsi pro.ts membaca env saat dipanggil (bukan saat import), jadi urutan ini aman.
process.env.WG_PRO_SECRET = "test-pro-secret";
process.env.WG_PRICE_PRO_1D = "3.5";
process.env.WG_PAYMENT_MODE = "usdt";
process.env.WG_TRC20_ADDRESS = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const now = Math.floor(Date.now() / 1000);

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

test("override harga & mode pembayaran dari env", () => {
  assert.equal(paymentMode(), "usdt");
  assert.equal(resolvePlans().find((p) => p.id === "pro_1d")?.usd, 3.5);
});

test("konversi USDT ke unit terkecil", () => {
  assert.equal(amountToSun(2.001), "2001000");
  assert.equal(amountToSun(5.099), "5099000");
});

const address = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const fixture = {
  data: [
    {
      transaction_id: "tx-benar",
      from: "TPengirim",
      to: address,
      value: "2042000",
      block_timestamp: 1_800_000_000_000,
      token_info: { address: USDT_TRC20_CONTRACT },
    },
    {
      transaction_id: "tx-token-lain",
      from: "TPengirim",
      to: address,
      value: "2042000",
      block_timestamp: 1_800_000_000_000,
      token_info: { address: "TKontrakLain" },
    },
    {
      transaction_id: "tx-rusak",
      from: "TPengirim",
      to: address,
      value: "bukan-angka",
      block_timestamp: 1_800_000_000_000,
      token_info: { address: USDT_TRC20_CONTRACT },
    },
  ],
};

test("parser TronGrid hanya menerima USDT resmi yang valid", () => {
  const txs = parseTronGridTransfers(fixture);
  assert.equal(txs.length, 1);
  assert.equal(txs[0]?.txid, "tx-benar");
});

test("matcher menemukan jumlah persis", () => {
  const txs = parseTronGridTransfers(fixture);
  const match = findPaymentTx(txs, {
    to: address,
    amountUsd: 2.042,
    sinceMs: 1_799_999_000_000,
    usedTxids: new Set(),
  });
  assert.equal(match?.txid, "tx-benar");
});

test("matcher menolak selisih satu sen terkecil & txid bekas", () => {
  const txs = parseTronGridTransfers(fixture);
  assert.equal(
    findPaymentTx(txs, {
      to: address,
      amountUsd: 2.043,
      sinceMs: 0,
      usedTxids: new Set(),
    }),
    undefined
  );
  assert.equal(
    findPaymentTx(txs, {
      to: address,
      amountUsd: 2.042,
      sinceMs: 0,
      usedTxids: new Set(["tx-benar"]),
    }),
    undefined
  );
});

test("matcher menolak TX sebelum order dibuat", () => {
  const txs = parseTronGridTransfers(fixture);
  assert.equal(
    findPaymentTx(txs, {
      to: address,
      amountUsd: 2.042,
      sinceMs: 1_800_000_000_001,
      usedTxids: new Set(),
    }),
    undefined
  );
});

console.log(`\n${passed} test lolos`);
