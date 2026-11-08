export interface WmsdInput {
  time: number;
  close: number;
}

export interface WmsdPoint {
  time: number;
  score: number;
  direction: -1 | 0 | 1;
}

const WINDOW = 128;
const PERIODS = [64, 32, 16, 8] as const;
const TWO_PI = Math.PI * 2;

function solveLinearSystem(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];

    const divisor = a[col][col];
    for (let j = col; j <= n; j++) a[col][j] /= divisor;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j];
    }
  }

  return a.map((row) => row[n]);
}

function basisAt(x: number): number[] {
  const basis = [1];
  for (const period of PERIODS) {
    const angle = (TWO_PI * x) / period;
    basis.push(Math.cos(angle), Math.sin(angle));
  }
  return basis;
}

/**
 * Weierstrass-inspired geometric multiscale structure score.
 * This is a rolling harmonic regression over log returns, not the
 * classical nowhere-differentiable Weierstrass function.
 *
 * Score is in-sample R² (0–100). Direction is the sign of the one-step
 * extrapolation. Neither value is, by itself, evidence of predictive edge.
 */
export function calculateWmsd(rows: WmsdInput[]): WmsdPoint[] {
  const clean = rows
    .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.close) && row.close > 0)
    .sort((a, b) => a.time - b.time)
    .filter((row, index, all) => index === 0 || row.time > all[index - 1].time);

  const returns = clean.map((row, index) =>
    index === 0 ? Number.NaN : Math.log(row.close / clean[index - 1].close)
  );
  const output: WmsdPoint[] = [];

  for (let end = WINDOW; end < returns.length; end++) {
    const sample = returns.slice(end - WINDOW + 1, end + 1);
    if (sample.some((value) => !Number.isFinite(value))) continue;

    const mean = sample.reduce((sum, value) => sum + value, 0) / sample.length;
    const centered = sample.reduce((sum, value) => sum + (value - mean) ** 2, 0);
    if (centered < 1e-14) continue;

    const dimension = 1 + PERIODS.length * 2;
    const gram = Array.from({ length: dimension }, () => Array(dimension).fill(0));
    const rhs = Array(dimension).fill(0);

    for (let i = 0; i < sample.length; i++) {
      const basis = basisAt(i);
      for (let row = 0; row < dimension; row++) {
        rhs[row] += basis[row] * sample[i];
        for (let col = 0; col < dimension; col++) {
          gram[row][col] += basis[row] * basis[col];
        }
      }
    }

    const coefficients = solveLinearSystem(gram, rhs);
    if (!coefficients) continue;

    let residual = 0;
    for (let i = 0; i < sample.length; i++) {
      const basis = basisAt(i);
      const fitted = basis.reduce((sum, value, j) => sum + value * coefficients[j], 0);
      residual += (sample[i] - fitted) ** 2;
    }

    const score = Math.max(0, Math.min(100, (1 - residual / centered) * 100));
    const nextBasis = basisAt(WINDOW);
    const forecast = nextBasis.reduce((sum, value, j) => sum + value * coefficients[j], 0);
    output.push({
      time: clean[end].time,
      score,
      direction: forecast > 0 ? 1 : forecast < 0 ? -1 : 0,
    });
  }

  return output;
}
