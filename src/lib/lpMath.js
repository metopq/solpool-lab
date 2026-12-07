/**
 * Pure mathematical engine for Solana AMM & Concentrated Liquidity (CLMM)
 * Impermanent Loss, Fee Yield, Volatility, and Historical Backtesting.
 */

export const DEFAULT_DEX_FEE_BPS = {
  raydium: 25,
  'raydium-clmm': 25,
  orca: 30,
  whirlpool: 30,
  meteora: 20,
  'meteora-dlmm': 20,
  pumpswap: 25
};

export function inferFeeTierBps(dexId = '') {
  const key = String(dexId).toLowerCase();
  for (const [k, bps] of Object.entries(DEFAULT_DEX_FEE_BPS)) {
    if (key.includes(k)) return bps;
  }
  return 25;
}

/**
 * Standard constant-product (x * y = k) Impermanent Loss for price ratio k = P1 / P0.
 * Returns a negative fraction (e.g., -0.0572 for a 2x price move).
 */
export function calcStandardIL(priceRatio) {
  if (!Number.isFinite(priceRatio) || priceRatio <= 0) return 0;
  return (2 * Math.sqrt(priceRatio)) / (1 + priceRatio) - 1;
}

/**
 * Computes exact Concentrated Liquidity (CLMM) position value & IL at price pCurrent,
 * given initial depositUsd entered at p0 inside [pMin, pMax].
 */
export function calcClmmMetrics({ depositUsd, p0, pMin, pMax, pCurrent }) {
  if (
    !Number.isFinite(depositUsd) || depositUsd <= 0 ||
    !Number.isFinite(p0) || p0 <= 0 ||
    !Number.isFinite(pMin) || pMin <= 0 ||
    !Number.isFinite(pMax) || pMax <= pMin ||
    !Number.isFinite(pCurrent) || pCurrent <= 0
  ) {
    return {
      lpValueUsd: depositUsd || 0,
      hodlValueUsd: depositUsd || 0,
      ilUsd: 0,
      ilPct: 0,
      inRange: false,
      capitalEfficiency: 1,
      baseSharePct: 50,
      quoteSharePct: 50
    };
  }

  const sqrtP0 = Math.sqrt(p0);
  const sqrtMin = Math.sqrt(pMin);
  const sqrtMax = Math.sqrt(pMax);

  // Clamp entry price inside range to compute initial token amounts cleanly
  const effEntry = Math.min(Math.max(p0, pMin), pMax);
  const sqrtEff0 = Math.sqrt(effEntry);

  const unitX0 = 1 / sqrtEff0 - 1 / sqrtMax;
  const unitY0 = sqrtEff0 - sqrtMin;
  const unitValue0 = unitX0 * p0 + unitY0;
  const L = unitValue0 > 0 ? depositUsd / unitValue0 : 0;

  const x0 = L * unitX0;
  const y0 = L * unitY0;
  const hodlValueUsd = x0 * pCurrent + y0;

  const effCur = Math.min(Math.max(pCurrent, pMin), pMax);
  const sqrtCur = Math.sqrt(effCur);
  const xCur = L * (1 / sqrtCur - 1 / sqrtMax);
  const yCur = L * (sqrtCur - sqrtMin);
  const lpValueUsd = xCur * pCurrent + yCur;

  const ilUsd = lpValueUsd - hodlValueUsd;
  const ilPct = hodlValueUsd > 0 ? (ilUsd / hodlValueUsd) * 100 : 0;
  const inRange = pCurrent >= pMin && pCurrent <= pMax;

  // Capital efficiency multiplier relative to full-range constant product
  const rawEff = 1 / (1 - Math.sqrt(pMin / pMax));
  const capitalEfficiency = Math.min(Math.max(rawEff, 1), 25);

  const baseUsd0 = x0 * p0;
  const quoteUsd0 = y0;
  const total0 = baseUsd0 + quoteUsd0;
  const baseSharePct = total0 > 0 ? (baseUsd0 / total0) * 100 : 50;
  const quoteSharePct = total0 > 0 ? (quoteUsd0 / total0) * 100 : 50;

  return {
    lpValueUsd,
    hodlValueUsd,
    ilUsd,
    ilPct,
    inRange,
    capitalEfficiency,
    baseSharePct,
    quoteSharePct
  };
}

