# SolPool Lab — Solana LP Position Planner, Impermanent Loss & Backtest Terminal

**SolPool Lab** helps Solana liquidity providers compare Raydium, Orca, Meteora, and PumpSwap pools side-by-side, simulate Concentrated Liquidity (CLMM) vs. full-range AMM Impermanent Loss against fee yield, and replay positions over real historical CoinGecko OHLCV price & volume history.

- **Live App:** https://metopq.github.io/solpool-lab/
- **Demo Video (≤ 3 min):** https://youtu.be/H2TBK0JeyEg

---

## Screenshots

<table>
  <tr>
    <td align="center">
      <img src="screenshots/terminal_overview.png" alt="SolPool Lab Pool Comparison & Risk KPIs" width="420" />
      <br /><sub><b>1. Live Pool Comparison & LP Strategy Simulator</b></sub>
    </td>
    <td align="center">
      <img src="screenshots/backtest_payoff.png" alt="Historical Backtest & Price Shock Curve" width="420" />
      <br /><sub><b>2. 7d/30d Historical Backtest & Shock Payoff Curve</b></sub>
    </td>
  </tr>
</table>

---

## How CoinGecko API is Used

SolPool Lab uses the **CoinGecko Onchain / GeckoTerminal API** as its core market, pool, and historical data engine:

- **Same-Token Pool Comparison (`GET /networks/solana/tokens/{mint}/pools?include=base_token,quote_token,dex`)**  
  Compares Raydium, Orca, Meteora, and PumpSwap pools for any Solana token by spot price, TVL (`reserve_in_usd`), 24h volume (`volume_usd.h24`), Volume/TVL capital efficiency, and estimated base APR.
- **Historical OHLCV Backtesting & Volatility (`GET /networks/solana/pools/{pool_address}/ohlcv/{hour|day}`)**  
  Fetches up to 168 hourly candles (7d) or 30 daily candles (30d) to compute annualized realized volatility, max drawdown, in-range %, cumulative fee income, and historical LP vs. 50/50 HODL curves.
- **Trending Solana Pools (`GET /networks/solana/trending_pools?include=base_token,dex`)**  
  Surfaces active long-tail Solana DEX pools for instant one-click backtesting.
- **Token Security & Holder Context (`GET /networks/solana/tokens/{mint}/info`)**  
  Flags active mint/freeze authorities and top-10 holder concentration directly in the LP risk checklist.

### Zero Bundled Keys & Attribution
- No API key is bundled in the frontend build or committed to Git. SolPool Lab works out of the box via keyless GeckoTerminal v2 and includes an off-device Node.js & Cloudflare Worker proxy (`backend/`) plus runtime BYOK settings.
- CoinGecko attribution (`Data provided by CoinGecko`) with a link to `https://www.coingecko.com/en/api` is rendered in the terminal footer.

---

## How Solana is Used

- **Browser Wallet Connection & Watch Mode:** Connects to Phantom / Solflare (`window.solana`) or inspects any Solana wallet address via Mainnet JSON-RPC (`getBalance` + `getTokenAccountsByOwner`) to size LP positions against real SOL and SPL token holdings.
- **On-Chain Pool Verification:** Calls Solana JSON-RPC `getAccountInfo` on every selected pool address to verify on-chain state & slot and links directly to Solana Explorer.
- **Jupiter Swap v1 Rebalance Quoting:** Queries `lite-api.jup.ag/swap/v1/quote` to calculate exact 50/50 LP entry rebalance swaps, route plans, and price impact.

---

## Setup & Local Verification

```bash
cp .env.example .env
npm install
npm test        # Runs unit tests for AMM/CLMM IL, Fee Yield, Volatility & Backtest math
npm run dev     # Starts local dev server
npm run build   # Builds production bundle into docs/
```
