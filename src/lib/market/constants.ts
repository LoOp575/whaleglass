/** Shared symbol lists (dipakai scanner + wsfeed — hindari import melingkar). */

export const SEED = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT",
  "ADAUSDT", "AVAXUSDT", "LINKUSDT", "TONUSDT", "TRXUSDT", "DOTUSDT",
  "NEARUSDT", "SUIUSDT", "APTUSDT", "ARBUSDT", "OPUSDT", "PEPEUSDT",
  "WIFUSDT", "HYPEUSDT", "LTCUSDT", "BCHUSDT", "FILUSDT", "INJUSDT",
  "SEIUSDT", "TIAUSDT", "STRKUSDT", "WLDUSDT", "ZECUSDT", "ETCUSDT",
  "1000SHIBUSDT", "1000FLOKIUSDT", "1000BONKUSDT", "1000SATSUSDT",
  "AAVEUSDT", "UNIUSDT", "ATOMUSDT", "XLMUSDT", "HBARUSDT", "CRVUSDT",
  "LDOUSDT", "ENAUSDT", "FETUSDT", "RENDERUSDT", "GRTUSDT", "ALGOUSDT",
  "VETUSDT", "ICPUSDT", "IMXUSDT", "MKRUSDT", "RUNEUSDT", "ORDIUSDT",
  "JUPUSDT", "PYTHUSDT", "ONDOUSDT", "JTOUSDT", "TAOUSDT", "ETHFIUSDT",
];

/** Ambang cetakan whale dari stream aggTrade (USD notional). */
export const PRINT_RECORD_USD = 250_000; // dicatat ke tape
export const PRINT_ALERT_USD = 1_000_000; // memicu alert
/** Ambang likuidasi (!forceOrder). */
export const LIQ_RECORD_USD = 100_000;
export const LIQ_ALERT_USD = 250_000;

// ---- Pump Gate (eksperimen duel vs Pump Catcher) ----
/** Gate kualitas: volume 24 jam minimum (USD quote) agar koin boleh alert via gate. */
export const GATE_MIN_VOL24_USD = 1_000_000;
/** Gate kualitas: umur koin minimum (hari sejak onboard Binance). */
export const GATE_MIN_AGE_DAYS = 10;
/** Threshold gate (% rise dari low 24 jam) — threshold catcher (3%) tetap di scanner. */
export const GATE_THRESHOLD_PCT = 2;
/** Window tape whale flow (ms). */
export const TAPE_WINDOW_MS = 30 * 60_000;