/**
 * Estimates baseline pool APR from 24h volume, reserve USD, and fee tier (bps).
 */
export function calcPoolFeeYield({ depositUsd, volume24hUsd, reserveUsd, feeTierBps, efficiencyMultiplier = 1 }) {
  if (!reserveUsd || reserveUsd <= 0 || !volume24hUsd || volume24hUsd < 0) {
    return { poolDailyFeeUsd: 0, poolBaseAprPct: 0, userDailyFeeUsd: 0, userEffectiveAprPct: 0 };
  }
  const feeRate = feeTierBps / 10000;
  const poolDailyFeeUsd = volume24hUsd * feeRate;
  const poolBaseAprPct = ((poolDailyFeeUsd * 365) / reserveUsd) * 100;

  const share = (depositUsd || 0) / (reserveUsd + (depositUsd || 0));
  const userDailyFeeUsd = poolDailyFeeUsd * share * efficiencyMultiplier;
  const userEffectiveAprPct = depositUsd > 0 ? ((userDailyFeeUsd * 365) / depositUsd) * 100 : 0;

  return { poolDailyFeeUsd, poolBaseAprPct, userDailyFeeUsd, userEffectiveAprPct };
}

/**
 * Computes realized annualized volatility & max drawdown from OHLCV candles.
 */
export function calcVolatilityAndDrawdown(candles, timeframe = 'hour') {
  if (!Array.isArray(candles) || candles.length < 3) {
    return { annualizedVolPct: 0, maxDrawdownPct: 0, periodReturnPct: 0 };
  }

  const closes = candles.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length < 3) {
    return { annualizedVolPct: 0, maxDrawdownPct: 0, periodReturnPct: 0 };
  }

  const logReturns = [];
  for (let i = 1; i < closes.length; i++) {
    logReturns.push(Math.log(closes[i] / closes[i - 1]));
  }
  const mean = logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
  const variance = logReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / Math.max(1, logReturns.length - 1);
  const periodsPerYear = timeframe === 'day' ? 365 : 24 * 365;
  const annualizedVolPct = Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100;

  let peak = closes[0];
  let maxDd = 0;
  for (const price of closes) {
    if (price > peak) peak = price;
    const dd = ((price - peak) / peak) * 100;
    if (dd < maxDd) maxDd = dd;
  }

  const periodReturnPct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;

  return { annualizedVolPct, maxDrawdownPct: maxDd, periodReturnPct };
}

/**
 * Replays an LP position across historical OHLCV candles from CoinGecko/GeckoTerminal.
 */
