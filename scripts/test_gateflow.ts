import type { Kline, OiPoint } from "../src/lib/market/binance";
import {
  evaluateGateFlow,
  GF_MIN_SCORE,
  GF_MIN_HISTORY_CANDLES,
} from "../src/lib/market/gateflow";

const START = 1_700_000_000 - (1_700_000_000 % 3600);
const failures: string[] = [];
function check(name: string, pass: boolean) {
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  if (!pass) failures.push(name);
}

function fixture(opts: {
  buyShare?: number;
  recentBuyShare?: number;
  recentVolumeX?: number;
  oiDrop?: boolean;
  len?: number;
} = {}) {
  const len = opts.len ?? 672;
  const klines: Kline[] = [];
  for (let i = 0; i < len; i++) {
    const close = 100 + i * 0.01;
    const share = i >= len - 4 ? (opts.recentBuyShare ?? 0.60) : (opts.buyShare ?? 0.55);
    const volumeX = i >= len - 4 ? (opts.recentVolumeX ?? 2) : 1;
    const volume = 10 * volumeX;
    klines.push({
      time: START + i * 900,
      open: close - 0.005,
      high: close + 0.05,
      low: close - 0.05,
      close,
      volume,
      quote: volume * close,
      takerBuyBase: volume * share,
    });
  }
  const now = START + len * 900;
  const oiHistory: OiPoint[] = [];
  for (let i = 0; i < 168; i++) {
    const oi = opts.oiDrop ? 1000 - i * 2 : 1000 + i * 2;
    oiHistory.push({ ts: START + i * 3600, oi, notional: oi * 100 });
  }
  return { klines, oiHistory, now };
}

{
  const f = fixture();
  const r = evaluateGateFlow(f.klines, f.oiHistory, f.now);
  check("setup reversal berkualitas menghasilkan skor", r !== null && r.score >= GF_MIN_SCORE);
  check("pembelian organik 7D terdeteksi", r !== null && r.organicPass);
  check("CVD 1 jam positif", r !== null && r.cvdPass && r.cvd1hUsd > 0);
  check("volume relatif di atas baseline", r !== null && r.volumePass && r.relVol1h >= 1.15);
  check("OI dianalisis sebagai konteks", r !== null && r.oiPass && r.oiChange1hPct > 0);
  check("struktur harga membaik", r !== null && r.structurePass);
}
{
  const f = fixture({ buyShare: 0.45 });
  const r = evaluateGateFlow(f.klines, f.oiHistory, f.now);
  check("buy share 7D lemah tidak dianggap organik", r !== null && !r.organicPass);
}
{
  const f = fixture({ recentBuyShare: 0.40 });
  const r = evaluateGateFlow(f.klines, f.oiHistory, f.now);
  check("CVD 1J negatif tidak lolos", r !== null && !r.cvdPass);
}
{
  const f = fixture({ len: GF_MIN_HISTORY_CANDLES - 1 });
  const r = evaluateGateFlow(f.klines, f.oiHistory, f.now);
  check("histori kurang dari minimum ditolak", r === null);
}
{
  const f = fixture({ buyShare: 0.45, recentBuyShare: 0.40, recentVolumeX: 0.8 });
  const r = evaluateGateFlow(f.klines, f.oiHistory, f.now);
  check("OI saja tidak dapat meloloskan kandidat", r === null || r.score < GF_MIN_SCORE);
}

console.log(failures.length ? `\n${failures.length} test gagal: ${failures.join(", ")}` : "\nSEMUA TEST GATE FLOW LULUS");
if (failures.length) process.exit(1);
