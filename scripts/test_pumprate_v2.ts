import type { Kline } from "../src/lib/market/binance";
import { detectPumprateV2 } from "../src/lib/market/pumprate-v2";

const START = 1_700_000_000 - (1_700_000_000 % 900);
const fails: string[] = [];

function ok(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) fails.push(name);
}

function candle(
  idx: number,
  open: number,
  close: number,
  volume: number,
  spreadPct = 0.006,
  takerPct = 0.5
): Kline {
  const high = Math.max(open, close) * (1 + spreadPct / 2);
  const low = Math.min(open, close) * (1 - spreadPct / 2);
  return {
    time: START + idx * 900,
    open,
    high,
    low,
    close,
    volume,
    quote: volume * close,
    takerBuyBase: volume * takerPct,
  };
}

function buildSeries(): Kline[] {
  const rows: Kline[] = [];
  let price = 100;

  // 45 candle latar: turun perlahan, volume normal.
  for (let idx = 0; idx < 45; idx++) {
    const open = price;
    price *= idx % 5 === 4 ? 1.001 : 0.999;
    rows.push(candle(idx, open, price, 100, 0.008));
  }

  // 25 candle tekanan jual: membuat MFI jatuh ke trough.
  for (let idx = 45; idx < 70; idx++) {
    const open = price;
    price *= 0.994;
    rows.push(candle(idx, open, price, 120, 0.011, 0.38));
  }

  // 19 candle stabilisasi sebelum base 3 candle terakhir.
  for (let idx = 70; idx < 89; idx++) {
    const open = price;
    price *= idx % 3 === 0 ? 1.0007 : idx % 3 === 1 ? 0.9996 : 1.0002;
    rows.push(candle(idx, open, price, 105, 0.008, 0.49));
  }

  // Base senyap 45 menit: idx 89..91.
  const baseCloses = [price * 1.0004, price * 1.0001, price * 1.0006];
  for (let offset = 0; offset < 3; offset++) {
    const open = price;
    rows.push(candle(89 + offset, open, baseCloses[offset], 58, 0.004, 0.51));
    price = baseCloses[offset];
  }

  // Candle bakar idx 92, lalu candle forming idx 93 (harus diabaikan).
  const burnClose = price * 1.026;
  rows.push({
    time: START + 92 * 900,
    open: price,
    high: burnClose * 1.001,
    low: price * 0.999,
    close: burnClose,
    volume: 420,
    quote: 420 * burnClose,
    takerBuyBase: 420 * 0.64,
  });
  rows.push(candle(93, burnClose, burnClose * 1.001, 90, 0.004, 0.55));
  return rows;
}

const series = buildSeries();
const burnCloseTs = series[92].time + 900;
const hit = detectPumprateV2(series, { nowSec: burnCloseTs + 120, detectedPrice: series[92].close });

ok("pola v2 valid terdeteksi", hit !== null, hit ? `score=${hit.score} tier=${hit.tier}` : "null");
ok("skor adalah skor kualitas 55..100", !!hit && hit.score >= 55 && hit.score <= 100);
ok("tier valid", !!hit && ["A+", "A", "B"].includes(hit.tier));
ok("fitur ignition masuk akal", !!hit && hit.burnVolX >= 2.1 && hit.takerBuyPct >= 52 && hit.atrX >= 0.8);

function cloned(mutator: (rows: Kline[]) => void): Kline[] {
  const rows = series.map((x) => ({ ...x }));
  mutator(rows);
  return rows;
}

ok(
  "volume bakar lemah ditolak",
  detectPumprateV2(
    cloned((rows) => {
      rows[92].volume = 150;
      rows[92].quote = 150 * rows[92].close;
      rows[92].takerBuyBase = 100;
    }),
    { nowSec: burnCloseTs + 120, detectedPrice: series[92].close }
  ) === null
);

ok(
  "taker buy lemah ditolak",
  detectPumprateV2(
    cloned((rows) => {
      rows[92].takerBuyBase = rows[92].volume * 0.45;
    }),
    { nowSec: burnCloseTs + 120, detectedPrice: series[92].close }
  ) === null
);

ok(
  "tanpa breakout base ditolak",
  detectPumprateV2(
    cloned((rows) => {
      rows[92].close = rows[91].close * 1.002;
      rows[92].high = rows[92].close * 1.001;
      rows[92].quote = rows[92].volume * rows[92].close;
    }),
    { nowSec: burnCloseTs + 120, detectedPrice: series[91].close }
  ) === null
);

ok(
  "base tidak senyap ditolak",
  detectPumprateV2(
    cloned((rows) => {
      for (const idx of [89, 90, 91]) {
        rows[idx].volume = 160;
        rows[idx].quote = 160 * rows[idx].close;
      }
    }),
    { nowSec: burnCloseTs + 120, detectedPrice: series[92].close }
  ) === null
);

ok(
  "deteksi terlalu lama ditolak",
  detectPumprateV2(series, { nowSec: burnCloseTs + 7200, detectedPrice: series[92].close }) === null
);

ok(
  "harga sudah lari >8% dari close bakar ditolak",
  detectPumprateV2(series, {
    nowSec: burnCloseTs + 120,
    detectedPrice: series[92].close * 1.1,
  }) === null
);

if (fails.length) {
  console.error(`\n${fails.length} test Pump Rate v2 gagal`);
  process.exit(1);
}
console.log("\nSemua test Pump Rate v2 lolos");
process.exit(0);
