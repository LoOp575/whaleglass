/**
 * Test audit akurasi (murni, tanpa DB/Binance).
 *   npx tsx scripts/test_audit.ts
 */
import { buildAudit, dist, medianOf, pathFromSeries, pctile } from "../src/lib/market/audit";
import { parseOutcome } from "../src/lib/market/receipt-parse";
import type { ReceiptData } from "../src/lib/market/receipt";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${extra === undefined ? "" : ` :: ${JSON.stringify(extra)}`}`);
  }
};

// ---------- percentile ----------
ok("pctile kosong = null", pctile([], 0.5) === null);
ok("pctile tunggal", pctile([7], 0.5) === 7);
ok("pctile median genap", pctile([1, 2, 3, 4], 0.5) === 2.5);
ok("pctile p25 kuartil", pctile([1, 2, 3, 4], 0.25) === 1.75, pctile([1, 2, 3, 4], 0.25));
ok("dist p25/median/p75", JSON.stringify(dist([1, 2, 3, 4, 5])) === JSON.stringify({ p25: 2, median: 3, p75: 4 }), dist([1, 2, 3, 4, 5]));
ok("medianOf ganjil", medianOf([5, 1, 3]) === 3);

// ---------- receipt sintetis ----------
function receipt(over: Partial<ReceiptData>): ReceiptData {
  return {
    kind: "pump",
    symbol: "TESTUSDT",
    side: "long",
    refPrice: 100,
    ts: 1000,
    status: "resolved",
    series: [
      [1000, 100],
      [1300, 103],
    ],
    peak: 103,
    peakTs: 1300,
    peakPct: 3,
    trough: 100,
    troughPct: 0,
    last: 103,
    pnlPct: 3,
    win: false,
    threshold: 5,
    winTs: null,
    winHours: null,
    stopTs: null,
    firstHit: null,
    computedAt: 999999,
    ...over,
  };
}

const enc = (r: ReceiptData) => JSON.stringify(r);

// pathFromSeries: puncak close lalu turun
const p1 = pathFromSeries(
  receipt({
    series: [
      [1000, 100],
      [1300, 104],
      [1600, 106],
      [1900, 99],
      [2200, 97],
    ],
  }),
  100
);
ok("path peak close = 106 (6%)", p1?.peakClosePct === 6, p1);
ok("path turun dari puncak = (97-106)/106", p1?.postPeakDropPct === Math.round(((97 - 106) / 106) * 10000) / 100, p1);
ok("path menit ke puncak = 10", p1?.peakMinutes === 10, p1);
ok("path menit setelah puncak = 10", p1?.holdMinutes === 10, p1);

ok("path series kurang dari 2 titik = null", pathFromSeries(receipt({ series: [[1000, 100]] }), 100) === null);
ok("path refPrice 0 = null", pathFromSeries(receipt({}), 0) === null);

// ---------- buildAudit ----------
const now = 10_000_000;
const mk = (source: string, i: number, over: Partial<ReceiptData>) => ({
  source,
  ts: now - 2 * 24 * 3600 - i * 60,
  price: 100,
  risePct: 3 + i, // 3,4,5,6
  outcome: enc(receipt(over)),
});

const rows = [
  // catcher: 4 resolved, sentuh 5% hanya 2 dari 4
  mk("catcher", 0, { peakPct: 2, troughPct: -1, pnlPct: -1, firstHit: "stop" }),
  mk("catcher", 1, { peakPct: 5, troughPct: -3, pnlPct: 4, firstHit: "target" }),
  mk("catcher", 2, { peakPct: 7, troughPct: -2, pnlPct: -2, firstHit: "target" }),
  mk("catcher", 3, { peakPct: 1, troughPct: -0.5, pnlPct: 0.5, firstHit: "stop" }),
  // gate: 2 resolved
  mk("gate", 0, { peakPct: 9, troughPct: -2, pnlPct: 8, firstHit: "target" }),
  mk("gate", 1, { peakPct: 4, troughPct: -6, pnlPct: -3, firstHit: "stop" }),
  // gate2: 1 resolved
  mk("gate2", 0, { peakPct: 12, troughPct: -1, pnlPct: 11, firstHit: "target" }),
  // satu running (status belum resolved) + satu gagal
  { source: "catcher", ts: now - 2 * 24 * 3600, price: 100, risePct: 3.5, outcome: enc(receipt({ status: "running" })) },
  { source: "catcher", ts: now - 2 * 24 * 3600, price: 100, risePct: 4.5, outcome: JSON.stringify({ err: 1, computedAt: 1 }) },
  { source: "catcher", ts: now - 2 * 24 * 3600, price: 100, risePct: 4.5, outcome: "" },
];

const built = buildAudit(rows, parseOutcome, { now, duelHours: [24, 48, 72] });
const byLane = new Map(built.lanes.map((l) => [l.lane, l]));

const catcher = byLane.get("catcher")!;
ok("catcher signals = 7 (4 resolved + running + err + kosong)", catcher.signals === 7, catcher.signals);
ok("catcher resolved = 4", catcher.resolved === 4, catcher.resolved);
ok("catcher running = 2, failed = 1", catcher.running === 2 && catcher.failed === 1, {
  running: catcher.running,
  failed: catcher.failed,
});
ok("catcher touch 5% = 50% (2/4)", catcher.touchPct["5"] === 50, catcher.touchPct);
ok("catcher touch 1% = 100%", catcher.touchPct["1"] === 100, catcher.touchPct);
ok("catcher touch 10% = 0%", catcher.touchPct["10"] === 0, catcher.touchPct);
ok("catcher median peak = 3,5", catcher.peakAfterAlertPct?.median === 3.5, catcher.peakAfterAlertPct);
ok("catcher median rise-at-alert = 4,5", catcher.riseAtAlertPct?.median === 4.5, catcher.riseAtAlertPct);
ok("catcher MAE median = 1,5 (1,3,2,0.5)", catcher.maePct?.median === 1.5, catcher.maePct);
ok("catcher final positif = 50%", catcher.endPositivePct === 50, catcher.endPositivePct);
ok("catcher target-before-stop = 50% (2 target, 2 stop)", catcher.targetBeforeStopPct === 50, catcher.targetBeforeStopPct);

const gate = byLane.get("gate")!;
ok("gate resolved = 2", gate.resolved === 2);
ok("gate median peak = 6,5", gate.peakAfterAlertPct?.median === 6.5, gate.peakAfterAlertPct);

const gate2 = byLane.get("gate2")!;
ok("gate2 resolved = 1", gate2.resolved === 1);
ok("gate2 touch 10% = 100%", gate2.touchPct["10"] === 100, gate2.touchPct);

ok(
  "urutan lane catcher→gate→gate2",
  built.lanes.map((l) => l.lane).join(",") === "catcher,gate,gate2",
  built.lanes.map((l) => l.lane)
);

// duel 72 jam: semua sinyal uji berada 3 hari lalu → masuk bucket 72 jam.
ok("duel punya 3 bucket", built.duelWindow.length === 3);
const d72 = built.duelWindow.find((d) => d.hours === 72)!;
ok("duel72 catcher resolved = 4", d72.lanes.catcher.resolved === 4, d72.lanes.catcher);
ok("duel72 catcher touch5 = 50%", d72.lanes.catcher.touch5Pct === 50, d72.lanes.catcher);
const d24 = built.duelWindow.find((d) => d.hours === 24)!;
ok("duel24 tidak memuat sinyal lama", d24.lanes.catcher.signals === 0, d24.lanes.catcher);

// lane yang tidak punya sinyal sama sekali tidak muncul (bukan nol palsu)
const empty = buildAudit([], parseOutcome, { now });
ok("tanpa sinyal → lanes kosong", empty.lanes.length === 0);
ok("tanpa sinyal → duel tetap berbentuk", empty.duelWindow.length === 3 && empty.duelWindow[0].lanes.catcher.resolved === 0);

// arah short: peak/trough dibalik
const shortRows = [
  {
    source: "rate",
    ts: now - 3 * 86400,
    price: 100,
    risePct: 2,
    outcome: enc(receipt({ side: "short", peakPct: 1, troughPct: -8, pnlPct: -6, firstHit: "target" })),
  },
];
const s = buildAudit(shortRows, parseOutcome, { now }).lanes[0];
ok("short: MFE pakai trough = 8", s.peakAfterAlertPct?.median === 8, s.peakAfterAlertPct);
ok("short: MAE pakai peak = 1", s.maePct?.median === 1, s.maePct);
ok("short: final = +6", s.final24hPct?.median === 6, s.final24hPct);

console.log(`\n${pass} PASS · ${fail} FAIL`);
if (fail > 0) process.exit(1);
console.log("SEMUA TEST AUDIT LULUS");
