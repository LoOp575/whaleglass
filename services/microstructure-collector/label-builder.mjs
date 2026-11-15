import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const inputPath = arg('input');
const outputPath = arg('output');
const horizonMs = Number(arg('horizon-ms', '300000'));
const maxLagMs = Number(arg('max-lag-ms', '1000'));

if (!inputPath || !outputPath) {
  throw new Error('Usage: node label-builder.mjs --input features.ndjson --output labels.ndjson [--horizon-ms 300000] [--max-lag-ms 1000]');
}
if (!Number.isSafeInteger(horizonMs) || horizonMs <= 0) throw new Error('--horizon-ms must be a positive integer');
if (!Number.isSafeInteger(maxLagMs) || maxLagMs < 0) throw new Error('--max-lag-ms must be a non-negative integer');

async function readRows(path) {
  const rows = [];
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let previousTimestamp = -Infinity;
  for await (const line of lines) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    const timestamp = Number(row.receivedAt);
    const mid = Number(row.mid);
    if (!Number.isSafeInteger(timestamp) || !Number.isFinite(mid) || mid <= 0) {
      throw new Error('Every feature row must have an integer receivedAt and a positive finite mid');
    }
    if (timestamp < previousTimestamp) throw new Error('Feature rows must be sorted by receivedAt ascending');
    previousTimestamp = timestamp;
    rows.push(row);
  }
  return rows;
}

const rows = await readRows(inputPath);
const output = createWriteStream(outputPath, { flags: 'w' });
let cursor = 0;
let labeled = 0;
let unlabeled = 0;
let lastTargetIndex = 0;

for (let i = 0; i < rows.length; i += 1) {
  const row = rows[i];
  const targetTime = Number(row.receivedAt) + horizonMs;
  cursor = Math.max(cursor, i + 1);
  while (cursor < rows.length && Number(rows[cursor].receivedAt) < targetTime) cursor += 1;

  let label = null;
  let targetObservedAt = null;
  let targetLagMs = null;
  if (cursor < rows.length && rows[cursor].symbol === row.symbol) {
    const observedAt = Number(rows[cursor].receivedAt);
    const lag = observedAt - targetTime;
    const targetMid = Number(rows[cursor].mid);
    if (lag >= 0 && lag <= maxLagMs && Number.isFinite(targetMid) && targetMid > 0) {
      label = Math.log(targetMid / Number(row.mid));
      targetObservedAt = observedAt;
      targetLagMs = lag;
      labeled += 1;
      lastTargetIndex = cursor;
    }
  }
  if (label === null) unlabeled += 1;

  const record = {
    ...row,
    labelHorizonMs: horizonMs,
    forwardReturn: label,
    targetTime,
    targetObservedAt,
    targetLagMs,
  };
  if (!output.write(JSON.stringify(record) + String.fromCharCode(10))) await once(output, 'drain');
}

output.end();
await once(output, 'finish');
console.log(JSON.stringify({
  input: inputPath,
  output: outputPath,
  rows: rows.length,
  labeled,
  unlabeled,
  horizonMs,
  maxLagMs,
  lastTargetIndex,
  labelDefinition: 'log(mid at first valid observation >= feature time + horizon) / feature mid',
}));
