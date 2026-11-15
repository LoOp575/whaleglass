import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const inputPath = arg('input');
const outputPath = arg('output');
const trainFraction = Number(arg('train-fraction', '0.6'));
const validationFraction = Number(arg('validation-fraction', '0.2'));
const embargoMs = Number(arg('embargo-ms', '300000'));

if (!inputPath || !outputPath) throw new Error('Usage: node chronological-split.mjs --input labels.ndjson --output split.ndjson');
if (!(trainFraction > 0 && validationFraction > 0 && trainFraction + validationFraction < 1)) {
  throw new Error('Fractions must be positive and sum to less than 1');
}
if (!Number.isSafeInteger(embargoMs) || embargoMs < 0) throw new Error('--embargo-ms must be a non-negative integer');

const rows = [];
const lines = createInterface({ input: createReadStream(inputPath), crlfDelay: Infinity });
let previous = -Infinity;
for await (const line of lines) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  const timestamp = Number(row.receivedAt);
  if (!Number.isSafeInteger(timestamp)) throw new Error('Every row needs integer receivedAt');
  if (timestamp < previous) throw new Error('Rows must be sorted by receivedAt ascending');
  previous = timestamp;
  rows.push(row);
}
if (rows.length < 3) throw new Error('At least three rows are required');
const first = Number(rows[0].receivedAt);
const last = Number(rows[rows.length - 1].receivedAt);
if (last <= first) throw new Error('Dataset must span a positive time interval');

const trainBoundary = first + (last - first) * trainFraction;
const testBoundary = first + (last - first) * (trainFraction + validationFraction);
const counts = { train: 0, validation: 0, test: 0, purged: 0, unlabeled: 0 };
const output = createWriteStream(outputPath, { flags: 'w' });

for (const row of rows) {
  const t = Number(row.receivedAt);
  const targetTime = Number(row.targetTime);
  const label = row.forwardReturn;
  let split = null;
  let reason = null;

  if (t < trainBoundary) {
    if (!Number.isFinite(targetTime) || targetTime >= trainBoundary) reason = 'TRAIN_LABEL_CROSSES_VALIDATION_BOUNDARY';
    else split = 'train';
  } else if (t < testBoundary + embargoMs) {
    if (t < trainBoundary + embargoMs) reason = 'POST_TRAIN_EMBARGO';
    else if (t < testBoundary && (!Number.isFinite(targetTime) || targetTime >= testBoundary)) reason = 'VALIDATION_LABEL_CROSSES_TEST_BOUNDARY';
    else if (t >= testBoundary) reason = 'POST_VALIDATION_EMBARGO';
    else split = 'validation';
  } else {
    split = 'test';
  }

  if (split && (label === null || !Number.isFinite(Number(label)))) {
    counts.unlabeled += 1;
    reason = 'MISSING_FORWARD_LABEL';
    split = null;
  }
  if (split) counts[split] += 1;
  else counts.purged += 1;

  const record = { ...row, split, splitReason: reason };
  if (!output.write(JSON.stringify(record) + String.fromCharCode(10))) await once(output, 'drain');
}
const finished = once(output, 'finish');
output.end();
await finished;
console.log(JSON.stringify({
  input: inputPath, output: outputPath, rows: rows.length,
  firstTimestamp: first, lastTimestamp: last,
  trainBoundary, testBoundary, embargoMs, counts,
  policy: 'chronological 60/20/20 by elapsed time; purge labels crossing split boundaries; apply embargo after train and validation boundaries',
}));
