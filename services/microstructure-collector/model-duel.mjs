import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const inputPath = arg('input');
const outputPath = arg('output', './data/microstructure/model-duel-report.json');
const rawFee = arg('fee-bps-per-side');
const rawSlippage = arg('slippage-bps-per-side');
const rawSpread = arg('spread-bps-round-trip');
const rawImpact = arg('impact-bps-round-trip');
if ([rawFee, rawSlippage, rawSpread, rawImpact].some((v) => v === null)) {
  throw new Error('All cost assumptions are required: --fee-bps-per-side, --slippage-bps-per-side, --spread-bps-round-trip, --impact-bps-round-trip. Use 0 only when explicitly justified.');
}
const feeBpsPerSide = Number(rawFee);
const slippageBpsPerSide = Number(rawSlippage);
const spreadBpsRoundTrip = Number(rawSpread);
const impactBpsRoundTrip = Number(rawImpact);
const minEdgeBps = Number(arg('min-edge-bps', '0'));
const ridge = Number(arg('ridge', '1e-8'));
const minTradeGapMs = Number(arg('min-trade-gap-ms', '300000'));

if (!inputPath) throw new Error('Usage: node model-duel.mjs --input split.ndjson --fee-bps-per-side N --slippage-bps-per-side N --spread-bps-round-trip N --impact-bps-round-trip N [--output report.json]');
for (const [name, value] of Object.entries({ feeBpsPerSide, slippageBpsPerSide, spreadBpsRoundTrip, impactBpsRoundTrip, minEdgeBps, ridge, minTradeGapMs })) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())} must be a finite non-negative number`);
}
if (ridge <= 0) throw new Error('--ridge must be greater than zero');
if (!Number.isSafeInteger(minTradeGapMs)) throw new Error('--min-trade-gap-ms must be an integer');

const rows = [];
const lines = createInterface({ input: createReadStream(inputPath), crlfDelay: Infinity });
let previous = -Infinity;
for await (const line of lines) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  const t = Number(row.receivedAt);
  if (!Number.isSafeInteger(t) || t < previous) throw new Error('Input must be sorted by receivedAt ascending with integer timestamps');
  previous = t;
  if (!['train', 'validation', 'test'].includes(row.split)) continue;
  if (row.forwardReturn === null || !Number.isFinite(Number(row.forwardReturn))) continue;
  if (row.symbol && rows.length && row.symbol !== rows[0].symbol) throw new Error('Use one symbol per model-duel input file; run each symbol independently');
  rows.push(row);
}
const bySplit = Object.fromEntries(['train', 'validation', 'test'].map((name) => [name, rows.filter((r) => r.split === name)]));
for (const name of Object.keys(bySplit)) if (bySplit[name].length < 5) throw new Error(`At least 5 labeled rows required in ${name}; found ${bySplit[name].length}`);

const specs = {
  A_OFI: ['normalizedOfi'],
  B_WEIGHTED_MID: ['microPriceGapRelative'],
  C_OFI_PLUS_WEIGHTED_MID: ['normalizedOfi', 'microPriceGapRelative'],
  D_FULL: ['normalizedOfi', 'microPriceGapRelative', 'momentum60s', 'volatility60s'],
};
for (const row of rows) {
  row.microPriceGapRelative = Number(row.microPriceGap) / Number(row.mid);
  for (const features of Object.values(specs)) {
    for (const key of features) if (!Number.isFinite(Number(row[key]))) {
      throw new Error(`Missing/non-finite feature ${key}; regenerate replay with current feature builder`);
    }
  }
}

function mean(values) { return values.reduce((a, b) => a + b, 0) / values.length; }
function solve(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-14) throw new Error('Singular regression matrix; increase --ridge or inspect feature collinearity');
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let j = col; j <= n; j += 1) a[col][j] /= divisor;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = a[r][col];
      for (let j = col; j <= n; j += 1) a[r][j] -= factor * a[col][j];
    }
  }
  return a.map((row) => row[n]);
}
function fit(train, keys) {
  const stats = Object.fromEntries(keys.map((key) => {
    const values = train.map((r) => Number(r[key]));
    const avg = mean(values);
    const sd = Math.sqrt(mean(values.map((v) => (v - avg) ** 2))) || 1;
    return [key, { mean: avg, sd }];
  }));
  const p = keys.length + 1;
  const xtx = Array.from({ length: p }, () => Array(p).fill(0));
  const xty = Array(p).fill(0);
  for (const row of train) {
    const x = [1, ...keys.map((key) => (Number(row[key]) - stats[key].mean) / stats[key].sd)];
    const y = Number(row.forwardReturn);
    for (let i = 0; i < p; i += 1) {
      xty[i] += x[i] * y;
      for (let j = 0; j < p; j += 1) xtx[i][j] += x[i] * x[j];
    }
  }
  for (let i = 1; i < p; i += 1) xtx[i][i] += ridge;
  return { keys, stats, coefficients: solve(xtx, xty) };
}
function predict(model, row) {
  const x = [1, ...model.keys.map((key) => (Number(row[key]) - model.stats[key].mean) / model.stats[key].sd)];
  return x.reduce((sum, value, i) => sum + value * model.coefficients[i], 0);
}
function evaluate(model, data, costBps) {
  const predictions = data.map((row) => ({ row, prediction: predict(model, row) }));
  const absErrors = predictions.map(({ row, prediction }) => Math.abs(prediction - Number(row.forwardReturn)));
  const mse = mean(predictions.map(({ row, prediction }) => (prediction - Number(row.forwardReturn)) ** 2));
  const actualMean = mean(data.map((r) => Number(r.forwardReturn)));
  const sst = data.reduce((sum, r) => sum + (Number(r.forwardReturn) - actualMean) ** 2, 0);
  const sse = mse * data.length;
  const directional = predictions.filter(({ row, prediction }) => Math.sign(prediction) === Math.sign(Number(row.forwardReturn)));
  const trades = [];
  let lastTradeAt = -Infinity;
  for (const item of predictions) {
    const t = Number(item.row.receivedAt);
    if (t - lastTradeAt < minTradeGapMs) continue;
    const absPredictionBps = Math.abs(item.prediction) * 10000;
    if (absPredictionBps <= costBps + minEdgeBps) continue;
    const side = Math.sign(item.prediction);
    const grossBps = side * Number(item.row.forwardReturn) * 10000;
    trades.push({ timestamp: t, grossBps, netBps: grossBps - costBps, side });
    lastTradeAt = t;
  }
  const net = trades.map((t) => t.netBps);
  const gross = trades.map((t) => t.grossBps);
  const wins = net.filter((v) => v > 0).length;
  const gains = net.filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const losses = -net.filter((v) => v < 0).reduce((a, b) => a + b, 0);
  let equity = 0, peak = 0, maxDrawdown = 0;
  for (const value of net) {
    equity += value;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  return {
    samples: data.length,
    maeBps: mean(absErrors) * 10000,
    rmseBps: Math.sqrt(mse) * 10000,
    directionalAccuracy: directional.length / data.length,
    rSquared: sst > 0 ? 1 - sse / sst : null,
    trades: trades.length,
    coverage: trades.length / data.length,
    winRateNet: trades.length ? wins / trades.length : null,
    meanGrossBps: gross.length ? mean(gross) : null,
    meanNetBps: net.length ? mean(net) : null,
    totalNetBps: net.reduce((a, b) => a + b, 0),
    profitFactor: losses > 0 ? gains / losses : gains > 0 ? 'Infinity' : null,
    maxDrawdownBps: maxDrawdown,
    tradeReturnsBps: trades,
  };
}

const totalCostBps = 2 * feeBpsPerSide + 2 * slippageBpsPerSide + spreadBpsRoundTrip + impactBpsRoundTrip;
const report = {
  generatedAt: new Date().toISOString(),
  symbol: rows[0].symbol || null,
  methodology: {
    target: 'forwardReturn: 5-minute observed-mid log return',
    training: 'OLS linear regression with ridge regularization; scaler fit on train only',
    evaluation: 'validation and test are held out; no random shuffle',
    entry: 'trade only when absolute predicted return in bps exceeds total modeled round-trip cost plus min-edge buffer',
    nonOverlap: 'greedy one-position-at-a-time filter per symbol; minimum gap measured between entry timestamps',
    limitations: ['mid-price labels are not executable fills', 'OLS predictions are not calibrated probabilities', 'event-sampled volatility depends on feed event rate', 'trade metrics are a research proxy, not realized account PnL'],
  },
  costsBps: { feeBpsPerSide, slippageBpsPerSide, spreadBpsRoundTrip, impactBpsRoundTrip, totalRoundTripBps: totalCostBps, minEdgeBps },
  minTradeGapMs,
  rowCounts: Object.fromEntries(Object.entries(bySplit).map(([k, v]) => [k, v.length])),
  models: {},
};
for (const [name, keys] of Object.entries(specs)) {
  const model = fit(bySplit.train, keys);
  report.models[name] = {
    features: keys,
    coefficients: model.coefficients,
    train: evaluate(model, bySplit.train, totalCostBps),
    validation: evaluate(model, bySplit.validation, totalCostBps),
    test: evaluate(model, bySplit.test, totalCostBps),
  };
}
const output = createWriteStream(outputPath, { flags: 'w' });
const finished = once(output, 'finish');
output.end(JSON.stringify(report, null, 2) + '\n');
await finished;
console.log(JSON.stringify({
  output: outputPath,
  symbol: report.symbol,
  rowCounts: report.rowCounts,
  totalRoundTripCostBps: totalCostBps,
  models: Object.fromEntries(Object.entries(report.models).map(([name, result]) => [name, {
    testDirectionalAccuracy: result.test.directionalAccuracy,
    testTrades: result.test.trades,
    testMeanNetBps: result.test.meanNetBps,
    testTotalNetBps: result.test.totalNetBps,
  }])),
}));
