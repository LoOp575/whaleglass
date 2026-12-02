import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function buildExecutionTrades(rows, options = {}) {
  const {
    horizonMs = 300000,
    latencyMs = 100,
    maxEntryLagMs = 1000,
    maxExitLagMs = 1000,
    feeBpsPerSide,
    slippageBpsPerSide = 0,
    minTradeGapMs = 300000,
    signalField = 'signal',
  } = options;
  for (const [key, value] of Object.entries({ horizonMs, latencyMs, maxEntryLagMs, maxExitLagMs, feeBpsPerSide, slippageBpsPerSide, minTradeGapMs })) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${key} must be finite and non-negative`);
  }
  if (!Number.isSafeInteger(horizonMs) || horizonMs <= 0) throw new Error('horizonMs must be a positive integer');
  if (!Number.isSafeInteger(latencyMs) || !Number.isSafeInteger(maxEntryLagMs) || !Number.isSafeInteger(maxExitLagMs) || !Number.isSafeInteger(minTradeGapMs)) {
    throw new Error('latency and lag/gap options must be integer milliseconds');
  }
  if (feeBpsPerSide === undefined) throw new Error('feeBpsPerSide is required, use 0 only when justified');
  const parsed = rows.map((row, index) => {
    const timestamp = Number(row.receivedAt);
    const bid = Number(row.bestBid);
    const ask = Number(row.bestAsk);
    if (!Number.isSafeInteger(timestamp) || !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= bid) {
      throw new Error(`Invalid timestamp or top-of-book quote at row ${index}`);
    }
    if (index && timestamp < Number(rows[index - 1].receivedAt)) throw new Error('Rows must be sorted by receivedAt ascending');
    return { ...row, _timestamp: timestamp, _bid: bid, _ask: ask };
  });
  const trades = [];
  const skipped = { noSignal: 0, noEntryQuote: 0, noExitQuote: 0, overlapping: 0 };
  let lastExitAt = -Infinity;
  let lastEntryAt = -Infinity;
  let entryCursor = 0;
  for (let i = 0; i < parsed.length; i += 1) {
    const signalRow = parsed[i];
    const rawSignal = signalRow[signalField];
    const side = typeof rawSignal === 'string'
      ? (rawSignal.toUpperCase() === 'LONG' ? 1 : rawSignal.toUpperCase() === 'SHORT' ? -1 : 0)
      : Number.isFinite(Number(rawSignal)) && Number(rawSignal) !== 0 ? Math.sign(Number(rawSignal)) : 0;
    if (!side) { skipped.noSignal += 1; continue; }
    const desiredEntryAt = signalRow._timestamp + latencyMs;
    entryCursor = Math.max(entryCursor, i);
    while (entryCursor < parsed.length && parsed[entryCursor]._timestamp < desiredEntryAt) entryCursor += 1;
    const entry = parsed[entryCursor];
    if (!entry || entry._timestamp - desiredEntryAt > maxEntryLagMs) { skipped.noEntryQuote += 1; continue; }
    const entryAt = entry._timestamp;
    if (entryAt < lastExitAt || entryAt - lastEntryAt < minTradeGapMs) {
      skipped.overlapping += 1;
      continue;
    }
    const targetExitAt = entryAt + horizonMs;
    let exitIndex = entryCursor + 1;
    while (exitIndex < parsed.length && parsed[exitIndex]._timestamp < targetExitAt) exitIndex += 1;
    const exit = parsed[exitIndex];
    if (!exit || exit._timestamp - targetExitAt > maxExitLagMs) { skipped.noExitQuote += 1; continue; }
    const entryPrice = side > 0 ? entry._ask : entry._bid;
    const exitPrice = side > 0 ? exit._bid : exit._ask;
    const grossBps = side * Math.log(exitPrice / entryPrice) * 10000;
    const feeCostBps = 2 * feeBpsPerSide;
    const slippageCostBps = 2 * slippageBpsPerSide;
    const netBps = grossBps - feeCostBps - slippageCostBps;
    trades.push({
      signalAt: signalRow._timestamp, side: side > 0 ? 'LONG' : 'SHORT',
      entryAt, entryLagMs: entryAt - desiredEntryAt, entryPrice,
      entryBid: entry._bid, entryAsk: entry._ask,
      exitAt: exit._timestamp, exitLagMs: exit._timestamp - targetExitAt, exitPrice,
      exitBid: exit._bid, exitAsk: exit._ask,
      holdMs: exit._timestamp - entryAt, grossBps, feeCostBps, slippageCostBps, netBps,
    });
    lastEntryAt = entryAt;
    lastExitAt = exit._timestamp;
  }
  const net = trades.map((trade) => trade.netBps);
  const wins = net.filter((value) => value > 0);
  const losses = net.filter((value) => value < 0);
  const grossProfit = wins.reduce((sum, value) => sum + value, 0);
  const grossLoss = -losses.reduce((sum, value) => sum + value, 0);
  let equity = 0, peak = 0, maxDrawdownBps = 0;
  for (const value of net) {
    equity += value;
    peak = Math.max(peak, equity);
    maxDrawdownBps = Math.max(maxDrawdownBps, peak - equity);
  }
  return {
    trades, skipped,
    metrics: {
      tradeCount: trades.length,
      winRateNet: trades.length ? wins.length / trades.length : null,
      meanGrossBps: trades.length ? trades.reduce((sum, t) => sum + t.grossBps, 0) / trades.length : null,
      meanNetBps: trades.length ? net.reduce((sum, value) => sum + value, 0) / trades.length : null,
      totalNetBps: net.reduce((sum, value) => sum + value, 0),
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 'Infinity' : null,
      maxDrawdownBps,
    },
    methodology: {
      entry: 'LONG buys ask; SHORT sells bid at first quote at/after signal time plus latency',
      exit: 'LONG sells bid; SHORT buys ask at first quote at/after entry time plus horizon',
      spread: 'crossing bid/ask is included directly in entry and exit prices; do not subtract spread again',
      costs: 'net return subtracts two fee sides and two additional slippage sides; impact is not separately modeled',
      limitations: ['top-of-book touch is not a guaranteed fill', 'queue position and partial fills are not modeled', 'market impact is not modeled', 'latency is a fixed configured delay', 'one-position-at-a-time filter is conservative and based on exit timestamp'],
    },
  };
}

function arg(name, fallback = null) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const inputPath = arg('input');
  const outputPath = arg('output', './data/microstructure/execution-replay.json');
  if (!inputPath) throw new Error('Usage: node execution-replay.mjs --input scored-quotes.ndjson --fee-bps-per-side N [--signal-field signal]');
  const feeRaw = arg('fee-bps-per-side');
  if (feeRaw === null) throw new Error('--fee-bps-per-side is required; use 0 only when justified');
  const rows = [];
  const lines = createInterface({ input: createReadStream(inputPath), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) rows.push(JSON.parse(line));
  const result = buildExecutionTrades(rows, {
    horizonMs: Number(arg('horizon-ms', '300000')),
    latencyMs: Number(arg('latency-ms', '100')),
    maxEntryLagMs: Number(arg('max-entry-lag-ms', '1000')),
    maxExitLagMs: Number(arg('max-exit-lag-ms', '1000')),
    feeBpsPerSide: Number(feeRaw),
    slippageBpsPerSide: Number(arg('slippage-bps-per-side', '0')),
    minTradeGapMs: Number(arg('min-trade-gap-ms', '300000')),
    signalField: arg('signal-field', 'signal'),
  });
  const report = {
    generatedAt: new Date().toISOString(), input: inputPath,
    symbol: rows[0]?.symbol ?? null, rows: rows.length,
    parameters: {
      horizonMs: Number(arg('horizon-ms', '300000')),
      latencyMs: Number(arg('latency-ms', '100')),
      maxEntryLagMs: Number(arg('max-entry-lag-ms', '1000')),
      maxExitLagMs: Number(arg('max-exit-lag-ms', '1000')),
      feeBpsPerSide: Number(feeRaw),
      slippageBpsPerSide: Number(arg('slippage-bps-per-side', '0')),
      minTradeGapMs: Number(arg('min-trade-gap-ms', '300000')),
      signalField: arg('signal-field', 'signal'),
    },
    ...result,
  };
  const output = createWriteStream(outputPath, { flags: 'w' });
  const finished = once(output, 'finish');
  output.end(JSON.stringify(report, null, 2) + '\n');
  await finished;
  console.log(JSON.stringify({ output: outputPath, symbol: report.symbol, metrics: result.metrics, skipped: result.skipped }));
}
