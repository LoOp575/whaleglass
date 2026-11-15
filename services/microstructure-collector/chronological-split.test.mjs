import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('chronological split purges boundary-crossing labels and embargo windows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wg-split-'));
  try {
    const input = join(dir, 'labels.ndjson');
    const output = join(dir, 'split.ndjson');
    const rows = Array.from({ length: 101 }, (_, i) => ({
      symbol: 'BTCUSDT',
      receivedAt: i * 1000,
      targetTime: i * 1000 + 5000,
      forwardReturn: i < 96 ? 0.001 : null,
      mid: 100 + i / 100,
    }));
    await writeFile(input, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const result = spawnSync(process.execPath, [
      new URL('./chronological-split.mjs', import.meta.url).pathname,
      '--input', input, '--output', output, '--train-fraction', '0.6',
      '--validation-fraction', '0.2', '--embargo-ms', '5000',
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const splitRows = (await readFile(output, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(splitRows.some((row) => row.split === 'train'));
    assert.ok(splitRows.some((row) => row.split === 'validation'));
    assert.ok(splitRows.some((row) => row.split === 'test'));
    assert.ok(splitRows.some((row) => row.splitReason === 'POST_TRAIN_EMBARGO'));
    assert.ok(splitRows.some((row) => row.splitReason === 'TRAIN_LABEL_CROSSES_VALIDATION_BOUNDARY'));
    assert.ok(splitRows.some((row) => row.splitReason === 'POST_VALIDATION_EMBARGO'));
    assert.ok(splitRows.filter((row) => row.split).every((row) => row.forwardReturn !== null));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
