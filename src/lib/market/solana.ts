/**
 * Verifikasi pembayaran SOL native via Solana JSON-RPC.
 *
 * Pola order sama seperti rel pembayaran sebelumnya: user mengirim jumlah
 * UNIK ke alamat tetap. Di Solana sidik jarinya dibuat pada level lamports
 * (1 SOL = 1.000.000.000 lamports), jadi pencocokan dilakukan persis pada
 * perubahan saldo akun penerima (postBalances - preBalances), bukan float.
 * Signature yang sudah terpakai tidak bisa membuka order kedua.
 *
 * Fungsi parse & match MURNI (bisa diunit-test tanpa jaringan —
 * scripts/test_pro.ts). RPC default mainnet publik; produksi disarankan
 * memakai endpoint khusus lewat SOLANA_RPC_URL (Helius/QuickNode/dll.)
 * karena RPC publik pelit rate-limit.
 */

export const LAMPORTS_PER_SOL = BigInt("1000000000");
const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

export interface SolTransfer {
  signature: string;
  lamports: string; // integer string — otoritatif untuk pencocokan persis
  tsMs: number;
}

export interface SignatureInfo {
  signature: string;
  blockTimeMs: number;
  confirmationStatus?: string;
}

export function solanaRpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL?.trim() ||
    process.env.WG_SOLANA_RPC_URL?.trim() ||
    DEFAULT_RPC
  );
}

/** Konversi harga USD ke lamports pada rate SOL/USD tertentu. */
export function usdToLamports(usd: number, solUsd: number): bigint {
  if (!Number.isFinite(usd) || !Number.isFinite(solUsd) || usd <= 0 || solUsd <= 0) {
    throw new Error("invalid usd/sol rate");
  }
  return BigInt(Math.round((usd / solUsd) * 1_000_000_000));
}

/** Format lamports menjadi desimal SOL eksak untuk ditampilkan/dikirim user. */
export function formatSol(lamports: bigint | string): string {
  const v = typeof lamports === "bigint" ? lamports : BigInt(lamports);
  const sign = v < BigInt(0) ? "-" : "";
  const abs = v < BigInt(0) ? -v : v;
  const whole = abs / LAMPORTS_PER_SOL;
  const frac = abs % LAMPORTS_PER_SOL;
  if (frac === BigInt(0)) return `${sign}${whole.toString()}`;
  const fracStr = frac.toString().padStart(9, "0").replace(/0+$/, "");
  return `${sign}${whole.toString()}.${fracStr}`;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

function toBigInt(v: unknown): bigint | null {
  if (typeof v === "number" && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === "string" && /^-?\d+$/.test(v)) return BigInt(v);
  return null;
}

/** Parse hasil getSignaturesForAddress (envelope JSON-RPC atau array langsung). */
export function parseSignatureInfos(json: unknown): SignatureInfo[] {
  const env = asRecord(json);
  const result = Array.isArray(json) ? json : env?.result;
  if (!Array.isArray(result)) return [];
  const out: SignatureInfo[] = [];
  for (const raw of result) {
    const t = asRecord(raw);
    if (!t || typeof t.signature !== "string" || !t.signature) continue;
    if (t.err !== null && t.err !== undefined) continue; // TX gagal tidak membayar
    const status = typeof t.confirmationStatus === "string" ? t.confirmationStatus : undefined;
    if (status && status !== "confirmed" && status !== "finalized") continue;
    out.push({
      signature: t.signature,
      blockTimeMs: typeof t.blockTime === "number" ? t.blockTime * 1000 : 0,
      confirmationStatus: status,
    });
  }
  return out;
}

function accountKeyString(key: unknown): string | null {
  if (typeof key === "string") return key;
  const r = asRecord(key);
  return r && typeof r.pubkey === "string" ? r.pubkey : null;
}

/**
 * Ekstrak transfer SOL masuk ke `recipient` dari hasil getTransaction.
 * Memakai delta saldo akun penerima sehingga transfer System Program,
 * parsed maupun tidak, terbaca sama. TX error / delta <= 0 ditolak.
 */
export function extractSolTransfer(json: unknown, recipient: string): SolTransfer | null {
  const env = asRecord(json);
  const result = asRecord(env?.result ?? json);
  if (!result) return null;
  const meta = asRecord(result.meta);
  if (!meta || (meta.err !== null && meta.err !== undefined)) return null;

  const tx = asRecord(result.transaction);
  const message = asRecord(tx?.message);
  if (!tx || !message || !Array.isArray(message.accountKeys)) return null;

  const keys = message.accountKeys
    .map(accountKeyString)
    .filter((k): k is string => !!k);
  // Akun hasil address-lookup-table menempel setelah akun statis.
  const loaded = asRecord(meta.loadedAddresses);
  for (const group of ["writable", "readonly"]) {
    const arr = loaded?.[group];
    if (Array.isArray(arr)) {
      for (const k of arr) if (typeof k === "string") keys.push(k);
    }
  }

  const idx = keys.indexOf(recipient);
  if (idx < 0 || !Array.isArray(meta.preBalances) || !Array.isArray(meta.postBalances)) {
    return null;
  }
  const pre = toBigInt(meta.preBalances[idx]);
  const post = toBigInt(meta.postBalances[idx]);
  if (pre === null || post === null) return null;
  const delta = post - pre;
  if (delta <= BigInt(0)) return null;

  const signatures = Array.isArray(tx.signatures) ? tx.signatures : [];
  const signature = typeof signatures[0] === "string" ? signatures[0] : "";
  if (!signature) return null;

  return {
    signature,
    lamports: delta.toString(),
    tsMs: typeof result.blockTime === "number" ? result.blockTime * 1000 : 0,
  };
}

/** Cari TX yang membayar satu order: lamports PERSIS, dalam window, belum terpakai. */
export function findSolPayment(
  txs: SolTransfer[],
  opts: {
    lamports: string;
    sinceMs: number;
    untilMs?: number;
    usedSignatures: ReadonlySet<string>;
  }
): SolTransfer | undefined {
  return txs.find(
    (t) =>
      t.lamports === opts.lamports &&
      t.tsMs >= opts.sinceMs &&
      (opts.untilMs === undefined || (t.tsMs > 0 && t.tsMs <= opts.untilMs)) &&
      !opts.usedSignatures.has(t.signature)
  );
}

async function solanaRpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(solanaRpcUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`solana rpc ${res.status}`);
  const json = (await res.json()) as { error?: unknown };
  if (json.error) throw new Error("solana rpc error");
  return json;
}

