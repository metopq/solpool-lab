import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Coins,
  ExternalLink,
  RefreshCw,
  Settings,
  ShieldAlert,
  TrendingUp,
  Wallet
} from 'lucide-react';
import {
  API_MODES,
  fetchPoolOhlcv,
  fetchTokenPoolsAndSecurity,
  fetchTrendingSolanaPools,
  getApiConfig,
  saveApiConfig
} from './lib/coingecko.js';
import {
  backtestLpStrategy,
  calcClmmMetrics,
  calcPayoffCurve,
  calcPoolFeeYield,
  calcVolatilityAndDrawdown,
  inferFeeTierBps
} from './lib/lpMath.js';
import {
  WSOL_MINT,
  connectBrowserWallet,
  fetchJupiterRebalanceQuote,
  fetchSolanaWalletBalances,
  verifyPoolOnChain
} from './lib/solana.js';
import { BacktestCurveChart, PayoffCurveChart } from './components/Charts.jsx';

const TOKEN_PRESETS = [
  { symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112' },
  { symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { symbol: 'WIF', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
  { symbol: 'POPCAT', mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr' },
  { symbol: 'FARTCOIN', mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump' }
];

const DEFAULT_WATCH_WALLET = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';

function fmtUsd(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  if (Math.abs(v) >= 1) return `$${v.toFixed(2)}`;
  if (Math.abs(v) >= 0.0001) return `$${v.toFixed(5)}`;
  return `$${v.toFixed(8)}`;
}

function fmtPct(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function shortAddr(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export default function App() {
  const [mintInput, setMintInput] = useState(TOKEN_PRESETS[1].mint);
  const [pools, setPools] = useState([]);
  const [trendingPools, setTrendingPools] = useState([]);
  const [selectedPool, setSelectedPool] = useState(null);
  const [tokenSecurity, setTokenSecurity] = useState(null);
  const [dataSourceLabel, setDataSourceLabel] = useState('CoinGecko / GeckoTerminal Onchain API');

  const [timeframe, setTimeframe] = useState('hour');
  const [candles, setCandles] = useState([]);
  const [loadingPools, setLoadingPools] = useState(false);
  const [loadingOhlcv, setLoadingOhlcv] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // LP Simulator & Risk Controls
  const [depositUsd, setDepositUsd] = useState(1000);
  const [strategyMode, setStrategyMode] = useState('clmm');
  const [rangePct, setRangePct] = useState(20);
  const [feeTierBps, setFeeTierBps] = useState(25);
  const [horizonDays, setHorizonDays] = useState(30);

  // Solana On-Chain Verification, Wallet & Jupiter Quote
  const [walletAddress, setWalletAddress] = useState('');
  const [walletLabel, setWalletLabel] = useState('');
  const [walletBalances, setWalletBalances] = useState(null);
  const [watchInput, setWatchInput] = useState(DEFAULT_WATCH_WALLET);
  const [poolChainInfo, setPoolChainInfo] = useState(null);
  const [jupQuote, setJupQuote] = useState(null);
  const [jupError, setJupError] = useState('');

  // API Source Settings Modal (Zero Bundled Keys)
  const [showSettings, setShowSettings] = useState(false);
  const [apiCfg, setApiCfg] = useState(() => getApiConfig());

  async function loadToken(mint) {
    setLoadingPools(true);
    setErrorMsg('');
    try {
      const res = await fetchTokenPoolsAndSecurity(mint);
      setPools(res.pools);
      setTokenSecurity(res.security);
      setDataSourceLabel(res.sourceLabel);
      if (res.pools.length > 0) {
        const best = res.pools[0];
        setSelectedPool(best);
        setFeeTierBps(inferFeeTierBps(best.dexId));
      } else {
        setSelectedPool(null);
        setCandles([]);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load Solana pools from CoinGecko.');
    } finally {
      setLoadingPools(false);
    }
  }

  async function loadTrending() {
    try {
      const res = await fetchTrendingSolanaPools();
      setTrendingPools(res.pools.slice(0, 8));
    } catch {
      // Non-fatal
    }
  }

  useEffect(() => {
    loadToken(TOKEN_PRESETS[1].mint);
    const t = setTimeout(() => loadTrending(), 900);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!selectedPool?.address) return;
    let active = true;
    setLoadingOhlcv(true);
    setPoolChainInfo(null);
    setJupQuote(null);
    setJupError('');

    fetchPoolOhlcv(selectedPool.address, timeframe)
      .then((res) => {
        if (active) setCandles(res.candles);
      })
      .catch(() => {
        if (active) setCandles([]);
      })
      .finally(() => {
        if (active) setLoadingOhlcv(false);
      });

    verifyPoolOnChain(selectedPool.address)
      .then((info) => {
        if (active) setPoolChainInfo(info);
      })
      .catch(() => {
        if (active) setPoolChainInfo(null);
      });

    return () => {
      active = false;
    };
  }, [selectedPool?.address, timeframe]);

  async function handleConnectBrowserWallet() {
    setErrorMsg('');
    try {
      const { walletName, address } = await connectBrowserWallet();
      setWalletAddress(address);
      setWalletLabel(walletName);
      const bal = await fetchSolanaWalletBalances(address);
      setWalletBalances(bal);
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  async function handleWatchWallet(addr = watchInput) {
    const clean = addr.trim();
    if (!clean) return;
    setErrorMsg('');
    try {
      setWalletAddress(clean);
      setWalletLabel('Watched Wallet (RPC)');
      const bal = await fetchSolanaWalletBalances(clean);
      setWalletBalances(bal);
    } catch (err) {
      setErrorMsg(`Wallet RPC lookup failed: ${err.message}`);
    }
  }

  async function handleFetchRebalanceQuote() {
    if (!selectedPool) return;
    setJupError('');
    setJupQuote(null);
    const outMint = selectedPool.baseAddress === WSOL_MINT ? selectedPool.quoteAddress : selectedPool.baseAddress;
    if (!outMint) {
      setJupError('Select a pool with a valid Solana SPL mint.');
      return;
    }
    try {
      const solPortion = Math.max(0.05, (depositUsd * 0.5) / 140);
      const q = await fetchJupiterRebalanceQuote({
        inputMint: WSOL_MINT,
        outputMint: outMint,
        amountAtomic: solPortion * 1e9,
        slippageBps: 100
      });
      setJupQuote({ ...q, solIn: solPortion, outSymbol: selectedPool.baseSymbol });
    } catch (err) {
      setJupError(err.message || 'Jupiter quote unavailable for this pair.');
    }
  }

  const p0 = selectedPool?.basePriceUsd || candles[candles.length - 1]?.close || 1;
  const pMin = strategyMode === 'clmm' ? p0 * Math.max(0.05, 1 - rangePct / 100) : p0 * 0.0001;
  const pMax = strategyMode === 'clmm' ? p0 * (1 + rangePct / 100) : p0 * 10000;

  const entryMetrics = useMemo(() => {
    return calcClmmMetrics({
      depositUsd,
      p0,
      pMin,
      pMax,
      pCurrent: p0
    });
  }, [depositUsd, p0, pMin, pMax]);

  const efficiencyMultiplier = strategyMode === 'clmm' ? entryMetrics.capitalEfficiency : 1;

  const yieldEstimate = useMemo(() => {
    return calcPoolFeeYield({
      depositUsd,
      volume24hUsd: selectedPool?.volume24hUsd || 0,
      reserveUsd: selectedPool?.reserveUsd || 0,
      feeTierBps,
      efficiencyMultiplier
    });
  }, [depositUsd, selectedPool, feeTierBps, efficiencyMultiplier]);

  const volStats = useMemo(() => calcVolatilityAndDrawdown(candles, timeframe), [candles, timeframe]);

  const backtest = useMemo(() => {
    return backtestLpStrategy({
      depositUsd,
      candles,
      reserveUsd: selectedPool?.reserveUsd || 100000,
      fallbackVolume24hUsd: selectedPool?.volume24hUsd || 0,
      feeTierBps,
      mode: strategyMode,
      rangePct,
      timeframe
    });
  }, [depositUsd, candles, selectedPool, feeTierBps, strategyMode, rangePct, timeframe]);

  const payoffCurve = useMemo(() => {
    return calcPayoffCurve({
      depositUsd,
      p0,
      pMin,
      pMax,
      horizonDays,
      userDailyFeeUsd: yieldEstimate.userDailyFeeUsd,
      mode: strategyMode
    });
  }, [depositUsd, p0, pMin, pMax, horizonDays, yieldEstimate.userDailyFeeUsd, strategyMode]);

  const estPeriodFees = yieldEstimate.userDailyFeeUsd * horizonDays;
  const riskFlags = useMemo(() => {
    const flags = [];
    if (tokenSecurity?.mintAuthority === 'yes') {
      flags.push({ level: 'danger', text: 'Active Mint Authority: issuer can mint new supply.' });
    }
    if (tokenSecurity?.freezeAuthority === 'yes') {
      flags.push({ level: 'danger', text: 'Active Freeze Authority: LP/token accounts can be frozen.' });
    }
    if ((tokenSecurity?.top10HolderPct || 0) > 50) {
      flags.push({ level: 'warn', text: `Top 10 wallets hold ${tokenSecurity.top10HolderPct.toFixed(1)}% of supply.` });
    }
    if ((selectedPool?.reserveUsd || 0) > 0 && selectedPool.reserveUsd < 25000) {
      flags.push({ level: 'warn', text: 'Thin pool TVL (<$25K): high withdrawal slippage & volatility.' });
    }
    if (volStats.annualizedVolPct > 120 && strategyMode === 'clmm' && rangePct <= 15) {
      flags.push({ level: 'warn', text: `Realized vol is ${volStats.annualizedVolPct.toFixed(0)}%; ±${rangePct}% CLMM range risks frequent out-of-range exposure.` });
    }
    if (flags.length === 0) {
      flags.push({ level: 'good', text: 'Mint/freeze authorities clear and liquidity depth supports simulated position.' });
    }
    return flags;
  }, [tokenSecurity, selectedPool, volStats, strategyMode, rangePct]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#14f195] to-[#9945ff] flex items-center justify-center text-slate-950 font-black">
              SL
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight flex items-center gap-2">
                SolPool Lab
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#14f195]/15 text-[#14f195] border border-[#14f195]/30">
                  Solana LP Planner & Backtester
                </span>
              </h1>
              <p className="text-xs text-slate-400">Compare Raydium, Orca & Meteora pools • Simulate IL vs Fees on real CoinGecko OHLCV</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSettings(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium flex items-center gap-1.5"
            >
              <Settings className="w-3.5 h-3.5 text-[#8dc63f]" />
              API Source
            </button>
            <button
              onClick={handleConnectBrowserWallet}
              className="px-3 py-1.5 rounded-lg bg-[#14f195] hover:bg-[#14f195]/90 text-slate-950 text-xs font-bold flex items-center gap-1.5"
            >
              <Wallet className="w-3.5 h-3.5" />
              {walletAddress ? shortAddr(walletAddress) : 'Connect Wallet'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {/* Search & Token Presets + Watch Wallet */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-200">1. Select Solana Token or Paste Mint Address</span>
              <span className="text-xs text-slate-400">Live DEX Pool Discovery</span>
            </div>
            <div className="flex gap-2">
              <input
                value={mintInput}
                onChange={(e) => setMintInput(e.target.value)}
                placeholder="Enter Solana SPL token mint address..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-[#14f195]"
              />
              <button
                onClick={() => loadToken(mintInput)}
                disabled={loadingPools}
                className="px-4 py-2 rounded-xl bg-[#14f195] text-slate-950 font-bold text-sm hover:opacity-90 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-4 h-4 ${loadingPools ? 'animate-spin' : ''}`} />
                Analyze Pools
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {TOKEN_PRESETS.map((t) => (
                <button
                  key={t.mint}
                  onClick={() => {
                    setMintInput(t.mint);
                    loadToken(t.mint);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border transition ${
                    mintInput === t.mint
                      ? 'bg-[#14f195]/15 border-[#14f195] text-[#14f195]'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {t.symbol}
                </button>
              ))}
            </div>
          </div>

          {/* Solana Wallet & On-Chain Sizing */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-200 flex items-center gap-1.5">
                <Coins className="w-4 h-4 text-[#14f195]" />
                Solana Wallet Sizing (RPC)
              </span>
              {walletLabel && <span className="text-[11px] text-[#14f195]">{walletLabel}</span>}
            </div>
            <div className="flex gap-2">
              <input
                value={watchInput}
                onChange={(e) => setWatchInput(e.target.value)}
                placeholder="Paste any Solana wallet address..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
              />
              <button
                onClick={() => handleWatchWallet(watchInput)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold"
              >
                Load RPC
              </button>
            </div>
            {walletBalances ? (
              <div className="text-xs bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between">
                <div>
                  <div className="text-slate-400">SOL Balance: <span className="text-slate-100 font-bold">{walletBalances.solBalance.toFixed(4)} SOL</span></div>
                  {selectedPool && (
                    <div className="text-slate-400">
                      {selectedPool.baseSymbol}: <span className="text-slate-100 font-semibold">{(walletBalances.tokenMap[selectedPool.baseAddress] || 0).toFixed(3)}</span>
                    </div>
                  )}
                </div>
                <button
                  onClick={() => setDepositUsd(Math.max(100, Math.round(walletBalances.solBalance * 140)))}
                  className="px-2 py-1 rounded bg-[#9945ff]/20 text-[#c49bff] border border-[#9945ff]/40 text-[11px] font-semibold"
                >
                  Use SOL Size
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Connect Phantom/Solflare or load any Solana wallet via Mainnet JSON-RPC to size LP deposits from real balances.</p>
            )}
          </div>
        </section>

        {errorMsg && (
          <div className="bg-rose-950/50 border border-rose-500/50 text-rose-200 rounded-xl px-4 py-3 text-sm">
            {errorMsg}
          </div>
        )}

        {/* Trending Pools Quick Discovery Strip */}
        {trendingPools.length > 0 && (
          <section className="bg-slate-900/70 border border-slate-800 rounded-2xl p-3">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-[#8dc63f]" />
                Trending Solana DEX Pools (Click to Inspect & Backtest)
              </span>
              <span className="text-[11px] text-slate-500">Live CoinGecko Onchain Feed</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              {trendingPools.map((tp) => (
                <button
                  key={tp.address}
                  onClick={() => {
                    setMintInput(tp.baseAddress);
                    setSelectedPool(tp);
                    setFeeTierBps(inferFeeTierBps(tp.dexId));
                  }}
                  className="text-left p-2 rounded-xl bg-slate-950 border border-slate-800 hover:border-[#14f195]/60 transition"
                >
                  <div className="text-xs font-bold text-slate-100 truncate">{tp.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{tp.dexName}</div>
                  <div className={`text-[11px] font-semibold mt-1 ${tp.priceChange24hPct >= 0 ? 'text-[#14f195]' : 'text-rose-400'}`}>
                    {fmtPct(tp.priceChange24hPct)}
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Pool Comparison Table */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-base font-bold text-slate-100">
                2. Compare Same-Token Solana Pools ({tokenSecurity?.symbol || 'SOL'})
              </h2>
              <p className="text-xs text-slate-400">
                Ranked by real CoinGecko liquidity & 24h volume • Base Fee APR = (24h Volume × Fee Tier × 365) / Pool TVL
              </p>
            </div>
            {poolChainInfo?.exists && (
              <a
                href={`https://explorer.solana.com/address/${selectedPool?.address}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs px-2.5 py-1 rounded-lg bg-[#14f195]/10 border border-[#14f195]/40 text-[#14f195] flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified On-Chain (Slot {poolChainInfo.slot})
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2 pr-4">Pool / Pair</th>
                  <th className="py-2 pr-4">DEX</th>
                  <th className="py-2 pr-4">Spot Price</th>
                  <th className="py-2 pr-4">24h %</th>
                  <th className="py-2 pr-4">TVL (Reserves)</th>
                  <th className="py-2 pr-4">24h Volume</th>
                  <th className="py-2 pr-4">Vol / TVL</th>
                  <th className="py-2">Est. Base APR</th>
                </tr>
              </thead>
              <tbody>
                {pools.slice(0, 8).map((pool) => {
                  const bps = inferFeeTierBps(pool.dexId);
                  const baseApr = pool.reserveUsd > 0 ? ((pool.volume24hUsd * (bps / 10000) * 365) / pool.reserveUsd) * 100 : 0;
                  const volTvl = pool.reserveUsd > 0 ? pool.volume24hUsd / pool.reserveUsd : 0;
                  const isSelected = selectedPool?.address === pool.address;
                  return (
                    <tr
                      key={pool.address}
                      onClick={() => {
                        setSelectedPool(pool);
                        setFeeTierBps(bps);
                      }}
                      className={`border-b border-slate-800/60 cursor-pointer transition ${
                        isSelected ? 'bg-[#14f195]/10' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 pr-4 font-semibold text-slate-100">
                        {pool.name}
                        <div className="text-[11px] font-normal text-slate-500">{shortAddr(pool.address)}</div>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-xs text-slate-200">{pool.dexName}</span>
                      </td>
                      <td className="py-2.5 pr-4">{fmtUsd(pool.basePriceUsd)}</td>
                      <td className={`py-2.5 pr-4 font-semibold ${pool.priceChange24hPct >= 0 ? 'text-[#14f195]' : 'text-rose-400'}`}>
                        {fmtPct(pool.priceChange24hPct)}
                      </td>
                      <td className="py-2.5 pr-4">{fmtUsd(pool.reserveUsd)}</td>
                      <td className="py-2.5 pr-4">{fmtUsd(pool.volume24hUsd)}</td>
                      <td className="py-2.5 pr-4 text-slate-300">{volTvl.toFixed(2)}x</td>
                      <td className="py-2.5 font-bold text-[#8dc63f]">{baseApr.toFixed(1)}%</td>
                    </tr>
                  );
                })}
                {pools.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-400">
                      {loadingPools ? 'Loading Solana DEX pools from CoinGecko...' : 'No DEX pools found for this token mint.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Planner Controls + KPI Summary + Risk Panel */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Controls */}
          <div className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
            <h2 className="text-base font-bold text-slate-100">3. LP Strategy & Risk Assumptions</h2>

            <div>
              <label className="text-xs text-slate-400 flex justify-between">
                <span>Position Size (USD)</span>
                <span className="text-slate-100 font-bold">{fmtUsd(depositUsd)}</span>
              </label>
              <input
                type="number"
                min={50}
                step={100}
                value={depositUsd}
                onChange={(e) => setDepositUsd(Math.max(10, Number(e.target.value) || 0))}
                className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm"
              />
            </div>

            <div>
              <span className="text-xs text-slate-400 block mb-1.5">Liquidity Model</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setStrategyMode('clmm')}
                  className={`py-2 rounded-lg text-xs font-bold border ${
                    strategyMode === 'clmm'
                      ? 'bg-[#14f195]/15 border-[#14f195] text-[#14f195]'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Concentrated (CLMM)
                </button>
                <button
                  onClick={() => setStrategyMode('amm')}
                  className={`py-2 rounded-lg text-xs font-bold border ${
                    strategyMode === 'amm'
                      ? 'bg-[#14f195]/15 border-[#14f195] text-[#14f195]'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Full-Range (x·y=k)
                </button>
              </div>
            </div>

            {strategyMode === 'clmm' && (
              <div>
                <label className="text-xs text-slate-400 flex justify-between">
                  <span>Range Width (±{rangePct}%)</span>
                  <span className="text-[#14f195] font-semibold">
                    {fmtUsd(pMin)} — {fmtUsd(pMax)}
                  </span>
                </label>
                <input
                  type="range"
                  min={5}
                  max={75}
                  step={5}
                  value={rangePct}
                  onChange={(e) => setRangePct(Number(e.target.value))}
                  className="w-full mt-1"
                />
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Capital Efficiency Multiplier: <span className="text-slate-200 font-semibold">{efficiencyMultiplier.toFixed(2)}x</span> vs full-range
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Fee Tier (bps)</label>
                <select
                  value={feeTierBps}
                  onChange={(e) => setFeeTierBps(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value={1}>1 bps (0.01%)</option>
                  <option value={5}>5 bps (0.05%)</option>
                  <option value={20}>20 bps (0.20%)</option>
                  <option value={25}>25 bps (0.25%)</option>
                  <option value={30}>30 bps (0.30%)</option>
                  <option value={100}>100 bps (1.00%)</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Projection Horizon</label>
                <select
                  value={horizonDays}
                  onChange={(e) => setHorizonDays(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value={7}>7 Days</option>
                  <option value={30}>30 Days</option>
                  <option value={90}>90 Days</option>
                </select>
              </div>
            </div>

            {/* Risk Signals */}
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-400" />
                Visible Risk Checks (On-Chain + Volatility)
              </div>
              {riskFlags.map((f, idx) => (
                <div
                  key={idx}
                  className={`text-xs px-2.5 py-2 rounded-lg border flex items-start gap-2 ${
                    f.level === 'danger'
                      ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                      : f.level === 'warn'
                      ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{f.text}</span>
                </div>
              ))}
            </div>

            {/* Jupiter Rebalance Quote */}
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <button
                onClick={handleFetchRebalanceQuote}
                disabled={!selectedPool}
                className="w-full py-2 rounded-xl bg-[#9945ff]/20 hover:bg-[#9945ff]/30 border border-[#9945ff]/50 text-[#d8bdff] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Get Jupiter Rebalance Quote (50% Split)
              </button>
              {jupQuote && (
                <div className="text-xs bg-slate-950 border border-slate-800 rounded-lg p-2.5 space-y-1">
                  <div className="text-[#14f195] font-semibold">
                    {jupQuote.solIn.toFixed(3)} SOL → {jupQuote.outSymbol} via {jupQuote.routeLabel}
                  </div>
                  <div className="text-slate-400">Est. Price Impact: {jupQuote.priceImpactPct.toFixed(3)}%</div>
                </div>
              )}
              {jupError && <div className="text-xs text-rose-400">{jupError}</div>}
            </div>
          </div>

          {/* Right Column: Backtest + Payoff Charts */}
          <div className="lg:col-span-8 space-y-4">
            {/* KPI Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5">
                <div className="text-xs text-slate-400">Est. {horizonDays}d Fee Yield</div>
                <div className="text-xl font-bold text-[#14f195] mt-0.5">{fmtUsd(estPeriodFees)}</div>
                <div className="text-[11px] text-slate-400">Effective APR: {yieldEstimate.userEffectiveAprPct.toFixed(1)}%</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5">
                <div className="text-xs text-slate-400">Realized Volatility</div>
                <div className="text-xl font-bold text-slate-100 mt-0.5">{volStats.annualizedVolPct.toFixed(1)}%</div>
                <div className="text-[11px] text-rose-400">Max Drawdown: {volStats.maxDrawdownPct.toFixed(1)}%</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5">
                <div className="text-xs text-slate-400">Backtest Net vs HODL</div>
                <div className={`text-xl font-bold mt-0.5 ${(backtest.summary?.netVsHodlUsd || 0) >= 0 ? 'text-[#8dc63f]' : 'text-rose-400'}`}>
                  {fmtUsd(backtest.summary?.netVsHodlUsd)}
                </div>
                <div className="text-[11px] text-slate-400">
                  In-Range: {backtest.summary ? `${backtest.summary.inRangePct.toFixed(0)}%` : '—'}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5">
                <div className="text-xs text-slate-400">Backtest Fees vs IL</div>
                <div className="text-sm font-bold text-[#14f195] mt-1">
                  Fees: {fmtUsd(backtest.summary?.cumulativeFeesUsd)}
                </div>
                <div className="text-sm font-bold text-rose-400">
                  IL: {fmtUsd(backtest.summary?.ilUsd)}
                </div>
              </div>
            </div>

            {/* Historical Backtest Card */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#14f195]" />
                    Historical Pool Backtest Replay ({selectedPool?.name || 'Pool'})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Replays real CoinGecko OHLCV history ({timeframe === 'hour' ? '7d hourly' : '30d daily'}), accruing fees only when price is inside range
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setTimeframe('hour')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                      timeframe === 'hour' ? 'bg-[#14f195] text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    7D Hourly
                  </button>
                  <button
                    onClick={() => setTimeframe('day')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                      timeframe === 'day' ? 'bg-[#14f195] text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    30D Daily
                  </button>
                </div>
              </div>

              {loadingOhlcv ? (
                <div className="h-56 flex items-center justify-center text-sm text-slate-400">Loading historical OHLCV candles...</div>
              ) : (
                <BacktestCurveChart points={backtest.points} />
              )}

              {backtest.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800 text-xs">
                  <div className="bg-slate-950 rounded-lg p-2">
                    <span className="text-slate-400 block">Assumed Fee Tier</span>
                    <span className="font-semibold text-slate-100">{feeTierBps} bps ({(feeTierBps / 100).toFixed(2)}%)</span>
                  </div>
                  <div className="bg-slate-950 rounded-lg p-2">
                    <span className="text-slate-400 block">Entry → Exit Price</span>
                    <span className="font-semibold text-slate-100">{fmtUsd(backtest.summary.entryPrice)} → {fmtUsd(backtest.summary.exitPrice)}</span>
                  </div>
                  <div className="bg-slate-950 rounded-lg p-2">
                    <span className="text-slate-400 block">Realized Fee APR</span>
                    <span className="font-semibold text-[#14f195]">{backtest.summary.realizedFeeAprPct.toFixed(1)}%</span>
                  </div>
                  <div className="bg-slate-950 rounded-lg p-2">
                    <span className="text-slate-400 block">LP Return vs HODL</span>
                    <span className="font-semibold text-slate-100">
                      {fmtPct(backtest.summary.netReturnPct)} vs {fmtPct(backtest.summary.hodlReturnPct)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Price Shock Payoff Matrix */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-100">
                Price-Shock Scenario Curve ({horizonDays}d Fee Offset vs Impermanent Loss)
              </h3>
              <p className="text-xs text-slate-400">
                Simulates net LP value vs 50/50 HODL across -60% to +120% token price moves under {strategyMode.toUpperCase()} math
              </p>
              <PayoffCurveChart curve={payoffCurve} />
            </div>
          </div>
        </section>

        {/* Official CoinGecko Attribution Footer */}
        <footer className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8dc63f] inline-block" />
            <span>
              Market, pool, and OHLCV data provided by <strong className="text-slate-200">CoinGecko</strong> ({dataSourceLabel})
            </span>
          </div>
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noreferrer"
            className="text-[#8dc63f] hover:underline font-semibold flex items-center gap-1"
          >
            Powered by CoinGecko API
            <ExternalLink className="w-3 h-3" />
          </a>
        </footer>
      </main>

      {/* API Source Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-100">CoinGecko Data Source (Zero Bundled Keys)</h3>
            <p className="text-xs text-slate-400">
              No CoinGecko API key is bundled in the frontend build. Choose Keyless GeckoTerminal, your own off-device Proxy, or a local runtime key.
            </p>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                <input
                  type="radio"
                  checked={apiCfg.mode === API_MODES.KEYLESS}
                  onChange={() => setApiCfg({ ...apiCfg, mode: API_MODES.KEYLESS })}
                />
                <span>Keyless GeckoTerminal / CoinGecko Onchain API (Default)</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                <input
                  type="radio"
                  checked={apiCfg.mode === API_MODES.PROXY}
                  onChange={() => setApiCfg({ ...apiCfg, mode: API_MODES.PROXY })}
                />
                <span>Custom Proxy Server (keeps COINGECKO_API_KEY server-side)</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                <input
                  type="radio"
                  checked={apiCfg.mode === API_MODES.BYOK}
                  onChange={() => setApiCfg({ ...apiCfg, mode: API_MODES.BYOK })}
                />
                <span>Runtime Demo/Pro Key (stored in browser localStorage)</span>
              </label>
            </div>

            {apiCfg.mode === API_MODES.PROXY && (
              <input
                value={apiCfg.proxyUrl}
                onChange={(e) => setApiCfg({ ...apiCfg, proxyUrl: e.target.value })}
                placeholder="https://your-worker.workers.dev"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
              />
            )}

            {apiCfg.mode === API_MODES.BYOK && (
              <div className="space-y-2">
                <input
                  type="password"
                  value={apiCfg.runtimeKey}
                  onChange={(e) => setApiCfg({ ...apiCfg, runtimeKey: e.target.value })}
                  placeholder="CG-..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={apiCfg.isPro}
                    onChange={(e) => setApiCfg({ ...apiCfg, isPro: e.target.checked })}
                  />
                  Use Pro host (pro-api.coingecko.com)
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowSettings(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  saveApiConfig(apiCfg);
                  setShowSettings(false);
                  loadToken(mintInput);
                }}
                className="px-4 py-1.5 rounded-lg bg-[#14f195] text-slate-950 text-xs font-bold"
              >
                Save & Reload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
