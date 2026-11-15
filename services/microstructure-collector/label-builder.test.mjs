import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('labels use the first observation at or after the horizon and enforce max lag', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wg-label-'));
  try {
    const input = join(dir, 'features.ndjson');
    const output = join(dir, 'labels.ndjson');
    const rows = [
      { symbol: 'BTCUSDT', receivedAt: 1000, mid: 100, ofi: 2 },
      { symbol: 'BTCUSDT', receivedAt: 2000, mid: 101, ofi: 3 },
      { symbol: 'BTCUSDT', receivedAt: 11000, mid: 102, ofi: -1 },
      { symbol: 'BTCUSDT', receivedAt: 12001, mid: 103, ofi: 4 },
    ];
    await writeFile(input, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const result = spawnSync(process.execPath, [
      new URL('./label-builder.mjs', import.meta.url).pathname,
      '--input', input, '--output', output, '--horizon-ms', '10000', '--max-lag-ms', '1000',
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const labeled = (await readFile(output, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(labeled[0].targetObservedAt, 11000);
    assert.equal(labeled[0].targetLagMs, 0);
    assert.ok(Math.abs(labeled[0].forwardReturn - Math.log(102 / 100)) < 1e-12);
    assert.ok(Math.abs(labeled[1].forwardReturn - Math.log(103 / 101)) < 1e-12);
    assert.equal(labeled[1].targetLagMs, 1);
    assert.equal(labeled[2].forwardReturn, null);
    assert.equal(labeled[3].forwardReturn, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rejects unsorted feature timestamps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wg-label-order-'));
  try {
    const input = join(dir, 'features.ndjson');
    const output = join(dir, 'labels.ndjson');
    await writeFile(input, [
      JSON.stringify({ symbol: 'BTCUSDT', receivedAt: 2000, mid: 100 }),
      JSON.stringify({ symbol: 'BTCUSDT', receivedAt: 1000, mid: 101 }),
    ].join('\n'));
    const result = spawnSync(process.execPath, [
      new URL('./label-builder.mjs', import.meta.url).pathname,
      '--input', input, '--output', output,
    ], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /sorted by receivedAt/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
