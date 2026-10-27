import type { SymbolMeta } from "./binance";

export interface PreIpoCompany {
  symbol: string;
  company: string;
  description: string;
  phase: "pre-ipo" | "listed";
}

export const KNOWN_PRE_IPO: PreIpoCompany[] = [
  { symbol: "ANTHROPICUSDT", company: "Anthropic", description: "Pembuat Claude", phase: "pre-ipo" },
  { symbol: "OPENAIUSDT", company: "OpenAI", description: "Pembuat ChatGPT", phase: "pre-ipo" },
  { symbol: "MOONSHOTUSDT", company: "Moonshot AI", description: "Pembuat Kimi", phase: "pre-ipo" },
  { symbol: "OURAUSDT", company: "Oura", description: "Pembuat Oura Ring", phase: "pre-ipo" },
  { symbol: "SPCXUSDT", company: "SpaceX", description: "Sudah IPO; kontrak mengikuti saham publik", phase: "listed" },
];

const TRADFI_BASES = new Set([
  "XAU", "XAG", "CL", "BZ", "NATGAS", "QQQ", "SPY", "TQQQ", "SQQQ", "SOXL", "SOXS",
  "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "GOOG", "META", "TSLA", "AMD", "INTC",
  "COIN", "MSTR", "HOOD", "PLTR", "NFLX", "BABA", "TSM", "AVGO", "SMCI", "ARM",
  "MU", "SNDK", "SKHYNIX", "KORU", "EWY", "EWZ", "USDBRL", "SPCX", "ANTHROPIC",
  "OPENAI", "MOONSHOT", "OURA",
]);

export function baseAsset(symbol: string): string {
  return symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
}

export function isTradFiSymbol(symbol: string, meta?: SymbolMeta | null): boolean {
  if (meta) {
    const tags = [meta.underlyingType, ...meta.underlyingSubType].join(" ").toLowerCase();
    if (/equity|stock|index|commodity|pre-ipo|tradfi/.test(tags)) return true;
    if (meta.underlyingType && meta.underlyingType.toUpperCase() !== "COIN") return true;
  }
  return TRADFI_BASES.has(baseAsset(symbol));
}

export function isPreIpoSymbol(symbol: string, meta?: SymbolMeta | null): boolean {
  if (KNOWN_PRE_IPO.some((x) => x.symbol === symbol)) return true;
  if (!meta) return false;
  return [meta.underlyingType, ...meta.underlyingSubType].join(" ").toLowerCase().includes("pre-ipo");
}

export const SECTOR_SYMBOLS: Record<string, string[]> = {
  "Layer 1/2": ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT", "AVAXUSDT", "LINKUSDT", "ARBUSDT", "OPUSDT", "SUIUSDT", "NEARUSDT", "DOTUSDT"],
  DeFi: ["UNIUSDT", "AAVEUSDT", "MKRUSDT", "LDOUSDT", "CRVUSDT", "SNXUSDT", "COMPUSDT", "ENAUSDT", "PENDLEUSDT", "JUPUSDT"],
  Meme: ["DOGEUSDT", "1000SHIBUSDT", "1000PEPEUSDT", "WIFUSDT", "1000BONKUSDT", "1000FLOKIUSDT", "PENGUUSDT", "TRUMPUSDT"],
  AI: ["TAOUSDT", "RENDERUSDT", "FETUSDT", "NEARUSDT", "WLDUSDT", "ARKMUSDT", "AIUSDT", "NFPUSDT", "VIRTUALUSDT", "AIXBTUSDT"],
  Gaming: ["AXSUSDT", "SANDUSDT", "MANAUSDT", "GALAUSDT", "IMXUSDT", "BEAMXUSDT", "PIXELUSDT", "PORTALUSDT"],
  RWA: ["ONDOUSDT", "MKRUSDT", "PENDLEUSDT", "CFGUSDT", "OMUSDT", "POLYXUSDT", "TRUUSDT"],
};

export function sectorForSymbol(symbol: string): string | null {
  for (const [sector, symbols] of Object.entries(SECTOR_SYMBOLS)) {
    if (symbols.includes(symbol)) return sector;
  }
  return null;
}
