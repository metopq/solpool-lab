import React from 'react';

function fmtUsd(v) {
  if (!Number.isFinite(v)) return '$0';
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function BacktestCurveChart({ points }) {
  if (!points || points.length < 2) {
    return (
      <div className="h-52 flex items-center justify-center text-sm text-slate-400 border border-slate-800 rounded-xl bg-slate-900/40">
        Historical OHLCV candles unavailable for this pool.
      </div>
    );
  }

  const w = 720;
  const h = 230;
  const padX = 48;
  const padY = 22;

  const allVals = points.flatMap((p) => [p.totalLpValueUsd, p.hodlValueUsd]);
  const minVal = Math.min(...allVals) * 0.995;
  const maxVal = Math.max(...allVals) * 1.005;
  const span = maxVal - minVal || 1;

  const toX = (i) => padX + (i / (points.length - 1)) * (w - padX * 2);
  const toY = (val) => h - padY - ((val - minVal) / span) * (h - padY * 2);

  const lpPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.totalLpValueUsd).toFixed(1)}`).join(' ');
  const hodlPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.hodlValueUsd).toFixed(1)}`).join(' ');

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 overflow-visible">
        <line x1={padX} y1={padY} x2={w - padX} y2={padY} stroke="#1e293b" strokeDasharray="4 4" />
        <line x1={padX} y1={h / 2} x2={w - padX} y2={h / 2} stroke="#1e293b" strokeDasharray="4 4" />
        <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="#1e293b" />

        <text x="4" y={padY + 4} fill="#94a3b8" fontSize="11">{fmtUsd(maxVal)}</text>
        <text x="4" y={h / 2 + 4} fill="#94a3b8" fontSize="11">{fmtUsd((maxVal + minVal) / 2)}</text>
        <text x="4" y={h - padY + 4} fill="#94a3b8" fontSize="11">{fmtUsd(minVal)}</text>

        <path d={hodlPath} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
        <path d={lpPath} fill="none" stroke="#14f195" strokeWidth="2.8" />
      </svg>
      <div className="flex items-center justify-between text-xs text-slate-400 px-2 mt-1">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#14f195]" /> LP Value + Fees
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-slate-400 border-b border-dashed" /> 50/50 HODL Benchmark
          </span>
        </div>
        <span>{points.length} OHLCV steps</span>
      </div>
    </div>
  );
}

export function PayoffCurveChart({ curve }) {
  if (!curve || curve.length < 2) return null;

  const w = 720;
  const h = 210;
  const padX = 48;
  const padY = 22;

  const allVals = curve.flatMap((c) => [c.netLpValueUsd, c.hodlValueUsd]);
  const minVal = Math.min(...allVals) * 0.96;
  const maxVal = Math.max(...allVals) * 1.04;
  const span = maxVal - minVal || 1;

  const toX = (i) => padX + (i / (curve.length - 1)) * (w - padX * 2);
  const toY = (val) => h - padY - ((val - minVal) / span) * (h - padY * 2);

  const netPath = curve.map((c, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(c.netLpValueUsd).toFixed(1)}`).join(' ');
  const hodlPath = curve.map((c, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(c.hodlValueUsd).toFixed(1)}`).join(' ');

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52 overflow-visible">
        <line x1={padX} y1={padY} x2={w - padX} y2={padY} stroke="#1e293b" strokeDasharray="4 4" />
        <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="#1e293b" />
        <text x="4" y={padY + 4} fill="#94a3b8" fontSize="11">{fmtUsd(maxVal)}</text>
        <text x="4" y={h - padY + 4} fill="#94a3b8" fontSize="11">{fmtUsd(minVal)}</text>

        <path d={hodlPath} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
        <path d={netPath} fill="none" stroke="#8dc63f" strokeWidth="2.8" />

        {curve.map((c, i) => (
          <g key={c.shockPct}>
            <circle cx={toX(i)} cy={toY(c.netLpValueUsd)} r="3.5" fill="#8dc63f" />
            <text x={toX(i)} y={h - 4} textAnchor="middle" fill="#94a3b8" fontSize="10">
              {c.shockPct > 0 ? `+${c.shockPct}%` : `${c.shockPct}%`}
            </text>
          </g>
        ))}
      </svg>
      <div className="flex items-center justify-between text-xs text-slate-400 px-2 mt-1">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#8dc63f]" /> Net LP Value (Principal + Est. Fees)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-slate-400" /> HODL Value
          </span>
        </div>
        <span>Price Shock Scenario</span>
      </div>
    </div>
  );
}
