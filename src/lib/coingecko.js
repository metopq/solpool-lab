const cache = new Map();

export const API_MODES = {
  KEYLESS: 'keyless',
  PROXY: 'proxy',
  BYOK: 'byok'
};

export function getApiConfig() {
  const envProxy = import.meta.env?.VITE_COINGECKO_PROXY_URL || '';
  const mode = localStorage.getItem('solpool_api_mode') || (envProxy ? API_MODES.PROXY : API_MODES.KEYLESS);
  const proxyUrl = (localStorage.getItem('solpool_proxy_url') || envProxy).trim().replace(/\/$/, '');
  const runtimeKey = (localStorage.getItem('solpool_runtime_key') || '').trim();
  const isPro = localStorage.getItem('solpool_is_pro') === 'true';
  return { mode, proxyUrl, runtimeKey, isPro };
}

export function saveApiConfig({ mode, proxyUrl, runtimeKey, isPro }) {
  localStorage.setItem('solpool_api_mode', mode);
  localStorage.setItem('solpool_proxy_url', proxyUrl || '');
  localStorage.setItem('solpool_runtime_key', runtimeKey || '');
  localStorage.setItem('solpool_is_pro', String(Boolean(isPro)));
  cache.clear();
}

function resolveEndpoint() {
  const cfg = getApiConfig();
  if (cfg.mode === API_MODES.PROXY && cfg.proxyUrl) {
    return {
      baseUrl: `${cfg.proxyUrl}/onchain`,
      headers: { Accept: 'application/json' },
      sourceLabel: 'CoinGecko API via Proxy'
    };
  }
  if (cfg.mode === API_MODES.BYOK && cfg.runtimeKey) {
    return cfg.isPro
      ? {
          baseUrl: 'https://pro-api.coingecko.com/api/v3/onchain',
          headers: { Accept: 'application/json', 'x-cg-pro-api-key': cfg.runtimeKey },
          sourceLabel: 'CoinGecko Pro API (Runtime Key)'
        }
      : {
          baseUrl: 'https://api.coingecko.com/api/v3/onchain',
          headers: { Accept: 'application/json', 'x-cg-demo-api-key': cfg.runtimeKey },
          sourceLabel: 'CoinGecko Demo API (Runtime Key)'
        };
  }
  return {
    baseUrl: 'https://api.geckoterminal.com/api/v2',
    headers: { Accept: 'application/json;version=20230302' },
    sourceLabel: 'CoinGecko / GeckoTerminal Onchain API'
  };
}

async function fetchJson(path, ttlMs = 60000, attempt = 0) {
  const now = Date.now();
  const cached = cache.get(path);
  if (cached && now - cached.ts < ttlMs) {
    return { json: cached.json, sourceLabel: cached.sourceLabel };
  }

  const { baseUrl, headers, sourceLabel } = resolveEndpoint();
  const res = await fetch(`${baseUrl}${path}`, { headers });
  if (res.status === 429 && attempt < 2) {
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    return fetchJson(path, ttlMs, attempt + 1);
  }
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error('CoinGecko rate limit reached. Wait a few seconds or configure a Proxy / Demo Key in Settings.');
    }
    throw new Error(`CoinGecko API returned HTTP ${res.status}`);
  }
  const json = await res.json();
  cache.set(path, { ts: now, json, sourceLabel });
  return { json, sourceLabel };
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parsePoolItem(poolObj, includedMap = {}) {
  const attrs = poolObj?.attributes || {};
  const rels = poolObj?.relationships || {};
  const dexId = rels?.dex?.data?.id || 'solana-dex';
  const baseId = rels?.base_token?.data?.id || '';
  const quoteId = rels?.quote_token?.data?.id || '';

  const baseToken = includedMap[`token:${baseId}`]?.attributes || {};
  const quoteToken = includedMap[`token:${quoteId}`]?.attributes || {};
  const dexAttr = includedMap[`dex:${dexId}`]?.attributes || {};

  return {
    address: attrs.address || (poolObj.id || '').replace(/^solana_/, ''),
    name: attrs.name || 'SOL Pool',
    dexId,
    dexName: dexAttr.name || dexId.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    baseAddress: baseToken.address || baseId.replace(/^solana_/, ''),
    baseSymbol: (baseToken.symbol || (attrs.name || '').split('/')[0] || 'BASE').trim().toUpperCase(),
    baseImage: baseToken.image_url || null,
    quoteAddress: quoteToken.address || quoteId.replace(/^solana_/, ''),
    quoteSymbol: (quoteToken.symbol || (attrs.name || '').split('/')[1] || 'QUOTE').trim().toUpperCase(),
    basePriceUsd: num(attrs.base_token_price_usd),
    quotePriceUsd: num(attrs.quote_token_price_usd),
    reserveUsd: num(attrs.reserve_in_usd),
    volume24hUsd: num(attrs.volume_usd?.h24),
    volume6hUsd: num(attrs.volume_usd?.h6),
    priceChange24hPct: num(attrs.price_change_percentage?.h24),
    priceChange1hPct: num(attrs.price_change_percentage?.h1),
    txns24hBuys: num(attrs.transactions?.h24?.buys),
    txns24hSells: num(attrs.transactions?.h24?.sells),
    createdAt: attrs.pool_created_at || null
  };
}