export function backtestLpStrategy({
  depositUsd = 1000,
  candles = [],
  reserveUsd = 100000,
  fallbackVolume24hUsd = 0,
  feeTierBps = 25,
  mode = 'clmm',
  rangePct = 20,
  timeframe = 'hour'
}) {
  if (!Array.isArray(candles) || candles.length < 2 || reserveUsd <= 0 || depositUsd <= 0) {
    return {
      points: [],
      summary: null
    };
  }

  const p0 = candles[0].open > 0 ? candles[0].open : candles[0].close;
  const pMin = mode === 'clmm' ? p0 * Math.max(0.05, 1 - rangePct / 100) : p0 * 0.0001;
  const pMax = mode === 'clmm' ? p0 * (1 + rangePct / 100) : p0 * 10000;

  const effMult = mode === 'clmm'
    ? Math.min(Math.max(1 / (1 - Math.sqrt(pMin / pMax)), 1), 25)
    : 1;

  const feeRate = feeTierBps / 10000;
  const share = depositUsd / (reserveUsd + depositUsd);
  const periodsPerDay = timeframe === 'day' ? 1 : 24;
  const fallbackCandleVol = fallbackVolume24hUsd / periodsPerDay;

  let cumulativeFeesUsd = 0;
  let inRangeCount = 0;

  const points = candles.map((c) => {
    const pCur = c.close;
    let lpVal;
    let hodlVal;
    let ilUsd;
    let inRange = true;

    if (mode === 'clmm') {
      const m = calcClmmMetrics({ depositUsd, p0, pMin, pMax, pCurrent: pCur });
      lpVal = m.lpValueUsd;
      hodlVal = m.hodlValueUsd;
      ilUsd = m.ilUsd;
      inRange = m.inRange;
    } else {
      const k = pCur / p0;
      const ilFrac = calcStandardIL(k);
      hodlVal = depositUsd * 0.5 * k + depositUsd * 0.5;
      lpVal = hodlVal * (1 + ilFrac);
      ilUsd = lpVal - hodlVal;
    }

    if (inRange) {
      inRangeCount++;
      const candleVolUsd = c.volume > 0 ? c.volume : fallbackCandleVol;
      cumulativeFeesUsd += candleVolUsd * feeRate * share * effMult;
    }

    const totalLpValueUsd = lpVal + cumulativeFeesUsd;
    return {
      timestampSec: c.timestampSec,
      price: pCur,
      inRange,
      hodlValueUsd: hodlVal,
      lpPrincipalUsd: lpVal,
      cumulativeFeesUsd,
      totalLpValueUsd,
      ilUsd,
      netVsHodlUsd: totalLpValueUsd - hodlVal
    };
  });

  const last = points[points.length - 1];
  const inRangePct = (inRangeCount / points.length) * 100;
  const totalDays = Math.max(1 / 24, points.length / periodsPerDay);
  const realizedFeeAprPct = ((cumulativeFeesUsd / depositUsd) * (365 / totalDays)) * 100;
  const netReturnPct = ((last.totalLpValueUsd - depositUsd) / depositUsd) * 100;
  const hodlReturnPct = ((last.hodlValueUsd - depositUsd) / depositUsd) * 100;

  return {
    points,
    summary: {
      entryPrice: p0,
      exitPrice: last.price,
      pMin,
      pMax,
      efficiencyMultiplier: effMult,
      totalDays,
      inRangePct,
      cumulativeFeesUsd,
      ilUsd: last.ilUsd,
      lpTotalValueUsd: last.totalLpValueUsd,
      hodlValueUsd: last.hodlValueUsd,
      netVsHodlUsd: last.netVsHodlUsd,
      realizedFeeAprPct,
      netReturnPct,
      hodlReturnPct
    }
  };
}

/**
 * Generates price-shock payoff curve from -60% to +120% relative to entry price p0.
 */
export function calcPayoffCurve({
  depositUsd = 1000,
  p0,
  pMin,
  pMax,
  horizonDays = 30,
  userDailyFeeUsd = 0,
  mode = 'clmm'
}) {
  if (!p0 || p0 <= 0) return [];
  const shocks = [-60, -45, -30, -15, 0, 15, 30, 50, 75, 100, 120];
  return shocks.map((shockPct) => {
    const k = 1 + shockPct / 100;
    const pTarget = p0 * k;
    let lpPrincipal;
    let hodl;
    let inRange = true;

    if (mode === 'clmm') {
      const m = calcClmmMetrics({ depositUsd, p0, pMin, pMax, pCurrent: pTarget });
      lpPrincipal = m.lpValueUsd;
      hodl = m.hodlValueUsd;
      inRange = m.inRange;
    } else {
      hodl = depositUsd * 0.5 * k + depositUsd * 0.5;
      lpPrincipal = hodl * (1 + calcStandardIL(k));
    }

    // Approximate time-in-range discount when shocked price exits range
    const estFees = inRange ? userDailyFeeUsd * horizonDays : userDailyFeeUsd * horizonDays * 0.45;
    const netLp = lpPrincipal + estFees;
    return {
      shockPct,
      pTarget,
      hodlValueUsd: hodl,
      lpPrincipalUsd: lpPrincipal,
      netLpValueUsd: netLp,
      ilUsd: lpPrincipal - hodl,
      estFeesUsd: estFees,
      netVsHodlUsd: netLp - hodl
    };
  });
}
