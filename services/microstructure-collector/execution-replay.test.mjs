import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExecutionTrades } from './execution-replay.mjs';

const q = (receivedAt, bestBid, bestAsk, signal = 0) => ({
  symbol: 'BTCUSDT', receivedAt, bestBid: String(bestBid), bestAsk: String(bestAsk), signal,
});

test('LONG enters ask and exits bid after latency and five-minute horizon', () => {
  const rows = [
    q(0, 99, 101, 'LONG'),
    q(100, 100, 102),
    q(300100, 109, 111),
  ];
  const result = buildExecutionTrades(rows, {
    horizonMs: 300000, latencyMs: 100, maxEntryLagMs: 0, maxExitLagMs: 0,
    feeBpsPerSide: 1, slippageBpsPerSide: 0, minTradeGapMs: 0,
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryPrice, 102);
  assert.equal(result.trades[0].exitPrice, 109);
  assert.ok(Math.abs(result.trades[0].grossBps - Math.log(109 / 102) * 10000) < 1e-9);
  assert.ok(Math.abs(result.trades[0].netBps - (Math.log(109 / 102) * 10000 - 2)) < 1e-9);
});

test('SHORT enters bid and exits ask', () => {
  const rows = [q(0, 100, 102, 'SHORT'), q(100, 101, 103), q(300100, 90, 92)];
  const result = buildExecutionTrades(rows, {
    latencyMs: 100, maxEntryLagMs: 0, maxExitLagMs: 0,
    feeBpsPerSide: 0, minTradeGapMs: 0,
  });
  assert.equal(result.trades[0].entryPrice, 101);
  assert.equal(result.trades[0].exitPrice, 92);
  assert.ok(result.trades[0].grossBps > 0);
});

test('rejects missing quotes and missing fee assumption', () => {
  assert.throws(() => buildExecutionTrades([q(0, 99, 101, 'LONG')]), /feeBpsPerSide/);
  const result = buildExecutionTrades([q(0, 99, 101, 'LONG')], { feeBpsPerSide: 0 });
  assert.equal(result.skipped.noEntryQuote, 1);
});

test('does not subtract spread as a second fee', () => {
  const rows = [q(0, 99, 101, 'LONG'), q(100, 100, 102), q(300100, 109, 111)];
  const result = buildExecutionTrades(rows, {
    latencyMs: 100, maxEntryLagMs: 0, maxExitLagMs: 0,
    feeBpsPerSide: 0, slippageBpsPerSide: 0, minTradeGapMs: 0,
  });
  assert.equal(result.trades[0].grossBps, Math.log(109 / 102) * 10000);
  assert.equal(result.trades[0].feeCostBps, 0);
});