export async function fetchTrendingSolanaPools() {
  const { json, sourceLabel } = await fetchJson('/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1');
  const includedMap = {};
  for (const item of json.included || []) {
    includedMap[`${item.type}:${item.id}`] = item;
  }
  const pools = (json.data || []).map((p) => parsePoolItem(p, includedMap));
  return { pools, sourceLabel };
}

export async function fetchTokenPoolsAndSecurity(mint) {
  const cleanMint = mint.trim();
  const [poolsRes, infoRes] = await Promise.all([
    fetchJson(`/networks/solana/tokens/${cleanMint}/pools?include=base_token,quote_token,dex&page=1`),
    fetchJson(`/networks/solana/tokens/${cleanMint}/info`).catch(() => null)
  ]);

  const includedMap = {};
  for (const item of poolsRes.json.included || []) {
    includedMap[`${item.type}:${item.id}`] = item;
  }
  const pools = (poolsRes.json.data || []).map((p) => parsePoolItem(p, includedMap));

  const infoAttrs = infoRes?.json?.data?.attributes || {};
  const security = {
    name: infoAttrs.name || pools[0]?.baseSymbol || 'Solana Token',
    symbol: (infoAttrs.symbol || pools[0]?.baseSymbol || 'TOKEN').toUpperCase(),
    decimals: num(infoAttrs.decimals) || 6,
    imageUrl: infoAttrs.image_url || pools[0]?.baseImage || null,
    gtScore: infoAttrs.gt_score != null ? num(infoAttrs.gt_score) : null,
    mintAuthority: infoAttrs.mint_authority || 'unknown',
    freezeAuthority: infoAttrs.freeze_authority || 'unknown',
    top10HolderPct: infoAttrs.holders?.distribution_percentage?.top_10 != null
      ? num(infoAttrs.holders.distribution_percentage.top_10)
      : null,
    holderCount: infoAttrs.holders?.count != null ? num(infoAttrs.holders.count) : null
  };

  return { pools, security, sourceLabel: poolsRes.sourceLabel };
}

export async function fetchPoolOhlcv(poolAddress, timeframe = 'hour') {
  const limit = timeframe === 'day' ? 30 : 168;
  const { json, sourceLabel } = await fetchJson(
    `/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?aggregate=1&limit=${limit}`,
    60000
  );
  const raw = json?.data?.attributes?.ohlcv_list || [];
  const candles = raw
    .map((row) => ({
      timestampSec: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5] || 0)
    }))
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.timestampSec - b.timestampSec);

  return { candles, sourceLabel };
}