/**
 * Ambil transfer SOL masuk terbaru untuk alamat penerima sejak sinceMs.
 * Signature gagal dimuat satu-satu dilewati; kegagalan RPC utama melempar
 * agar pemanggil menjawab "unavailable" dan klien tetap polling.
 */
export interface FetchSolTransfersOptions {
  /** Batas detail transaksi yang benar-benar diambil (bukan jumlah signature mentah). */
  maxTransactions?: number;
  /** Jumlah halaman getSignaturesForAddress (100 signature per halaman). */
  maxPages?: number;
}

function lastRawSignature(json: unknown): string | undefined {
  const env = asRecord(json);
  const result = Array.isArray(json) ? json : env?.result;
  if (!Array.isArray(result) || !result.length) return undefined;
  const last = asRecord(result[result.length - 1]);
  return typeof last?.signature === "string" && last.signature ? last.signature : undefined;
}

async function fetchOneSolTransfer(
  address: string,
  info: SignatureInfo
): Promise<SolTransfer | null> {
  try {
    const txJson = await solanaRpc("getTransaction", [
      info.signature,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      },
    ]);
    const tx = extractSolTransfer(txJson, address);
    // blockTime di getTransaction kadang kosong pada sebagian RPC;
    // pakai waktu dari daftar signature sebagai cadangan.
    return tx ? { ...tx, tsMs: tx.tsMs || info.blockTimeMs } : null;
  } catch {
    return null;
  }
}

/** Verifikasi langsung satu signature yang diberikan user dari wallet/explorer. */
export async function fetchSolTransferBySignature(
  address: string,
  signature: string
): Promise<SolTransfer | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,128}$/.test(signature)) return null;
  const sigJson = await solanaRpc("getSignatureStatuses", [
    [signature],
    { searchTransactionHistory: true },
  ]);
  const env = asRecord(sigJson);
  const result = asRecord(env?.result);
  const values = Array.isArray(result?.value) ? result.value : [];
  const status = asRecord(values[0]);
  if (!status || (status.err !== null && status.err !== undefined)) return null;
  if (
    status.confirmationStatus !== "confirmed" &&
    status.confirmationStatus !== "finalized"
  ) {
    return null;
  }
  return fetchOneSolTransfer(address, { signature, blockTimeMs: 0 });
}

export async function fetchSolTransfers(
  address: string,
  sinceMs: number,
  options: FetchSolTransfersOptions = {}
): Promise<SolTransfer[]> {
  const maxTransactions = Math.max(1, Math.min(200, options.maxTransactions ?? 100));
  const maxPages = Math.max(1, Math.min(10, options.maxPages ?? 5));
  const bySignature = new Map<string, SignatureInfo>();
  let before: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const sigJson = await solanaRpc("getSignaturesForAddress", [
      address,
      {
        limit: 100,
        commitment: "confirmed",
        ...(before ? { before } : {}),
      },
    ]);
    const pageInfos = parseSignatureInfos(sigJson);
    for (const info of pageInfos) {
      if (info.blockTimeMs === 0 || info.blockTimeMs >= sinceMs) {
        bySignature.set(info.signature, info);
      }
    }

    const nextBefore = lastRawSignature(sigJson);
    const oldestTimed = pageInfos
      .map((i) => i.blockTimeMs)
      .filter((t) => t > 0)
      .sort((a, b) => a - b)[0];
    if (
      !nextBefore ||
      nextBefore === before ||
      bySignature.size >= maxTransactions ||
      (oldestTimed !== undefined && oldestTimed < sinceMs)
    ) {
      break;
    }
    before = nextBefore;
  }

  const infos = [...bySignature.values()]
    .sort((a, b) => b.blockTimeMs - a.blockTimeMs)
    .slice(0, maxTransactions);
  const transfers: SolTransfer[] = [];
  // Ambil detail dalam batch kecil: cukup cepat untuk polling, tetapi tidak
  // menembakkan 100 request RPC sekaligus ke endpoint publik.
  for (let i = 0; i < infos.length; i += 10) {
    const batch = await Promise.all(
      infos.slice(i, i + 10).map((info) => fetchOneSolTransfer(address, info))
    );
    for (const tx of batch) if (tx) transfers.push(tx);
  }
  return transfers;
}
