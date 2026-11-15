import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('model duel requires explicit cost assumptions and evaluates four models', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wg-duel-'));
  try {
    const input = join(dir, 'split.ndjson');
    const output = join(dir, 'report.json');
    const rows = [];
    for (const [split, start] of [['train', 0], ['validation', 100], ['test', 200]]) {
      for (let i = 0; i < 20; i += 1) {
        const ofi = (i - 9) / 10;
        const gap = ofi * 0.00001;
        const momentum = ofi * 0.00002;
        rows.push({
          symbol: 'BTCUSDT', split, receivedAt: (start + i) * 300000,
          forwardReturn: ofi * 0.0001,
          normalizedOfi: ofi, microPriceGap: gap, mid: 100,
          momentum60s: momentum, volatility60s: Math.abs(ofi) * 0.00001,
        });
      }
    }
    await writeFile(input, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const script = new URL('./model-duel.mjs', import.meta.url).pathname;
    const missingCosts = spawnSync(process.execPath, [script, '--input', input, '--output', output], { encoding: 'utf8' });
    assert.notEqual(missingCosts.status, 0);
    const result = spawnSync(process.execPath, [
      script, '--input', input, '--output', output,
      '--fee-bps-per-side', '2', '--slippage-bps-per-side', '1',
      '--spread-bps-round-trip', '1', '--impact-bps-round-trip', '1',
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(await readFile(output, 'utf8'));
    assert.deepEqual(Object.keys(report.models).sort(), ['A_OFI', 'B_WEIGHTED_MID', 'C_OFI_PLUS_WEIGHTED_MID', 'D_FULL'].sort());
    assert.equal(report.costsBps.totalRoundTripBps, 8);
    assert.equal(report.rowCounts.train, 20);
    assert.ok('test' in report.models.A_OFI);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
