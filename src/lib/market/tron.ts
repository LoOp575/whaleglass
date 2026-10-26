/**
 * Verifikasi pembayaran USDT-TRC20 via TronGrid (publik, tanpa akun user).
 *
 * Pola PumpGlass: user mengirim jumlah UNIK (harga + ekor acak 3 desimal)
 * ke alamat tetap; server mencocokkan transfer masuk dengan jumlah persis
 * itu. Ekor unik = sidik jari order; txid yang sudah terpakai tidak bisa
 * dipakai dua kali (disimpan di PaymentIntent).
 *
 * Fungsi parse & match MURNI (bisa diunit-test tanpa jaringan —
 * scripts/test_pro.ts). Fetch memakai endpoint v1 TronGrid; API key
 * opsional (TRONGRID_API_KEY) menaikkan rate limit.
 */

export const USDT_TRC20_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const TRONGRID = "https://api.trongrid.io";

export interface UsdtTransfer {
  txid: string;
  from: string;
  to: string;
  amountSun: string; // unit terkecil USDT (6 desimal) sebagai string
  tsMs: number;
}

/** USDT 6 desimal: 2.137 → "2137000". */
export function amountToSun(usd: number): string {
  return String(Math.round(usd * 1_000_000));
}

/** Parse respons TronGrid /transactions/trc20 (murni, defensif). */
export function parseTronGridTransfers(json: unknown): UsdtTransfer[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: UsdtTransfer[] = [];
  for (const raw of data) {
    const t = raw as Record<string, unknown>;
    const info = (t.token_info ?? {}) as Record<string, unknown>;
    if (info.address !== USDT_TRC20_CONTRACT) continue; // hanya USDT resmi
    const txid = typeof t.transaction_id === "string" ? t.transaction_id : "";
    const from = typeof t.from === "string" ? t.from : "";
    const to = typeof t.to === "string" ? t.to : "";
    const value = typeof t.value === "string" ? t.value : "";
    const tsMs = typeof t.block_timestamp === "number" ? t.block_timestamp : 0;
    if (!txid || !to || !/^\d+$/.test(value)) continue;
    out.push({ txid, from, to, amountSun: value, tsMs });
  }
  return out;
}

/**
 * Cari transfer yang membayar satu order: penerima & jumlah PERSIS sama,
 * tidak lebih tua dari sinceMs, txid belum dipakai order lain.
 */
export function findPaymentTx(
  txs: UsdtTransfer[],
  opts: { to: string; amountUsd: number; sinceMs: number; usedTxids: ReadonlySet<string> }
): UsdtTransfer | undefined {
  const want = amountToSun(opts.amountUsd);
  return txs.find(
    (t) => t.to === opts.to && t.amountSun === want && t.tsMs >= opts.sinceMs && !opts.usedTxids.has(t.txid)
  );
}

/** Ambil transfer USDT masuk terakhir untuk alamat penerima. Throw bila gagal. */
export async function fetchUsdtTransfers(
  address: string,
  limit = 50,
  sinceMs?: number
): Promise<UsdtTransfer[]> {
  const since = sinceMs && sinceMs > 0 ? `&min_timestamp=${Math.floor(sinceMs)}` : "";
  const url =
    `${TRONGRID}/v1/accounts/${address}/transactions/trc20` +
    `?limit=${limit}&only_to=true&only_confirmed=true&contract_address=${USDT_TRC20_CONTRACT}${since}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = process.env.TRONGRID_API_KEY?.trim();
  if (key) headers["TRON-PRO-API-KEY"] = key;
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`trongrid ${res.status}`);
  return parseTronGridTransfers(await res.json());
}
