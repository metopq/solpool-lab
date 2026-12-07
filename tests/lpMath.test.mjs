import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcStandardIL,
  calcClmmMetrics,
  calcPoolFeeYield,
  calcVolatilityAndDrawdown,
  backtestLpStrategy,
  calcPayoffCurve
} from '../src/lib/lpMath.js';

test('calcStandardIL matches canonical AMM formula at 1x, 2x, and 4x moves', () => {
  assert.equal(calcStandardIL(1), 0);
  // 2x price move => 2*sqrt(2)/3 - 1 ≈ -5.719%
  assert.ok(Math.abs(calcStandardIL(2) - (-0.0571909584)) < 1e-6);
  // 4x price move => 2*2/5 - 1 = -20%
  assert.ok(Math.abs(calcStandardIL(4) - (-0.2)) < 1e-9);
});

test('calcClmmMetrics yields zero IL at entry and single-sided out-of-range exposure', () => {
  const atEntry = calcClmmMetrics({
    depositUsd: 1000,
    p0: 100,
    pMin: 80,
    pMax: 120,
    pCurrent: 100
  });
  assert.equal(atEntry.inRange, true);
  assert.ok(Math.abs(atEntry.ilUsd) < 1e-6);
  assert.ok(atEntry.capitalEfficiency > 4);

  const aboveMax = calcClmmMetrics({
    depositUsd: 1000,
    p0: 100,
    pMin: 80,
    pMax: 120,
    pCurrent: 150
  });
  assert.equal(aboveMax.inRange, false);
  assert.ok(aboveMax.ilUsd < 0);
  assert.ok(aboveMax.lpValueUsd < aboveMax.hodlValueUsd);
});

test('calcPoolFeeYield and backtestLpStrategy produce consistent fee & drawdown outputs', () => {
  const y = calcPoolFeeYield({
    depositUsd: 1000,
    volume24hUsd: 500_000,
    reserveUsd: 1_000_000,
    feeTierBps: 25,
    efficiencyMultiplier: 2
  });
  assert.ok(y.poolDailyFeeUsd === 1250);
  assert.ok(y.userEffectiveAprPct > 50);

  const candles = [
    { timestampSec: 1, open: 1.0, high: 1.05, low: 0.98, close: 1.02, volume: 10000 },
    { timestampSec: 2, open: 1.02, high: 1.12, low: 1.01, close: 1.10, volume: 15000 },
    { timestampSec: 3, open: 1.10, high: 1.15, low: 0.95, close: 0.97, volume: 12000 },
    { timestampSec: 4, open: 0.97, high: 1.08, low: 0.96, close: 1.05, volume: 14000 }
  ];

  const vol = calcVolatilityAndDrawdown(candles, 'day');
  assert.ok(vol.annualizedVolPct > 0);
  assert.ok(vol.maxDrawdownPct < 0);

  const bt = backtestLpStrategy({
    depositUsd: 1000,
    candles,
    reserveUsd: 100_000,
    feeTierBps: 30,
    mode: 'clmm',
    rangePct: 20,
    timeframe: 'day'
  });
  assert.equal(bt.points.length, 4);
  assert.ok(bt.summary.cumulativeFeesUsd > 0);
  assert.equal(bt.summary.inRangePct, 100);

  const curve = calcPayoffCurve({
    depositUsd: 1000,
    p0: 100,
    pMin: 80,
    pMax: 120,
    horizonDays: 30,
    userDailyFeeUsd: 2.5,
    mode: 'clmm'
  });
  assert.equal(curve.length, 11);
});
