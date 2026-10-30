/**
 * Normalisasi simbol Binance yang Unicode-aware.
 *
 * Binance kini mempunyai perpetual dengan karakter non-ASCII pada nama
 * simbolnya (mis. 币安人生USDT). Validasi lama /^[A-Z0-9]+$/ menolaknya dan
 * beberapa route diam-diam mengganti simbol tersebut menjadi BTCUSDT.
 * Aturan di sini mempertahankan huruf/angka Unicode, underscore, dan hyphen,
 * sambil tetap menolak spasi, slash, query delimiter, dan karakter kontrol.
 */
const BINANCE_SYMBOL_RE = /^[\p{L}\p{N}_-]{5,48}$/u;

export function isValidBinanceSymbol(symbol: string): boolean {
  return BINANCE_SYMBOL_RE.test(symbol);
}

export function normalizeBinanceSymbol(
  raw: string | null | undefined,
  fallback: string | null = null
): string | null {
  if (!raw) return fallback;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // Nilai dari Next searchParams/params normalnya sudah ter-decode.
  }
  const symbol = value.trim().toUpperCase();
  return isValidBinanceSymbol(symbol) ? symbol : fallback;
}

/** Input pencarian manusia: terima BTC, BTC/USDT, btcusdt, atau nama Unicode. */
export function symbolFromUserInput(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // Pertahankan input asli bila bukan percent-encoding yang valid.
  }
  value = value.trim().toUpperCase().replace(/[\s/]+/gu, "");
  if (!value) return null;
  if (!value.endsWith("USDT")) value = `${value}USDT`;
  return isValidBinanceSymbol(value) ? value : null;
}

export function encodeBinanceSymbol(symbol: string): string {
  return encodeURIComponent(symbol);
}
