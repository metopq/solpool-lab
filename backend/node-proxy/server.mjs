import http from 'node:http';

const PORT = Number(process.env.PORT || 8787);
const API_KEY = process.env.COINGECKO_API_KEY || '';
const TIER = (process.env.COINGECKO_API_TIER || 'demo').toLowerCase();
const UPSTREAM = TIER === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
const AUTH_HEADER = TIER === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'GET' || !req.url) {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, tier: TIER, hasKey: Boolean(API_KEY) }));
  }
  if (!req.url.startsWith('/onchain/networks/solana/')) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Allowed prefix: /onchain/networks/solana/' }));
  }
  try {
    const headers = { Accept: 'application/json' };
    if (API_KEY) headers[AUTH_HEADER] = API_KEY;
    const upstream = await fetch(`${UPSTREAM}${req.url}`, { headers });
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=30'
    });
    res.end(text);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err) }));
  }
});

server.listen(PORT, () => {
  console.log(`SolPool Lab CoinGecko proxy listening on http://0.0.0.0:${PORT} (tier=${TIER})`);
});
